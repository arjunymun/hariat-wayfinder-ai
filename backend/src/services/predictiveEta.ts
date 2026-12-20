import type { PredictiveEta } from "@hariat/shared";
import trafficProfile from "../data/trafficProfile.json" with { type: "json" };

export interface PredictiveEtaInput {
  baseDriveSeconds: number;
  dwellMinutes: number;
  stopCount: number;
  departureIso?: string;
  observedPaceRatio?: number;
  activeDisruptionMinutes?: number;
  routingProvider?: string;
}

/**
 * Deterministic Prototype Predictive ETA Model (Capability E).
 * Uses base route-provider geometry + reproducible simulated time-of-day variance
 * profile (`trafficProfile.json`) + stop dwell uncertainty + observed trip pace.
 * Transparently labeled as a prototype model — never claims live traffic telemetry.
 */
export function computePredictiveEta(input: PredictiveEtaInput): PredictiveEta {
  const departure = input.departureIso ? new Date(input.departureIso) : new Date();
  const hour = departure.getUTCHours();
  const profile =
    trafficProfile.hourlyProfiles.find((p) => p.hour === hour) ??
    trafficProfile.hourlyProfiles[12];

  const baseDriveMinutes = Math.max(1, input.baseDriveSeconds / 60);
  const paceRatio = input.observedPaceRatio
    ? Math.min(1.6, Math.max(0.75, input.observedPaceRatio))
    : 1.0;

  const disruptionExtra = Math.max(0, input.activeDisruptionMinutes ?? 0);
  const expectedDriveMinutes = baseDriveMinutes * profile.multiplier * paceRatio + disruptionExtra;
  const dwellMinutes = Math.max(0, input.dwellMinutes);

  // Uncertainty grows with time-of-day spread, number of intermediate stops, and active disruptions
  const driveSpread = expectedDriveMinutes * profile.spreadPct;
  const stopUncertainty = input.stopCount * 1.5;
  const disruptionUncertainty = disruptionExtra > 0 ? disruptionExtra * 0.25 : 0;

  const expectedMinutes = round1(expectedDriveMinutes + dwellMinutes);
  const optimisticMinutes = round1(
    Math.max(baseDriveMinutes * 0.88 + dwellMinutes * 0.85, expectedMinutes - driveSpread * 0.65 - stopUncertainty * 0.4),
  );
  const conservativeMinutes = round1(
    expectedMinutes + driveSpread * 0.95 + stopUncertainty + disruptionUncertainty,
  );

  const relativeWidth = (conservativeMinutes - optimisticMinutes) / Math.max(10, expectedMinutes);
  let confidenceScore = Math.max(0.35, Math.min(0.95, 1 - relativeWidth * 0.85));
  if (disruptionExtra > 0) confidenceScore = Math.max(0.3, confidenceScore - 0.12);
  confidenceScore = Number(confidenceScore.toFixed(2));

  const confidenceLevel: PredictiveEta["confidenceLevel"] =
    confidenceScore >= 0.75 ? "high" : confidenceScore >= 0.55 ? "medium" : "low";

  const uncertaintyDrivers: string[] = [];
  if (profile.multiplier >= 1.18) {
    uncertaintyDrivers.push(`${profile.label} (simulated ${profile.multiplier.toFixed(2)}× factor)`);
  } else {
    uncertaintyDrivers.push(`Simulated time-of-day variance: ${profile.label}`);
  }
  if (input.stopCount > 0) {
    uncertaintyDrivers.push(`${input.stopCount} intermediate stop(s) dwell variance (±${(stopUncertainty).toFixed(1)} min)`);
  }
  if (Math.abs(paceRatio - 1) >= 0.08) {
    uncertaintyDrivers.push(`Observed trip progress pace (${paceRatio.toFixed(2)}× baseline)`);
  }
  if (disruptionExtra > 0) {
    uncertaintyDrivers.push(`Simulated disruption impact (+${disruptionExtra.toFixed(1)} min)`);
  }

  const baseMs = departure.getTime();
  return {
    optimisticMinutes,
    expectedMinutes,
    conservativeMinutes,
    optimisticArrivalIso: new Date(baseMs + optimisticMinutes * 60000).toISOString(),
    expectedArrivalIso: new Date(baseMs + expectedMinutes * 60000).toISOString(),
    conservativeArrivalIso: new Date(baseMs + conservativeMinutes * 60000).toISOString(),
    confidenceLevel,
    confidenceScore,
    trafficMultiplier: profile.multiplier,
    uncertaintyDrivers,
    dataProvenance: `${input.routingProvider ?? "route_provider"} base duration + reproducible simulated traffic profile v1.0 (prototype, NOT live traffic)`,
    isPrototypeModel: true,
  };
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}
