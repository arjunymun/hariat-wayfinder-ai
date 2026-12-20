import crypto from "node:crypto";
import type {
  DisruptionEvent,
  DisruptionType,
  RouteOption,
} from "@hariat/shared";
import { getMapsAdapter } from "../providers/maps/factory.js";
import { computePredictiveEta } from "./predictiveEta.js";
import { estimateFuelLiters } from "./constraintSolver.js";

/**
 * Proactive Disruption Intelligence Prototype (Capability F).
 * Evaluates simulated road closures, weather alerts, or fuel/EV outages,
 * recomputes a detour alternative via the active Maps adapter, and tags
 * provenance explicitly as `"simulated"`.
 */
export async function evaluateSimulatedDisruption(params: {
  activeRoute: RouteOption;
  type: DisruptionType;
}): Promise<DisruptionEvent> {
  const { activeRoute, type } = params;
  const maps = getMapsAdapter();

  const stops = activeRoute.stops;
  const midpointCoord =
    activeRoute.geometry.coordinates[Math.floor(activeRoute.geometry.coordinates.length / 2)] ??
    [stops[0].place.coords.lng, stops[0].place.coords.lat];
  const affectedCoords = { lat: midpointCoord[1], lng: midpointCoord[0] };

  let impactMinutesDelta = 6;
  let impactDistanceMetersDelta = 1100;
  let title = "Simulated Road Closure on Corridor";
  let description = "Lane closure simulated ahead along primary route segment. Alternative detour computed.";
  let evidence = "Simulated scenario injected via Hariat Wayfinder UI (NOT verified live municipal feed).";
  let severity: DisruptionEvent["severity"] = "high";

  if (type === "severe_weather") {
    impactMinutesDelta = 9;
    impactDistanceMetersDelta = 0;
    severity = "moderate";
    title = "Simulated Heavy Fog & Freezing Rain Advisory";
    description = "Reduced visibility advisory simulated across metro corridor; conservative speed buffer applied.";
    evidence = "Simulated weather disruption model (NOT verified Environment Canada live alert).";
  } else if (type === "fuel_outage") {
    impactMinutesDelta = 7;
    impactDistanceMetersDelta = 1400;
    severity = "high";
    title = "Simulated Fuel / EV Station Outage";
    description = "Selected energy stop reported offline in simulation; recommending nearby alternate station.";
    evidence = "Simulated station-availability feed (NOT verified live telemetry).";
  }

  // Build detour waypoint slightly north/east of midpoint to show a real alternate polyline
  const detourCoords = {
    lat: affectedCoords.lat + 0.0085,
    lng: affectedCoords.lng + 0.0095,
  };

  let recommendedAlternative: RouteOption | null = null;
  try {
    const waypoints = [
      { name: stops[0].place.name, coords: stops[0].place.coords },
      { name: "Detour Bypass Corridor", coords: detourCoords },
      ...stops.slice(1).map((s) => ({ name: s.place.name, coords: s.place.coords })),
    ];
    const computed = await maps.computeRoute(waypoints);
    const newDurationSec = computed.totalDurationSeconds + (type === "severe_weather" ? impactMinutesDelta * 60 : 0);
    impactDistanceMetersDelta = Math.max(0, computed.totalDistanceMeters - activeRoute.totalDistanceMeters);
    if (type !== "severe_weather") {
      impactMinutesDelta = Math.max(
        2,
        Math.round(((newDurationSec - activeRoute.driveDurationSeconds) / 60) * 10) / 10,
      );
    }

    const eta = computePredictiveEta({
      baseDriveSeconds: computed.totalDurationSeconds,
      dwellMinutes: activeRoute.dwellMinutes,
      stopCount: Math.max(0, stops.length - 2),
      activeDisruptionMinutes: type === "severe_weather" ? impactMinutesDelta : 2,
      routingProvider: computed.routingProvider,
    });

    recommendedAlternative = {
      ...activeRoute,
      optionId: `${activeRoute.optionId}-detour`,
      label: `Detour — ${title.replace("Simulated ", "")}`,
      whySelected: `Avoids simulated ${type.replace("_", " ")} segment (+${impactMinutesDelta} min estimated impact).`,
      totalDistanceMeters: computed.totalDistanceMeters,
      driveDurationSeconds: newDurationSec,
      estimatedFuelLiters: estimateFuelLiters(computed.totalDistanceMeters),
      legs: computed.legs,
      geometry: computed.geometry,
      predictiveEta: eta,
    };
  } catch {
    // Still return structured disruption with honest delta even if detour computation fails
    recommendedAlternative = {
      ...activeRoute,
      optionId: `${activeRoute.optionId}-buffered`,
      label: "Buffered ETA — Proceed with Caution",
      predictiveEta: computePredictiveEta({
        baseDriveSeconds: activeRoute.driveDurationSeconds,
        dwellMinutes: activeRoute.dwellMinutes,
        stopCount: Math.max(0, stops.length - 2),
        activeDisruptionMinutes: impactMinutesDelta,
        routingProvider: activeRoute.routingProvider,
      }),
    };
  }

  return {
    id: crypto.randomUUID(),
    type,
    severity,
    title,
    description,
    sourceLabel: "simulated",
    affectedCoords,
    impactMinutesDelta,
    impactDistanceMetersDelta,
    evidence,
    recommendedAlternative,
    detectedAt: new Date().toISOString(),
  };
}
