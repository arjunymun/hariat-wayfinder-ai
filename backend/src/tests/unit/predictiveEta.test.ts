import { describe, expect, it } from "vitest";
import { computePredictiveEta } from "../../services/predictiveEta.js";

describe("predictiveEta (prototype uncertainty model)", () => {
  it("produces ordered optimistic <= expected <= conservative band with honest provenance", () => {
    const eta = computePredictiveEta({
      baseDriveSeconds: 900,
      dwellMinutes: 12,
      stopCount: 2,
      departureIso: "2026-12-19T16:30:00Z", // Afternoon peak
      routingProvider: "osrm_live",
    });

    expect(eta.optimisticMinutes).toBeLessThanOrEqual(eta.expectedMinutes);
    expect(eta.expectedMinutes).toBeLessThanOrEqual(eta.conservativeMinutes);
    expect(eta.isPrototypeModel).toBe(true);
    expect(eta.dataProvenance.toLowerCase()).toContain("prototype");
    expect(eta.uncertaintyDrivers.length).toBeGreaterThan(0);
  });

  it("widens uncertainty and reflects disruption delta", () => {
    const calm = computePredictiveEta({
      baseDriveSeconds: 600,
      dwellMinutes: 0,
      stopCount: 0,
      departureIso: "2026-12-19T03:00:00Z",
    });
    const disrupted = computePredictiveEta({
      baseDriveSeconds: 600,
      dwellMinutes: 0,
      stopCount: 0,
      departureIso: "2026-12-19T03:00:00Z",
      activeDisruptionMinutes: 10,
    });

    expect(disrupted.expectedMinutes).toBeGreaterThan(calm.expectedMinutes + 8);
    expect(disrupted.confidenceScore).toBeLessThanOrEqual(calm.confidenceScore);
  });
});
