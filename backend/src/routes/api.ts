import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  CoordinatesSchema,
  DisruptionTypeSchema,
  EvalCaseSchema,
  VerifiedPlaceSchema,
  VisionAnalysisRequestSchema,
} from "@hariat/shared";
import { getConfig } from "../config/env.js";
import { getDb } from "../db/pool.js";
import { getLLMAdapter } from "../providers/llm/factory.js";
import { getMapsAdapter } from "../providers/maps/factory.js";
import {
  consumePendingProposal,
  getPendingProposal,
  runTripOrchestrator,
} from "../ai/orchestrator.js";
import { PROMPT_VERSION } from "../ai/prompts/v1_trip_planner.js";
import { TOOL_DEFINITIONS_DOC } from "../ai/tools/registry.js";
import { createOrRestoreSession } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import { idempotencyMiddleware } from "../middleware/idempotency.js";
import { aiRateLimiter } from "../middleware/rateLimit.js";
import { estimateFuelLiters, evaluateRouteConstraints } from "../services/constraintSolver.js";
import { evaluateSimulatedDisruption } from "../services/disruptionService.js";
import { executeEvalSuite } from "../services/evalRunner.js";
import {
  createTravelNote,
  deleteTravelNote,
  listTravelNotes,
} from "../services/localKnowledgeService.js";
import { analyzeSceneImage } from "../services/visionService.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deletePreference,
  listPreferences,
  upsertPreference,
} from "../services/memoryService.js";
import { checkOffRoute } from "../services/navigationService.js";
import { computePredictiveEta } from "../services/predictiveEta.js";
import {
  commitProposal,
  commitTripFromOption,
  deleteAddressHistoryItem,
  deleteAllAddressHistory,
  deleteTrip,
  getTripById,
  listAddressHistory,
  listTrips,
  updateTripRoute,
} from "../services/tripService.js";

export const apiRouter = Router();

// ---------------------------------------------------------------------------
// Health & Metadata
// ---------------------------------------------------------------------------

apiRouter.get("/health", async (_req, res, next) => {
  try {
    const db = await getDb();
    await db.query("SELECT 1 AS ok");
    const cfg = getConfig();
    const llm = getLLMAdapter();
    res.json({
      status: "ok",
      dbMode: db.mode,
      llm: {
        provider: llm.providerName,
        model: llm.modelName,
        mode: llm.mode,
      },
      maps: {
        provider: cfg.MAPS_PROVIDER,
      },
      promptVersion: PROMPT_VERSION,
      aiTimeoutMs: cfg.AI_TIMEOUT_MS,
      toolsCount: TOOL_DEFINITIONS_DOC.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

apiRouter.post("/session", async (req, res, next) => {
  try {
    const body = z
      .object({
        displayName: z.string().min(1).max(60).optional(),
      })
      .parse(req.body ?? {});
    const existingToken = req.header("x-session-token");
    const session = await createOrRestoreSession(existingToken, body.displayName);
    res.json(session);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// AI Trip Orchestration (Capability A + B + D + J)
// ---------------------------------------------------------------------------

const AiPlanRequestSchema = z.object({
  query: z.string().min(1).max(600),
  origin: CoordinatesSchema,
  originLabel: z.string().max(120).optional(),
  activeTripId: z.string().uuid().nullable().optional(),
  selectedCandidatePlace: VerifiedPlaceSchema.nullable().optional(),
  dropCategories: z.array(z.string()).optional(),
  overrideDeadlineMinutes: z.number().positive().max(1440).optional(),
  overrideDwellMinutes: z.number().int().positive().max(120).optional(),
  simulateTimeout: z.boolean().optional(),
  simulateToolFailure: z.boolean().optional(),
  simulateInjection: z.boolean().optional(),
  simulateMalformedToolOutput: z.boolean().optional(),
  simulatePoisonedRag: z.boolean().optional(),
});

apiRouter.post("/ai/plan", aiRateLimiter, async (req, res, next) => {
  try {
    const parsed = AiPlanRequestSchema.parse(req.body);
    const result = await runTripOrchestrator({
      userId: req.auth!.userId,
      sessionId: req.auth!.sessionId,
      ...parsed,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const ConfirmSchema = z.object({
  proposalId: z.string().uuid(),
  confirmed: z.boolean(),
  selectedOptionId: z.string().optional(),
});

apiRouter.post("/ai/confirm", idempotencyMiddleware, async (req, res, next) => {
  try {
    const parsed = ConfirmSchema.parse(req.body);
    if (!parsed.confirmed) {
      consumePendingProposal(req.auth!.userId, parsed.proposalId);
      res.json({ status: "discarded", proposalId: parsed.proposalId });
      return;
    }

    const proposal = getPendingProposal(req.auth!.userId, parsed.proposalId);
    if (!proposal) {
      throw new HttpError(404, "proposal_not_found", "Trip proposal was not found or has expired.");
    }

    const trip = await commitProposal(
      req.auth!.userId,
      req.auth!.sessionId,
      proposal,
      parsed.selectedOptionId,
    );
    consumePendingProposal(req.auth!.userId, parsed.proposalId);

    res.status(201).json({ status: "confirmed", trip });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Conventional Places Search & Manual Trip Fallback (No AI required)
// ---------------------------------------------------------------------------

apiRouter.get("/places/search", async (req, res, next) => {
  try {
    const q = String(req.query.q ?? "").trim();
    if (q.length < 2) {
      throw new HttpError(400, "invalid_query", "Query parameter 'q' must be at least 2 characters.");
    }
    const lat = req.query.lat ? Number(req.query.lat) : undefined;
    const lng = req.query.lng ? Number(req.query.lng) : undefined;
    const near =
      lat !== undefined && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)
        ? { lat, lng }
        : undefined;

    const maps = getMapsAdapter();
    const result = await maps.geocodePlace(q, { near, limit: 6 });
    res.json({
      query: q,
      provider: maps.providerName,
      places: result.places,
    });
  } catch (err) {
    next(err);
  }
});

const ManualTripSchema = z.object({
  origin: CoordinatesSchema,
  originLabel: z.string().max(120).optional(),
  destinationQuery: z.string().min(2).max(200),
  waypointQueries: z.array(z.string().min(2).max(200)).max(5).optional(),
});

apiRouter.post("/trips/manual", idempotencyMiddleware, async (req, res, next) => {
  try {
    const parsed = ManualTripSchema.parse(req.body);
    const maps = getMapsAdapter();

    const destGeo = await maps.geocodePlace(parsed.destinationQuery, { near: parsed.origin, limit: 1 });
    if (destGeo.places.length === 0) {
      throw new HttpError(404, "destination_not_found", `No verified place found for "${parsed.destinationQuery}".`);
    }
    const destination = destGeo.places[0];

    const waypointsResolved = [];
    for (const wq of parsed.waypointQueries ?? []) {
      const wGeo = await maps.geocodePlace(wq, { near: parsed.origin, limit: 1 });
      if (wGeo.places[0]) waypointsResolved.push(wGeo.places[0]);
    }

    const originPlace = {
      id: "manual-origin",
      name: parsed.originLabel ?? "Current Location",
      address: parsed.originLabel ?? "User Location",
      coords: parsed.origin,
      category: "destination" as const,
      sourceProvider: maps.providerName === "osm_live" ? ("osm_nominatim" as const) : ("fixture_test" as const),
      externalPlaceId: "origin",
      verified: true as const,
      accessibilityStatus: "unverified" as const,
      fuelTypes: [],
      openingHours: null,
      quietScore: null,
      sanitizedDescription: "Manual route origin.",
    };

    const allPlaces = [originPlace, ...waypointsResolved, destination];
    const computed = await maps.computeRoute(allPlaces.map((p) => ({ name: p.name, coords: p.coords })));

    const stops = allPlaces.map((place, idx) => ({
      order: idx,
      role: idx === 0 ? ("origin" as const) : idx === allPlaces.length - 1 ? ("destination" as const) : ("waypoint" as const),
      place,
      dwellMinutes: idx === 0 || idx === allPlaces.length - 1 ? 0 : 5,
    }));

    const evaluation = evaluateRouteConstraints({
      stops,
      driveDurationSeconds: computed.totalDurationSeconds,
      totalDistanceMeters: computed.totalDistanceMeters,
      constraints: {
        arrivalDeadlineIso: null,
        deadlineMinutesFromNow: null,
        stopOrderRules: [],
        maxDetourMinutes: null,
        accessibilityRequired: "none",
        fuelType: "any",
        avoidTolls: "none",
        avoidHighways: false,
        budgetNote: null,
        visitDurationsByCategory: {},
      },
      objective: "fastest",
    });

    const eta = computePredictiveEta({
      baseDriveSeconds: computed.totalDurationSeconds,
      dwellMinutes: evaluation.dwellMinutes,
      stopCount: waypointsResolved.length,
      routingProvider: computed.routingProvider,
    });

    const option = {
      optionId: "manual-direct",
      label: "Manual Route (Fallback)",
      objective: "fastest" as const,
      score: 85,
      whySelected: "Created via conventional address entry (non-AI fallback).",
      routingProvider: computed.routingProvider,
      totalDistanceMeters: computed.totalDistanceMeters,
      driveDurationSeconds: computed.totalDurationSeconds,
      dwellMinutes: evaluation.dwellMinutes,
      estimatedFuelLiters: estimateFuelLiters(computed.totalDistanceMeters),
      stops,
      legs: computed.legs,
      geometry: computed.geometry,
      constraintEvaluation: evaluation,
      predictiveEta: eta,
    };

    const trip = await commitTripFromOption({
      userId: req.auth!.userId,
      sessionId: req.auth!.sessionId,
      option,
      objective: "fastest",
      constraints: {},
      appliedPreferences: [],
    });

    res.status(201).json({ status: "created_manual", trip });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Trips, Live Location Off-Route Recalculation & Simulated Disruptions
// ---------------------------------------------------------------------------

apiRouter.get("/trips", async (req, res, next) => {
  try {
    const trips = await listTrips(req.auth!.userId);
    res.json({ trips });
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/trips/:id", async (req, res, next) => {
  try {
    const trip = await getTripById(req.auth!.userId, String(req.params.id));
    if (!trip) throw new HttpError(404, "trip_not_found", "Trip not found.");
    res.json({ trip });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/trips/:id", async (req, res, next) => {
  try {
    const deleted = await deleteTrip(req.auth!.userId, String(req.params.id));
    if (!deleted) throw new HttpError(404, "trip_not_found", "Trip not found.");
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    next(err);
  }
});

apiRouter.post("/trips/:id/live-location", async (req, res, next) => {
  try {
    const body = z
      .object({
        coords: CoordinatesSchema,
        observedPaceRatio: z.number().min(0.5).max(2.0).optional(),
      })
      .parse(req.body);

    const trip = await getTripById(req.auth!.userId, String(req.params.id));
    if (!trip) throw new HttpError(404, "trip_not_found", "Trip not found.");

    const cfg = getConfig();
    const offRouteCheck = checkOffRoute(
      body.coords,
      trip.routeOption.geometry,
      cfg.OFF_ROUTE_THRESHOLD_METERS,
    );

    if (!offRouteCheck.offRoute) {
      const updatedEta = computePredictiveEta({
        baseDriveSeconds: trip.routeOption.driveDurationSeconds,
        dwellMinutes: trip.routeOption.dwellMinutes,
        stopCount: Math.max(0, trip.routeOption.stops.length - 2),
        observedPaceRatio: body.observedPaceRatio,
        routingProvider: trip.routeOption.routingProvider,
      });
      res.json({
        offRoute: false,
        recalculated: false,
        distanceFromRouteMeters: offRouteCheck.distanceFromRouteMeters,
        thresholdMeters: offRouteCheck.thresholdMeters,
        etaPrediction: updatedEta,
        trip,
      });
      return;
    }

    // Off-route detected (>120m): recalculate route from current GPS position
    const maps = getMapsAdapter();
    const remainingStops = trip.routeOption.stops.slice(1);
    const waypoints = [
      { name: "Current Position (Rerouted)", coords: body.coords },
      ...remainingStops.map((s) => ({ name: s.place.name, coords: s.place.coords })),
    ];
    const rerouted = await maps.computeRoute(waypoints);
    const newEta = computePredictiveEta({
      baseDriveSeconds: rerouted.totalDurationSeconds,
      dwellMinutes: trip.routeOption.dwellMinutes,
      stopCount: Math.max(0, remainingStops.length - 1),
      observedPaceRatio: body.observedPaceRatio,
      routingProvider: rerouted.routingProvider,
    });

    const newRouteOption = {
      ...trip.routeOption,
      totalDistanceMeters: rerouted.totalDistanceMeters,
      driveDurationSeconds: rerouted.totalDurationSeconds,
      estimatedFuelLiters: estimateFuelLiters(rerouted.totalDistanceMeters),
      legs: rerouted.legs,
      geometry: rerouted.geometry,
      predictiveEta: newEta,
      whySelected: `Automatically recalculated after ${offRouteCheck.distanceFromRouteMeters}m off-route deviation.`,
    };

    const updatedTrip = await updateTripRoute(req.auth!.userId, trip.id, newRouteOption);

    res.json({
      offRoute: true,
      recalculated: true,
      distanceFromRouteMeters: offRouteCheck.distanceFromRouteMeters,
      thresholdMeters: offRouteCheck.thresholdMeters,
      etaPrediction: newEta,
      trip: updatedTrip ?? trip,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.post("/trips/:id/disruption", async (req, res, next) => {
  try {
    const body = z
      .object({
        type: DisruptionTypeSchema.default("road_closure"),
      })
      .parse(req.body ?? {});

    const trip = await getTripById(req.auth!.userId, String(req.params.id));
    if (!trip) throw new HttpError(404, "trip_not_found", "Trip not found.");

    const disruption = await evaluateSimulatedDisruption({
      activeRoute: trip.routeOption,
      type: body.type,
    });

    res.json({ disruption });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Privacy-Aware Persistent Memory / Preferences (Capability D)
// ---------------------------------------------------------------------------

apiRouter.get("/preferences", async (req, res, next) => {
  try {
    const preferences = await listPreferences(req.auth!.userId);
    res.json({ preferences });
  } catch (err) {
    next(err);
  }
});

apiRouter.put("/preferences/:key", async (req, res, next) => {
  try {
    const body = z
      .object({
        value: z.unknown(),
        sourceNote: z.string().max(200).optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);

    const preference = await upsertPreference({
      userId: req.auth!.userId,
      prefKey: String(req.params.key),
      prefValue: body.value,
      sourceNote: body.sourceNote,
      isActive: body.isActive,
    });
    res.json({ preference });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/preferences/:key", async (req, res, next) => {
  try {
    const deleted = await deletePreference(req.auth!.userId, String(req.params.key));
    res.json({ deleted, key: req.params.key });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Address History Controls (View & Delete)
// ---------------------------------------------------------------------------

apiRouter.get("/history", async (req, res, next) => {
  try {
    const history = await listAddressHistory(req.auth!.userId);
    res.json({ history, retentionDays: getConfig().HISTORY_RETENTION_DAYS });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/history/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAddressHistoryItem(req.auth!.userId, String(req.params.id));
    res.json({ deleted, id: req.params.id });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/history", async (req, res, next) => {
  try {
    const deletedCount = await deleteAllAddressHistory(req.auth!.userId);
    res.json({ deletedCount });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Evaluation Runs & Observability (Capability I)
// ---------------------------------------------------------------------------

apiRouter.get("/evals/runs", async (req, res, next) => {
  try {
    const db = await getDb();
    const runs = await db.query(
      `SELECT id AS "runId", prompt_version AS "promptVersion", llm_provider AS "llmProvider",
              maps_provider AS "mapsProvider", total_cases AS "totalCases",
              passed_cases AS "passedCases", failed_cases AS "failedCases",
              pass_rate AS "passRate", avg_tool_accuracy AS "avgToolAccuracy",
              avg_latency_ms AS "avgLatencyMs", total_estimated_cost_usd AS "totalEstimatedCostUsd",
              failure_rate AS "failureRate", results_json AS "results", created_at AS "createdAt"
       FROM evaluation_runs
       ORDER BY created_at DESC
       LIMIT 10`,
    );
    // Scope runtime security events strictly to the caller's own session (plus non-PII eval run events)
    const events = await db.query(
      `SELECT id, event_type AS "eventType", severity, payload_redacted_json AS "payload", created_at AS "createdAt"
       FROM evaluation_events
       WHERE session_id = $1 OR run_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 25`,
      [req.auth!.sessionId],
    );
    res.json({ runs: runs.rows, recentSecurityEvents: events.rows });
  } catch (err) {
    next(err);
  }
});

apiRouter.post("/evals/run", aiRateLimiter, async (_req, res, next) => {
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const casesPath = path.resolve(__dirname, "../../../evals/cases.json");
    const raw = JSON.parse(fs.readFileSync(casesPath, "utf8")) as unknown[];
    const cases = raw.map((c) => EvalCaseSchema.parse(c));
    const summary = await executeEvalSuite(cases);
    res.json({ run: summary });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Multimodal Scene Understanding (Capability G) & Travel Notes RAG (Cap. H)
// ---------------------------------------------------------------------------

apiRouter.post("/ai/vision", aiRateLimiter, async (req, res, next) => {
  try {
    const parsed = VisionAnalysisRequestSchema.parse(req.body);
    const analysis = await analyzeSceneImage(parsed);
    res.json({ analysis });
  } catch (err) {
    next(err);
  }
});

apiRouter.get("/notes", async (req, res, next) => {
  try {
    const notes = await listTravelNotes(req.auth!.userId);
    res.json({ notes });
  } catch (err) {
    next(err);
  }
});

apiRouter.post("/notes", async (req, res, next) => {
  try {
    const body = z
      .object({
        placeKeyword: z.string().min(2).max(80),
        title: z.string().min(2).max(120),
        content: z.string().min(3).max(800),
      })
      .parse(req.body);
    const out = await createTravelNote({
      userId: req.auth!.userId,
      ...body,
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

apiRouter.delete("/notes/:id", async (req, res, next) => {
  try {
    const deleted = await deleteTravelNote(req.auth!.userId, String(req.params.id));
    res.json({ deleted, id: req.params.id });
  } catch (err) {
    next(err);
  }
});
