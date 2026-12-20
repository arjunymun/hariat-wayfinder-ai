import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
import { resetConfigForTests } from "../../config/env.js";
import { runMigrations } from "../../db/migrate.js";
import { closeDb } from "../../db/pool.js";
import { FixtureMapsAdapter } from "../../providers/maps/fixtureAdapter.js";
import { setMapsAdapterForTests } from "../../providers/maps/factory.js";

const ORIGIN = { lat: 47.5615, lng: -52.7126 };

describe("Hariat Wayfinder REST API Integration", () => {
  const app = createApp();
  let sessionToken = "";

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    if (!process.env.DATABASE_URL) {
      process.env.DB_MODE = "pglite";
      process.env.PGLITE_DATA_DIR = "memory://";
    }
    process.env.MAPS_PROVIDER = "fixture";
    process.env.LLM_PROVIDER = "deterministic";
    resetConfigForTests();
    setMapsAdapterForTests(new FixtureMapsAdapter());
    await runMigrations();

    const sRes = await request(app).post("/api/v1/session").send({ displayName: "Integration Tester" });
    expect(sRes.status).toBe(200);
    sessionToken = sRes.body.token;
    expect(sessionToken.length).toBeGreaterThan(16);
  });

  afterAll(async () => {
    setMapsAdapterForTests(null);
    await closeDb();
  });

  it("exposes health metadata including honest DB/LLM mode", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.aiTimeoutMs).toBe(10000);
    expect(res.body.toolsCount).toBe(8);
  });

  it("handles ambiguous mall request by returning verified candidates instead of guessing", async () => {
    const res = await request(app)
      .post("/api/v1/ai/plan")
      .set("X-Session-Token", sessionToken)
      .send({ query: "Take me to the mall and stop for gas.", origin: ORIGIN });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("clarification_needed");
    expect(res.body.clarification.candidates.length).toBeGreaterThanOrEqual(2);
    expect(res.body.clarification.candidates.every((c: { verified: boolean }) => c.verified)).toBe(true);
  });

  it("plans, confirms with idempotency, reroutes off-route, simulates disruption, and deletes trip", async () => {
    const planRes = await request(app)
      .post("/api/v1/ai/plan")
      .set("X-Session-Token", sessionToken)
      .send({
        query: "Take me to the Avalon Mall, stop for fuel, and find a quiet coffee shop with accessible parking.",
        origin: ORIGIN,
      });
    expect(planRes.status).toBe(200);
    expect(planRes.body.status).toBe("proposal_ready");
    const proposalId = planRes.body.proposal.proposalId;

    // First confirm creates trip
    const confirm1 = await request(app)
      .post("/api/v1/ai/confirm")
      .set("X-Session-Token", sessionToken)
      .set("Idempotency-Key", "idem-key-test-001")
      .send({ proposalId, confirmed: true });
    expect(confirm1.status).toBe(201);
    const tripId = confirm1.body.trip.id;

    // Second confirm with identical Idempotency-Key replays cached response
    const confirm2 = await request(app)
      .post("/api/v1/ai/confirm")
      .set("X-Session-Token", sessionToken)
      .set("Idempotency-Key", "idem-key-test-001")
      .send({ proposalId, confirmed: true });
    expect(confirm2.status).toBe(201);
    expect(confirm2.headers["x-idempotent-replay"]).toBe("true");
    expect(confirm2.body.trip.id).toBe(tripId);

    // Off-route GPS triggers deterministic recalculation
    const coords = confirm1.body.trip.routeOption.geometry.coordinates;
    const mid = coords[Math.floor(coords.length / 2)];
    const offRes = await request(app)
      .post(`/api/v1/trips/${tripId}/live-location`)
      .set("X-Session-Token", sessionToken)
      .send({ coords: { lat: mid[1] + 0.004, lng: mid[0] + 0.004 } });
    expect(offRes.status).toBe(200);
    expect(offRes.body.offRoute).toBe(true);
    expect(offRes.body.recalculated).toBe(true);

    // Simulated disruption labels provenance explicitly as 'simulated'
    const disRes = await request(app)
      .post(`/api/v1/trips/${tripId}/disruption`)
      .set("X-Session-Token", sessionToken)
      .send({ type: "road_closure" });
    expect(disRes.status).toBe(200);
    expect(disRes.body.disruption.sourceLabel).toBe("simulated");
    expect(disRes.body.disruption.recommendedAlternative).toBeTruthy();

    // Clean up trip
    const delRes = await request(app)
      .delete(`/api/v1/trips/${tripId}`)
      .set("X-Session-Token", sessionToken);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
  });

  it("blocks indirect prompt injection in POI descriptions and recovers from tool failure", async () => {
    const res = await request(app)
      .post("/api/v1/ai/plan")
      .set("X-Session-Token", sessionToken)
      .send({
        query: "Take me to the Avalon Mall and find a quiet coffee shop.",
        origin: ORIGIN,
        simulateInjection: true,
        simulateToolFailure: true,
      });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("proposal_ready");
    expect(res.body.securityAlerts.some((a: { blocked: boolean }) => a.blocked)).toBe(true);
    expect(res.body.trace.some((t: { status: string }) => t.status === "recovered")).toBe(true);
  });

  it("falls back cleanly on AI timeout while preserving user destination", async () => {
    const res = await request(app)
      .post("/api/v1/ai/plan")
      .set("X-Session-Token", sessionToken)
      .send({
        query: "Take me to Avalon Mall via Kenmount Road",
        origin: ORIGIN,
        simulateTimeout: true,
      });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("fallback_required");
    expect(res.body.reason).toBe("ai_timeout");
    expect(res.body.preservedQuery).toContain("Avalon Mall");

    // Conventional manual trip fallback works without AI
    const manual = await request(app)
      .post("/api/v1/trips/manual")
      .set("X-Session-Token", sessionToken)
      .send({ origin: ORIGIN, destinationQuery: "Avalon Mall" });
    expect(manual.status).toBe(201);
    expect(manual.body.trip.destination.name).toBe("Avalon Mall");
  });

  it("saves, applies, exposes, and deletes explicit memory preferences and history", async () => {
    const putRes = await request(app)
      .put("/api/v1/preferences/avoid_tolls")
      .set("X-Session-Token", sessionToken)
      .send({ value: true, sourceNote: "User integration test" });
    expect(putRes.status).toBe(200);

    const planRes = await request(app)
      .post("/api/v1/ai/plan")
      .set("X-Session-Token", sessionToken)
      .send({ query: "Take me to Avalon Mall", origin: ORIGIN });
    expect(planRes.body.proposal.appliedPreferences.some((p: { key: string }) => p.key === "avoid_tolls")).toBe(true);

    const delPref = await request(app)
      .delete("/api/v1/preferences/avoid_tolls")
      .set("X-Session-Token", sessionToken);
    expect(delPref.status).toBe(200);
    expect(delPref.body.deleted).toBe(true);

    const clearHist = await request(app)
      .delete("/api/v1/history")
      .set("X-Session-Token", sessionToken);
    expect(clearHist.status).toBe(200);
  });
});
