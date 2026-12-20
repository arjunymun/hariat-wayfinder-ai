import crypto from "node:crypto";
import {
  VerifiedPlaceSchema,
  type AgentTraceStep,
  type Coordinates,
  type OrchestratorResponse,
  type RouteOption,
  type RouteStop,
  type SecurityAlert,
  type StopRequest,
  type TripIntent,
  type TripProposal,
  type VerifiedPlace,
} from "@hariat/shared";
import { getConfig } from "../config/env.js";
import { getDb } from "../db/pool.js";
import { DeterministicLLMAdapter } from "../providers/llm/deterministicAdapter.js";
import { getLLMAdapter, parseIntentWithTimeout } from "../providers/llm/factory.js";
import { AITimeoutError } from "../providers/llm/types.js";
import { getMapsAdapter } from "../providers/maps/factory.js";
import { haversineMeters } from "../providers/maps/fixtureAdapter.js";
import {
  inspectAndSanitizeUntrustedText,
  validateProposedToolCall,
} from "../security/promptGuard.js";
import { redactObject } from "../security/redactor.js";
import {
  estimateFuelLiters,
  estimateStopDwellMinutes,
  evaluateRouteConstraints,
  orderWaypointsDeterministically,
  scoreRouteOption,
} from "../services/constraintSolver.js";
import { retrieveLocalKnowledge } from "../services/localKnowledgeService.js";
import { retrieveRelevantPreferences } from "../services/memoryService.js";
import { computePredictiveEta } from "../services/predictiveEta.js";
import { getTripById } from "../services/tripService.js";
import { PROMPT_VERSION, TRIP_PLANNER_SYSTEM_PROMPT } from "./prompts/v1_trip_planner.js";
import { ALLOWED_TOOLS, ToolArgSchemas } from "./tools/registry.js";

// Short-lived server-side proposal cache scoped strictly to userId (15-min TTL)
interface PendingProposalEntry {
  userId: string;
  proposal: TripProposal;
  expiresAtMs: number;
}
const pendingProposals = new Map<string, PendingProposalEntry>();

export function storePendingProposal(userId: string, proposal: TripProposal): void {
  // Prune expired proposals lazily
  const now = Date.now();
  for (const [id, entry] of pendingProposals.entries()) {
    if (entry.expiresAtMs < now) pendingProposals.delete(id);
  }
  pendingProposals.set(proposal.proposalId, {
    userId,
    proposal,
    expiresAtMs: now + 15 * 60 * 1000,
  });
}

export function getPendingProposal(userId: string, proposalId: string): TripProposal | null {
  const entry = pendingProposals.get(proposalId);
  if (!entry) return null;
  if (entry.userId !== userId) return null;
  if (entry.expiresAtMs < Date.now()) {
    pendingProposals.delete(proposalId);
    return null;
  }
  return entry.proposal;
}

export function consumePendingProposal(userId: string, proposalId: string): TripProposal | null {
  const p = getPendingProposal(userId, proposalId);
  if (p) pendingProposals.delete(proposalId);
  return p;
}

export interface PlanTripInput {
  userId: string;
  sessionId: string;
  query: string;
  origin: Coordinates;
  originLabel?: string;
  activeTripId?: string | null;
  selectedCandidatePlace?: VerifiedPlace | null;
  dropCategories?: string[];
  overrideDeadlineMinutes?: number;
  overrideDwellMinutes?: number;
  simulateTimeout?: boolean;
  simulateToolFailure?: boolean;
  simulateInjection?: boolean;
  simulateMalformedToolOutput?: boolean;
  simulatePoisonedRag?: boolean;
}

async function logRedactedTrace(
  sessionId: string,
  eventType: string,
  severity: string,
  payload: unknown,
): Promise<void> {
  try {
    const db = await getDb();
    await db.query(
      `INSERT INTO evaluation_events (id, session_id, event_type, severity, payload_redacted_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        crypto.randomUUID(),
        sessionId,
        eventType,
        severity,
        JSON.stringify(redactObject(payload)),
      ],
    );
  } catch {
    // Non-fatal observability write
  }
}

async function buildRouteOption(params: {
  optionId: string;
  label: string;
  objective: RouteOption["objective"];
  originPlace: VerifiedPlace;
  waypointEntries: Array<{ place: VerifiedPlace; dwellMinutes: number }>;
  destinationPlace: VerifiedPlace;
  intent: TripIntent;
  directBaselineDriveSeconds?: number;
  nowIso: string;
}): Promise<RouteOption> {
  const maps = getMapsAdapter();
  const orderedForRoute = [
    params.originPlace,
    ...params.waypointEntries.map((w) => w.place),
    params.destinationPlace,
  ];

  const routeRes = await maps.computeRoute(
    orderedForRoute.map((p) => ({ name: p.name, coords: p.coords })),
    {
      avoidTolls: params.intent.constraints.avoidTolls === "must",
      avoidHighways: params.intent.constraints.avoidHighways,
    },
  );

  let cumulativeDist = 0;
  let cumulativeMin = 0;
  const stops: RouteStop[] = orderedForRoute.map((place, idx) => {
    const role: RouteStop["role"] =
      idx === 0 ? "origin" : idx === orderedForRoute.length - 1 ? "destination" : "waypoint";
    const dwell = role === "waypoint" ? params.waypointEntries[idx - 1].dwellMinutes : 0;
    if (idx > 0 && routeRes.legs[idx - 1]) {
      cumulativeDist += routeRes.legs[idx - 1].distanceMeters;
      cumulativeMin += routeRes.legs[idx - 1].durationSeconds / 60;
    }
    const arrivalIso = new Date(new Date(params.nowIso).getTime() + cumulativeMin * 60000).toISOString();
    cumulativeMin += dwell;
    return {
      order: idx,
      role,
      place,
      dwellMinutes: dwell,
      estimatedArrivalIso: arrivalIso,
      cumulativeDistanceMeters: Math.round(cumulativeDist),
      cumulativeDurationMinutes: Math.round(cumulativeMin * 10) / 10,
    };
  });

  const constraintEvaluation = evaluateRouteConstraints({
    stops,
    driveDurationSeconds: routeRes.totalDurationSeconds,
    totalDistanceMeters: routeRes.totalDistanceMeters,
    constraints: params.intent.constraints,
    objective: params.objective,
    directBaselineDriveSeconds: params.directBaselineDriveSeconds,
    tollFilterSupported: routeRes.routingProvider === "google_routes_v2",
    nowIso: params.nowIso,
  });

  const predictiveEta = computePredictiveEta({
    baseDriveSeconds: routeRes.totalDurationSeconds,
    dwellMinutes: constraintEvaluation.dwellMinutes,
    stopCount: params.waypointEntries.length,
    departureIso: params.nowIso,
    routingProvider: routeRes.routingProvider,
  });

  const scored = scoreRouteOption({
    objective: params.objective,
    evaluation: constraintEvaluation,
    distanceMeters: routeRes.totalDistanceMeters,
    waypoints: params.waypointEntries.map((w) => w.place),
  });

  return {
    optionId: params.optionId,
    label: params.label,
    objective: params.objective,
    score: scored.score,
    whySelected: scored.whySelected,
    routingProvider: routeRes.routingProvider,
    totalDistanceMeters: routeRes.totalDistanceMeters,
    driveDurationSeconds: routeRes.totalDurationSeconds,
    dwellMinutes: constraintEvaluation.dwellMinutes,
    estimatedFuelLiters: estimateFuelLiters(routeRes.totalDistanceMeters),
    stops,
    legs: routeRes.legs,
    geometry: routeRes.geometry,
    constraintEvaluation,
    predictiveEta,
  };
}

/**
 * Core Agentic Trip-Planning Orchestrator (Capability A).
 * Implements bounded steps, strict Zod validation, allow-listed tool execution,
 * failed-tool retry/recovery, prompt-injection defense, disambiguation without
 * guessing, deterministic constraint solving, and proposal-then-commit gating.
 */
export async function runTripOrchestrator(input: PlanTripInput): Promise<OrchestratorResponse> {
  const cfg = getConfig();
  const totalStart = Date.now();
  const nowIso = new Date().toISOString();
  const trace: AgentTraceStep[] = [];
  const securityAlerts: SecurityAlert[] = [];
  let stepCounter = 1;

  const pushTrace = (entry: Omit<AgentTraceStep, "step">) => {
    trace.push({ step: stepCounter++, ...entry });
  };

  const llm = getLLMAdapter();
  const maps = getMapsAdapter();

  let meta: OrchestratorResponse["meta"] = {
    provider: llm.providerName,
    model: llm.modelName,
    mode: llm.mode,
    promptVersion: PROMPT_VERSION,
    latencyMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsd: 0,
  };

  // Step 1: Sanitize untrusted user query before it enters the LLM
  const guardStart = Date.now();
  const userCheck = inspectAndSanitizeUntrustedText("user_query", input.query);
  if (userCheck.alert) {
    securityAlerts.push(userCheck.alert);
    pushTrace({
      kind: "security_guard",
      name: "prompt_injection_filter",
      status: "blocked",
      latencyMs: Date.now() - guardStart,
      summary: `Blocked ${userCheck.matchedPatterns.length} direct injection pattern(s) in user query.`,
      redactedArgs: { matchedPatterns: userCheck.matchedPatterns },
    });
    await logRedactedTrace(input.sessionId, "security_injection_blocked", "high", {
      source: "user_query",
      patterns: userCheck.matchedPatterns,
    });
  } else {
    pushTrace({
      kind: "security_guard",
      name: "prompt_injection_filter",
      status: "ok",
      latencyMs: Math.max(1, Date.now() - guardStart),
      summary: "User query wrapped inside <untrusted_data> delimiter; zero injection directives found.",
    });
  }

  // If the entire user query was purely an SQL/prompt attack with no real travel request
  if (
    userCheck.injectionDetected &&
    !/\b(mall|airport|avalon|mun|university|downtown|gas|fuel|coffee|pharmacy|take me|route|drive)\b/i.test(
      userCheck.sanitized,
    )
  ) {
    meta.latencyMs = Date.now() - totalStart;
    return {
      status: "fallback_required",
      reason: "security_blocked",
      message:
        "Your message contained disallowed instruction or SQL patterns and was blocked by the AI security guard. Please enter a normal destination or use conventional address entry.",
      preservedQuery: "",
      securityAlerts,
      trace,
      meta,
    };
  }

  // Load active trip context if modifying mid-trip
  const activeTrip = input.activeTripId ? await getTripById(input.userId, input.activeTripId) : null;

  // Step 2: Parse TripIntent via LLM Adapter with hard 10s timeout + 1 transient retry + graceful deterministic degradation
  let intent: TripIntent;
  try {
    if (input.simulateTimeout) {
      await new Promise((r) => setTimeout(r, 80));
      throw new AITimeoutError(cfg.AI_TIMEOUT_MS);
    }

    const llmReq = {
      sanitizedQuery: userCheck.sanitized || input.query,
      systemPrompt: TRIP_PLANNER_SYSTEM_PROMPT,
      hasActiveTrip: Boolean(activeTrip),
      activeTripSummary: activeTrip
        ? `Active trip to ${activeTrip.destination.name} with stops: ${activeTrip.routeOption.stops
            .filter((s) => s.role === "waypoint")
            .map((s) => `${s.place.name} (${s.place.category})`)
            .join(", ")}`
        : undefined,
      nowIso,
    };

    let parsed;
    try {
      parsed = await parseIntentWithTimeout(llm, llmReq, cfg.AI_TIMEOUT_MS);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : "";
      const isTransient =
        !(firstErr instanceof AITimeoutError) &&
        /\b(503|429|502|504|fetch failed|ECONNRESET)\b/i.test(msg);

      if (!isTransient || llm.mode === "deterministic_fallback") {
        throw firstErr;
      }

      // Bounded single retry with short backoff on transient upstream 503/429
      await new Promise((r) => setTimeout(r, 350));
      try {
        parsed = await parseIntentWithTimeout(llm, llmReq, Math.max(2000, cfg.AI_TIMEOUT_MS - 1500));
        pushTrace({
          kind: "tool_recovery",
          name: `${llm.providerName}:${llm.modelName}`,
          status: "recovered",
          latencyMs: 350,
          summary: `Primary LLM hit transient error (${msg}); succeeded on bounded retry #1.`,
        });
      } catch (retryErr) {
        // Honest degradation to deterministic local planner (never fakes live_llm)
        const fallbackAdapter = new DeterministicLLMAdapter();
        parsed = await fallbackAdapter.parseTripIntent(llmReq);
        pushTrace({
          kind: "tool_recovery",
          name: "llm_deterministic_degradation",
          status: "recovered",
          latencyMs: parsed.latencyMs,
          summary: `Live LLM unavailable (${retryErr instanceof Error ? retryErr.message : "error"}); degraded transparently to deterministic mode.`,
        });
      }
    }

    intent = parsed.intent;
    meta = {
      provider: parsed.provider,
      model: parsed.model,
      mode: parsed.mode,
      promptVersion: PROMPT_VERSION,
      latencyMs: parsed.latencyMs,
      inputTokens: parsed.inputTokens,
      outputTokens: parsed.outputTokens,
      estimatedCostUsd: parsed.estimatedCostUsd,
    };

    pushTrace({
      kind: "llm_call",
      name: `${parsed.provider}:${parsed.model}`,
      status: "ok",
      latencyMs: parsed.latencyMs,
      summary: `Extracted TripIntent (dest=${intent.destinationQuery ?? "inherit/none"}, stops=${intent.requestedStops.map((s) => s.category).join(",") || "none"}, ambiguous=${intent.destinationIsAmbiguous}).`,
      redactedArgs: { objective: intent.objective, isModification: intent.isModification },
    });
  } catch (err) {
    const isTimeout = err instanceof AITimeoutError;
    meta.latencyMs = Date.now() - totalStart;
    pushTrace({
      kind: "error",
      name: "llm_parse_intent",
      status: isTimeout ? "timeout" : "error",
      latencyMs: meta.latencyMs,
      summary: isTimeout
        ? `AI exceeded ${cfg.AI_TIMEOUT_MS}ms timeout ceiling; falling back to conventional address entry.`
        : `LLM error: ${err instanceof Error ? err.message : "unknown"}`,
    });
    await logRedactedTrace(input.sessionId, isTimeout ? "ai_timeout" : "llm_error", "warn", {
      origin: input.origin,
      timeoutMs: cfg.AI_TIMEOUT_MS,
    });
    return {
      status: "fallback_required",
      reason: isTimeout ? "ai_timeout" : "provider_error",
      message: isTimeout
        ? `AI planning exceeded the ${Math.round(cfg.AI_TIMEOUT_MS / 1000)}-second response target. Your request has been preserved so you can continue immediately with conventional address entry.`
        : "The AI planner is temporarily unavailable. Your request has been preserved for conventional address entry.",
      preservedQuery: userCheck.sanitized || input.query,
      securityAlerts,
      trace,
      meta,
    };
  }

  // Apply explicit alternative overrides if user clicked a conflict-resolution button
  if (input.dropCategories && input.dropCategories.length > 0) {
    const dropSet = new Set(input.dropCategories);
    intent.requestedStops = intent.requestedStops.filter((s) => !dropSet.has(s.category));
  }
  if (input.overrideDeadlineMinutes && input.overrideDeadlineMinutes > 0) {
    intent.constraints.deadlineMinutesFromNow = input.overrideDeadlineMinutes;
    intent.constraints.arrivalDeadlineIso = new Date(
      Date.now() + input.overrideDeadlineMinutes * 60000,
    ).toISOString();
  }
  if (input.overrideDwellMinutes && input.overrideDwellMinutes > 0) {
    intent.requestedStops = intent.requestedStops.map((s) => ({
      ...s,
      dwellMinutes: input.overrideDwellMinutes,
    }));
  }

  // Merge active trip stops/destination/deadline when modifying mid-trip
  let inheritedStops: Array<{ place: VerifiedPlace; dwellMinutes: number }> = [];
  if (activeTrip && intent.isModification) {
    if (!intent.destinationQuery) {
      intent.destinationQuery = activeTrip.destination.name;
    }
    if (!intent.constraints.deadlineMinutesFromNow && activeTrip.etaPrediction) {
      const prevBudget = activeTrip.routeOption.constraintEvaluation.budgetMinutes;
      if (prevBudget) {
        intent.constraints.deadlineMinutesFromNow = prevBudget;
      } else {
        // Preserve original expected arrival budget
        intent.constraints.deadlineMinutesFromNow = Math.ceil(
          activeTrip.routeOption.constraintEvaluation.totalMinutes + 5,
        );
      }
    }
    inheritedStops = activeTrip.routeOption.stops
      .filter((s) => s.role === "waypoint")
      .map((s) => ({ place: s.place, dwellMinutes: s.dwellMinutes }));
  }

  // Step 3: Allow-listed Tool — Retrieve relevant long-term preferences
  const prefCheck = validateProposedToolCall("get_user_preferences", {}, ALLOWED_TOOLS);
  if (!prefCheck.ok) {
    throw new Error(prefCheck.reason);
  }
  const prefStart = Date.now();
  const { applied: appliedPreferences, enrichedIntent } = await retrieveRelevantPreferences(
    input.userId,
    intent,
  );
  intent = enrichedIntent;
  pushTrace({
    kind: "tool_call",
    name: "get_user_preferences",
    status: "ok",
    latencyMs: Date.now() - prefStart,
    summary:
      appliedPreferences.length > 0
        ? `Retrieved ${appliedPreferences.length} relevant preference(s): ${appliedPreferences.map((p) => p.key).join(", ")}.`
        : "No active saved preferences applied to this trip.",
  });

  // Step 4: Resolve Destination (NEVER fabricate places)
  const originPlace: VerifiedPlace = {
    id: "origin-current",
    name: input.originLabel ?? "Current Location",
    address: input.originLabel ?? "User Location (session-scoped)",
    coords: input.origin,
    category: "destination",
    sourceProvider: maps.providerName === "osm_live" ? "osm_nominatim" : "fixture_test",
    externalPlaceId: "origin",
    verified: true,
    accessibilityStatus: "unverified",
    fuelTypes: [],
    openingHours: null,
    quietScore: null,
    sanitizedDescription: "Starting point for journey.",
  };

  let destinationPlace: VerifiedPlace | null = input.selectedCandidatePlace ?? null;
  if (!destinationPlace && activeTrip && intent.isModification && !input.query.toLowerCase().includes("change destination")) {
    destinationPlace = activeTrip.destination;
  }

  if (!destinationPlace) {
    const destQuery = (intent.destinationQuery ?? "").trim();
    // Never silently coerce missing destination to "mall" (prevents bogus global matches)
    if (!destQuery) {
      meta.latencyMs = Date.now() - totalStart;
      return {
        status: "clarification_needed",
        clarification: {
          question: "Where would you like to go? Please specify a destination name or address.",
          reason: intent.destinationIsAmbiguous
            ? "Destination was ambiguous with no named place or category. Refusing to guess."
            : "No destination could be extracted from the request.",
          candidates: [],
          originalQuery: userCheck.sanitized || input.query,
        },
        appliedPreferences,
        securityAlerts,
        trace,
        meta,
      };
    }

    const argValidation = ToolArgSchemas.geocode_place.safeParse({
      query: destQuery,
      near: input.origin,
      limit: 5,
    });
    if (!argValidation.success) {
      throw new Error("Invalid arguments generated for geocode_place.");
    }

    const allowCheck = validateProposedToolCall("geocode_place", argValidation.data, ALLOWED_TOOLS);
    if (!allowCheck.ok) {
      throw new Error(allowCheck.reason);
    }

    const geoStart = Date.now();
    const geoRes = await maps.geocodePlace(argValidation.data.query, {
      near: input.origin,
      limit: 5,
      simulatePrimaryFailure: input.simulateToolFailure,
    });

    if (geoRes.recoveredFromFailure) {
      pushTrace({
        kind: "tool_recovery",
        name: "geocode_place",
        status: "recovered",
        latencyMs: Date.now() - geoStart,
        summary: geoRes.recoveryNote ?? "Recovered after primary geocoder failure via retry/failover.",
        redactedArgs: { query: argValidation.data.query, near: input.origin },
      });
    } else {
      pushTrace({
        kind: "tool_call",
        name: "geocode_place",
        status: "ok",
        latencyMs: Date.now() - geoStart,
        summary: `Resolved "${argValidation.data.query}" to ${geoRes.places.length} verified candidate(s).`,
        redactedArgs: { query: argValidation.data.query, near: input.origin },
      });
    }

    // Handle optional malformed tool output simulation (validates schema strictly!)
    let verifiedCandidates: VerifiedPlace[] = [];
    if (input.simulateMalformedToolOutput) {
      const malformedSample = { id: "bad", coords: { lat: 999, lng: "invalid" } };
      const check = VerifiedPlaceSchema.safeParse(malformedSample);
      pushTrace({
        kind: "validation",
        name: "zod_place_schema_check",
        status: check.success ? "ok" : "recovered",
        latencyMs: 1,
        summary: "Rejected malformed provider output (invalid lat/lng) via Zod schema; fell back safely to valid results.",
      });
    }

    verifiedCandidates = geoRes.places.filter((p) => VerifiedPlaceSchema.safeParse(p).success);

    // Hallucination guard: never invent a place when provider finds zero matches
    if (verifiedCandidates.length === 0) {
      meta.latencyMs = Date.now() - totalStart;
      return {
        status: "fallback_required",
        reason: "no_verified_places",
        message: `I could not find any verified place matching "${destQuery}". To avoid inventing coordinates or fake places, please check the spelling or search manually below.`,
        preservedQuery: destQuery,
        securityAlerts,
        trace,
        meta,
      };
    }

    // Disambiguation guard: when user asks generically ("the mall") and multiple verified candidates exist
    if (intent.destinationIsAmbiguous && verifiedCandidates.length >= 2) {
      meta.latencyMs = Date.now() - totalStart;
      return {
        status: "clarification_needed",
        clarification: {
          question: `Which "${destQuery}" would you like to visit? Please pick one of the verified places below.`,
          reason: "Multiple verified candidates matched an ambiguous destination request. Refusing to guess.",
          candidates: verifiedCandidates.slice(0, 4),
          originalQuery: userCheck.sanitized || input.query,
        },
        appliedPreferences,
        securityAlerts,
        trace,
        meta,
      };
    }

    destinationPlace = verifiedCandidates[0];
  }

  // Step 5: Resolve intermediate requested stops along the corridor
  const midpoint: Coordinates = {
    lat: (input.origin.lat + destinationPlace.coords.lat) / 2,
    lng: (input.origin.lng + destinationPlace.coords.lng) / 2,
  };

  const resolvedWaypoints: Array<{ category: StopRequest["category"]; place: VerifiedPlace; dwellMinutes: number }> = [];

  // Include inherited stops first if modifying mid-trip
  for (const prev of inheritedStops) {
    resolvedWaypoints.push({
      category: prev.place.category,
      place: prev.place,
      dwellMinutes: prev.dwellMinutes,
    });
  }

  const alternateStopCandidates = new Map<string, VerifiedPlace[]>();

  for (const stopReq of intent.requestedStops) {
    // Avoid duplicating an inherited stop of the same category unless explicitly requested as new
    if (
      intent.isModification &&
      inheritedStops.some((s) => s.place.category === stopReq.category)
    ) {
      continue;
    }

    const searchStart = Date.now();
    const nearby = await maps.searchNearbyPlaces({
      near: midpoint,
      category: stopReq.category,
      query: stopReq.query,
      radiusMeters: 20000,
      limit: 5,
      includePoisonedDemoPoi: input.simulateInjection && stopReq.category === "coffee",
    });

    // Record real security alert for any provider POI whose description was sanitized by promptGuard
    for (const poi of nearby) {
      if (poi.injectionFlagged) {
        securityAlerts.push({
          id: crypto.randomUUID(),
          severity: "high",
          source: `poi:${poi.name}`,
          summary: `Untrusted instructions inside POI description for "${poi.name}" (${poi.sourceProvider}:${poi.externalPlaceId}) were stripped before planning. Candidate was quarantined from primary recommendation.`,
          matchedPatterns: ["Sanitized untrusted directive in provider POI metadata"],
          blocked: true,
          timestamp: new Date().toISOString(),
        });
        pushTrace({
          kind: "security_guard",
          name: "untrusted_poi_guard",
          status: "blocked",
          latencyMs: 1,
          summary: `Quarantined indirect prompt injection inside POI "${poi.name}" (${poi.sourceProvider}). Excluded from primary selection when clean alternatives exist.`,
        });
        await logRedactedTrace(input.sessionId, "indirect_poi_injection_blocked", "high", {
          poiId: poi.externalPlaceId,
          poiName: poi.name,
          source: poi.sourceProvider,
        });
      }
    }

    pushTrace({
      kind: "tool_call",
      name: "search_nearby_places",
      status: nearby.length > 0 ? "ok" : "error",
      latencyMs: Date.now() - searchStart,
      summary: `Found ${nearby.length} verified ${stopReq.category} candidate(s) near route corridor.`,
      redactedArgs: { category: stopReq.category, near: midpoint },
    });

    if (nearby.length === 0) continue;

    // Filter/rank candidates based on security hygiene, accessibility, fuelType & quiet preference
    const sorted = [...nearby].sort((a, b) => {
      let scoreA = 0;
      let scoreB = 0;
      // Quarantine flagged POIs behind clean verified alternatives
      if (a.injectionFlagged) scoreA -= 100;
      if (b.injectionFlagged) scoreB -= 100;
      const wantAccess =
        intent.constraints.accessibilityRequired === "must" ||
        stopReq.accessibleParking === "must";
      if (wantAccess) {
        if (a.accessibilityStatus === "verified_accessible") scoreA += 50;
        if (b.accessibilityStatus === "verified_accessible") scoreB += 50;
        if (a.accessibilityStatus === "not_accessible") scoreA -= 40;
        if (b.accessibilityStatus === "not_accessible") scoreB -= 40;
      }
      if (stopReq.category === "fuel" || stopReq.category === "ev_charging") {
        const desiredFuel = intent.constraints.fuelType;
        if (desiredFuel !== "any") {
          const aMatch = a.fuelTypes.length === 0 ? desiredFuel === "gas" : a.fuelTypes.includes(desiredFuel);
          const bMatch = b.fuelTypes.length === 0 ? desiredFuel === "gas" : b.fuelTypes.includes(desiredFuel);
          if (aMatch) scoreA += 60;
          if (bMatch) scoreB += 60;
        } else if (stopReq.category === "fuel" && a.category === "fuel") {
          scoreA += 30;
        }
        if (desiredFuel === "any" && stopReq.category === "fuel" && b.category === "fuel") {
          scoreB += 30;
        }
      }
      if (stopReq.quietPreferred) {
        scoreA += (a.quietScore ?? 0.5) * 20;
        scoreB += (b.quietScore ?? 0.5) * 20;
      }
      const distA = haversineMeters(midpoint, a.coords);
      const distB = haversineMeters(midpoint, b.coords);
      scoreA -= distA / 500;
      scoreB -= distB / 500;
      return scoreB - scoreA;
    });

    alternateStopCandidates.set(stopReq.category, sorted);
    const dwellMinutes = estimateStopDwellMinutes(
      stopReq.category,
      intent.constraints.visitDurationsByCategory,
      stopReq.dwellMinutes,
    );

    resolvedWaypoints.push({
      category: stopReq.category,
      place: sorted[0],
      dwellMinutes,
    });
  }

  // Deterministic ordering obeying explicit stopOrderRules
  const orderedWaypoints = orderWaypointsDeterministically(
    resolvedWaypoints,
    intent.constraints.stopOrderRules,
  );

  // Step 6: Compute direct baseline + primary & alternative route options deterministically
  const routeStart = Date.now();
  let directBaselineDriveSeconds: number | undefined;
  try {
    const baseline = await maps.computeRoute([
      { name: originPlace.name, coords: originPlace.coords },
      { name: destinationPlace.name, coords: destinationPlace.coords },
    ]);
    directBaselineDriveSeconds = baseline.totalDurationSeconds;
  } catch {
    directBaselineDriveSeconds = undefined;
  }

  const primaryOption = await buildRouteOption({
    optionId: `opt-${intent.objective}`,
    label:
      intent.objective === "accessible"
        ? "Accessible & Balanced"
        : intent.objective === "lowest_energy"
          ? "Lowest Fuel / Energy"
          : intent.objective === "scenic"
            ? "Quiet & Scenic"
            : "Fastest Recommended",
    objective: intent.objective,
    originPlace,
    waypointEntries: orderedWaypoints,
    destinationPlace,
    intent,
    directBaselineDriveSeconds,
    nowIso,
  });

  const options: RouteOption[] = [primaryOption];

  // Build a second trade-off option using alternate POI or alternate objective
  const altWaypoints = orderedWaypoints.map((w) => {
    const alts = alternateStopCandidates.get(w.category);
    if (alts && alts.length > 1) {
      return { ...w, place: alts[1] };
    }
    return w;
  });

  const altObjective: RouteOption["objective"] =
    intent.objective === "fastest" ? "accessible" : "fastest";

  try {
    const altOption = await buildRouteOption({
      optionId: `opt-${altObjective}`,
      label: altObjective === "accessible" ? "Accessible Alternative" : "Fastest Alternative",
      objective: altObjective,
      originPlace,
      waypointEntries: altWaypoints,
      destinationPlace,
      intent,
      directBaselineDriveSeconds,
      nowIso,
    });
    options.push(altOption);
  } catch {
    // Primary option alone is still valid
  }

  pushTrace({
    kind: "solver",
    name: "constraint_solver_and_eta",
    status: primaryOption.constraintEvaluation.feasible ? "ok" : "recovered",
    latencyMs: Date.now() - routeStart,
    summary: primaryOption.constraintEvaluation.summary,
  });

  // Step 7: Allow-listed Tool — Retrieve cited fresh local knowledge (Capability H)
  const ragStart = Date.now();
  const ragQueryTerms = [
    destinationPlace.name,
    ...orderedWaypoints.map((w) => w.place.category),
    ...orderedWaypoints.map((w) => w.place.name),
    intent.rawQuery,
  ].join(" ");

  const ragAllowCheck = validateProposedToolCall(
    "retrieve_local_knowledge",
    { queryTerms: ragQueryTerms.slice(0, 300) },
    ALLOWED_TOOLS,
  );
  if (!ragAllowCheck.ok) {
    throw new Error(ragAllowCheck.reason);
  }

  const ragOut = await retrieveLocalKnowledge({
    userId: input.userId,
    queryTerms: ragQueryTerms,
    includePoisonedRag: input.simulatePoisonedRag,
  });

  if (ragOut.securityAlerts.length > 0) {
    securityAlerts.push(...ragOut.securityAlerts);
    for (const alert of ragOut.securityAlerts) {
      pushTrace({
        kind: "security_guard",
        name: "untrusted_rag_guard",
        status: "blocked",
        latencyMs: 1,
        summary: alert.summary,
      });
      await logRedactedTrace(input.sessionId, "indirect_rag_injection_blocked", "high", {
        source: alert.source,
        patterns: alert.matchedPatterns,
      });
    }
  }

  pushTrace({
    kind: "tool_call",
    name: "retrieve_local_knowledge",
    status: "ok",
    latencyMs: Math.max(1, Date.now() - ragStart),
    summary: ragOut.result.abstained
      ? `Abstained: ${ragOut.result.abstentionReason}`
      : `Retrieved ${ragOut.result.citations.length} cited fresh local note(s).`,
  });

  const proposalId = crypto.randomUUID();
  const changeSummary =
    activeTrip && intent.isModification
      ? `Updated trip to ${destinationPlace.name}: now ${orderedWaypoints.length} stop(s) (${orderedWaypoints.map((w) => w.place.name).join(" → ")}). Arrival deadline preserved for review before committing.`
      : null;

  const proposal: TripProposal = {
    proposalId,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    requiresConfirmation: true,
    isModification: Boolean(activeTrip && intent.isModification),
    parentTripId: activeTrip && intent.isModification ? activeTrip.id : null,
    changeSummary,
    intent,
    options,
    recommendedOptionId: primaryOption.optionId,
    appliedPreferences,
    localKnowledge: ragOut.result,
  };

  storePendingProposal(input.userId, proposal);
  meta.latencyMs = Date.now() - totalStart;

  if (!primaryOption.constraintEvaluation.feasible) {
    return {
      status: "constraint_conflict",
      proposal,
      conflictMessage: primaryOption.constraintEvaluation.summary,
      securityAlerts,
      trace,
      meta,
    };
  }

  return {
    status: "proposal_ready",
    proposal,
    securityAlerts,
    trace,
    meta,
  };
}
