import type {
  ConflictAlternative,
  ConstraintCheckItem,
  ConstraintEvaluation,
  HardSoftConstraint,
  OptimizationObjective,
  PlaceCategory,
  RouteStop,
  VerifiedPlace,
} from "@hariat/shared";

const DEFAULT_DWELL_MINUTES: Record<string, number> = {
  fuel: 6,
  ev_charging: 15,
  coffee: 10,
  pharmacy: 8,
  grocery: 15,
  parking: 3,
  restaurant: 25,
  mall: 0,
  destination: 0,
  other: 5,
};

export function estimateStopDwellMinutes(
  category: PlaceCategory,
  overrides?: Record<string, number>,
  explicit?: number,
): number {
  if (explicit && explicit > 0) return explicit;
  if (overrides && overrides[category] && overrides[category] > 0) return overrides[category];
  return DEFAULT_DWELL_MINUTES[category] ?? 5;
}

export interface SolveInput {
  stops: RouteStop[];
  driveDurationSeconds: number;
  totalDistanceMeters: number;
  constraints: HardSoftConstraint;
  objective: OptimizationObjective;
  directBaselineDriveSeconds?: number;
  tollFilterSupported?: boolean;
  nowIso?: string;
}

/**
 * 100% Deterministic Hard/Soft Constraint Solver (Capability B).
 * Zero LLM arithmetic: all durations, deadlines, order checks, shortfalls,
 * fuel estimates, and multi-objective trade-off scores are computed here.
 */
export function evaluateRouteConstraints(input: SolveInput): ConstraintEvaluation {
  const driveMinutes = Math.round((input.driveDurationSeconds / 60) * 10) / 10;
  const waypointStops = input.stops.filter((s) => s.role === "waypoint");
  const dwellMinutes = waypointStops.reduce((sum, s) => sum + s.dwellMinutes, 0);
  const totalMinutes = Math.round((driveMinutes + dwellMinutes) * 10) / 10;

  const budgetMinutes = input.constraints.deadlineMinutesFromNow ?? null;
  const checks: ConstraintCheckItem[] = [];

  // 1. Arrival Deadline (Hard)
  if (budgetMinutes !== null) {
    const satisfied = totalMinutes <= budgetMinutes;
    checks.push({
      id: "arrival_deadline",
      label: "Arrival deadline",
      strength: "must",
      satisfied,
      actualValue: `${totalMinutes.toFixed(1)} min total`,
      targetValue: `≤ ${budgetMinutes} min`,
      detail: satisfied
        ? `Arrives ${(budgetMinutes - totalMinutes).toFixed(1)} min ahead of deadline.`
        : `Exceeds deadline by ${(totalMinutes - budgetMinutes).toFixed(1)} min (${driveMinutes.toFixed(1)} min drive + ${dwellMinutes} min stops).`,
    });
  }

  // 2. Stop Ordering Rules
  for (const rule of input.constraints.stopOrderRules) {
    const beforeIdx = waypointStops.findIndex((s) => s.place.category === rule.before);
    const afterIdx = waypointStops.findIndex((s) => s.place.category === rule.after);
    const bothPresent = beforeIdx !== -1 && afterIdx !== -1;
    const satisfied = !bothPresent || beforeIdx < afterIdx;
    checks.push({
      id: `order_${rule.before}_${rule.after}`,
      label: `Stop order (${rule.before} before ${rule.after})`,
      strength: rule.strength === "prefer" ? "prefer" : "must",
      satisfied,
      actualValue: bothPresent ? `#${beforeIdx + 1} → #${afterIdx + 1}` : "N/A",
      targetValue: `${rule.before} before ${rule.after}`,
      detail: satisfied
        ? "Requested stop sequence preserved."
        : `${rule.after} appears before ${rule.before}.`,
    });
  }

  // 3. Accessibility Check
  if (input.constraints.accessibilityRequired !== "none") {
    const strength = input.constraints.accessibilityRequired === "must" ? "must" : "prefer";
    const nonAccessible = waypointStops.filter((s) => s.place.accessibilityStatus === "not_accessible");
    const unverified = waypointStops.filter((s) => s.place.accessibilityStatus === "unverified");
    const satisfied = nonAccessible.length === 0 && (strength === "prefer" || unverified.length === 0);
    checks.push({
      id: "accessibility",
      label: "Accessible parking / entrance",
      strength,
      satisfied,
      actualValue:
        nonAccessible.length > 0
          ? `${nonAccessible.length} not accessible`
          : unverified.length > 0
            ? `${unverified.length} unverified`
            : "All verified accessible",
      targetValue: strength === "must" ? "All verified accessible" : "Prefer accessible",
      detail:
        nonAccessible.length > 0
          ? `Non-accessible stop(s): ${nonAccessible.map((s) => s.place.name).join(", ")}.`
          : unverified.length > 0
            ? `Provider lacks confirmed wheelchair tag for: ${unverified.map((s) => s.place.name).join(", ")}. Verify locally before arrival.`
            : "Every intermediate stop has verified accessibility metadata.",
    });
  }

  // 4. Max Detour Check
  if (input.constraints.maxDetourMinutes !== null && input.directBaselineDriveSeconds !== undefined) {
    const directMin = input.directBaselineDriveSeconds / 60;
    const detourMin = Math.max(0, Math.round((driveMinutes - directMin) * 10) / 10);
    const satisfied = detourMin <= input.constraints.maxDetourMinutes;
    checks.push({
      id: "max_detour",
      label: "Maximum detour",
      strength: "must",
      satisfied,
      actualValue: `+${detourMin.toFixed(1)} min detour`,
      targetValue: `≤ ${input.constraints.maxDetourMinutes} min`,
      detail: satisfied
        ? "Detour stays within limit."
        : `Exceeds max detour by ${(detourMin - input.constraints.maxDetourMinutes).toFixed(1)} min.`,
    });
  }

  // 5. Fuel / EV Compatibility Check
  if (input.constraints.fuelType !== "any") {
    const fuelStops = waypointStops.filter((s) => s.place.category === "fuel" || s.place.category === "ev_charging");
    if (fuelStops.length > 0) {
      const compatible = fuelStops.some((s) =>
        s.place.fuelTypes.length === 0
          ? input.constraints.fuelType === "gas"
          : s.place.fuelTypes.includes(input.constraints.fuelType),
      );
      checks.push({
        id: "fuel_type",
        label: `Fuel / charging type (${input.constraints.fuelType})`,
        strength: "must",
        satisfied: compatible,
        actualValue: fuelStops.map((s) => `${s.place.name} [${s.place.fuelTypes.join("/") || "unverified"}]`).join(", "),
        targetValue: input.constraints.fuelType,
        detail: compatible
          ? `Compatible ${input.constraints.fuelType} stop selected.`
          : `No selected stop confirms ${input.constraints.fuelType} availability.`,
      });
    }
  }

  // 6. Avoid Tolls Check (honest provider capability disclosure)
  if (input.constraints.avoidTolls !== "none") {
    const strength = input.constraints.avoidTolls === "must" ? "must" : "prefer";
    const supportsTolls = Boolean(input.tollFilterSupported);
    checks.push({
      id: "avoid_tolls",
      label: "Avoid toll roads",
      strength,
      satisfied: supportsTolls ? true : strength === "prefer",
      actualValue: supportsTolls ? "Toll filter enabled" : "Unverified (OSM/OSRM)",
      targetValue: strength === "must" ? "No tolls" : "Prefer no tolls",
      detail: supportsTolls
        ? "Routing provider applied toll-avoidance modifier."
        : "Public OSM/OSRM does not expose toll tags or exclusions; confirm locally or enable MAPS_PROVIDER=google for verified toll avoidance.",
    });
  }

  const hardChecks = checks.filter((c) => c.strength === "must");
  const softChecks = checks.filter((c) => c.strength === "prefer");
  const hardPassed = hardChecks.filter((c) => c.satisfied).length;
  const softPassed = softChecks.filter((c) => c.satisfied).length;

  const shortfallMinutes =
    budgetMinutes !== null && totalMinutes > budgetMinutes
      ? Math.round((totalMinutes - budgetMinutes) * 10) / 10
      : 0;

  const feasible = hardChecks.every((c) => c.satisfied);

  // Build deterministic conflict alternatives when infeasible
  const alternatives: ConflictAlternative[] = [];
  if (!feasible && budgetMinutes !== null && totalMinutes > budgetMinutes) {
    // Alt 1: Drop longest-dwell stop
    const sortedByDwell = [...waypointStops].sort((a, b) => b.dwellMinutes - a.dwellMinutes);
    if (sortedByDwell.length > 0) {
      const dropped = sortedByDwell[0];
      const estDriveSaved = 3.5;
      const newTotal = Math.max(1, Math.round((totalMinutes - dropped.dwellMinutes - estDriveSaved) * 10) / 10);
      alternatives.push({
        id: "alt_drop_longest_stop",
        title: `Skip ${dropped.place.category} stop (${dropped.place.name})`,
        description: `Removes ${dropped.dwellMinutes} min dwell + ~${estDriveSaved} min detour to recover time.`,
        estimatedTotalMinutes: newTotal,
        feasible: newTotal <= budgetMinutes,
        dropCategories: [dropped.place.category],
      });
    }

    // Alt 2: Trim dwell times by 50%
    const trimmedDwell = waypointStops.reduce((sum, s) => sum + Math.max(2, Math.round(s.dwellMinutes * 0.45)), 0);
    const trimmedTotal = Math.round((driveMinutes + trimmedDwell) * 10) / 10;
    alternatives.push({
      id: "alt_express_stops",
      title: "Quick express stops (trim dwell times)",
      description: `Reduces total stop dwell from ${dwellMinutes} min to ${trimmedDwell} min (drive-thru / curbside).`,
      estimatedTotalMinutes: trimmedTotal,
      feasible: trimmedTotal <= budgetMinutes,
      dropCategories: [],
      suggestedDwellMinutes: Math.max(2, Math.round(trimmedDwell / Math.max(1, waypointStops.length))),
    });

    // Alt 3: Relax deadline by exact shortfall + 3 min buffer
    const suggestedDeadline = Math.ceil(totalMinutes + 3);
    alternatives.push({
      id: "alt_extend_deadline",
      title: `Extend arrival deadline to ${suggestedDeadline} min from now`,
      description: `Keeps all ${waypointStops.length} requested stops with a 3-min buffer.`,
      estimatedTotalMinutes: totalMinutes,
      feasible: true,
      dropCategories: [],
      suggestedDeadlineMinutes: suggestedDeadline,
    });
  }

  const summary = feasible
    ? `Feasible: ${totalMinutes.toFixed(1)} min total (${driveMinutes.toFixed(1)} min driving + ${dwellMinutes} min stops); satisfies ${hardPassed}/${hardChecks.length} hard and ${softPassed}/${softChecks.length} soft constraints.`
    : `Constraint conflict: ${totalMinutes.toFixed(1)} min required (${driveMinutes.toFixed(1)} min driving + ${dwellMinutes} min stops) — ${shortfallMinutes > 0 ? `${shortfallMinutes.toFixed(1)} min short of the ${budgetMinutes}-min deadline.` : `${hardChecks.length - hardPassed} hard constraint(s) unsatisfied.`}`;

  return {
    feasible,
    hardConstraintsPassed: hardPassed,
    hardConstraintsTotal: hardChecks.length,
    softConstraintsPassed: softPassed,
    softConstraintsTotal: softChecks.length,
    driveMinutes,
    dwellMinutes,
    totalMinutes,
    budgetMinutes,
    shortfallMinutes,
    checks,
    alternatives,
    summary,
  };
}

export function estimateFuelLiters(distanceMeters: number): number {
  // Deterministic 8.2 L / 100 km passenger vehicle baseline estimate
  return Math.round(((distanceMeters / 1000) * 0.082) * 100) / 100;
}

export function scoreRouteOption(params: {
  objective: OptimizationObjective;
  evaluation: ConstraintEvaluation;
  distanceMeters: number;
  waypoints: VerifiedPlace[];
}): { score: number; whySelected: string } {
  const { evaluation, distanceMeters, objective, waypoints } = params;
  const distKm = distanceMeters / 1000;
  const accessibleCount = waypoints.filter((w) => w.accessibilityStatus === "verified_accessible").length;
  const quietAvg =
    waypoints.reduce((sum, w) => sum + (w.quietScore ?? 0.5), 0) / Math.max(1, waypoints.length);

  // Higher score is better (0..100 normalized heuristic)
  let score = 100;
  if (!evaluation.feasible) score -= 35;

  switch (objective) {
    case "fastest":
      score -= evaluation.totalMinutes * 0.9;
      break;
    case "lowest_energy":
      score -= distKm * 2.2 + evaluation.dwellMinutes * 0.25;
      break;
    case "accessible":
      score -= evaluation.totalMinutes * 0.45;
      score += accessibleCount * 7;
      break;
    case "fewest_stops":
      score -= waypoints.length * 10 + evaluation.totalMinutes * 0.5;
      break;
    case "scenic":
      score -= evaluation.totalMinutes * 0.35;
      score += quietAvg * 15;
      break;
  }

  score += evaluation.softConstraintsPassed * 3;
  const clamped = Math.max(1, Math.min(99, Math.round(score)));

  const whySelected =
    objective === "accessible"
      ? `Prioritized verified wheelchair-accessible stops (${accessibleCount}/${waypoints.length || 1} verified) while balancing total duration (${evaluation.totalMinutes.toFixed(1)} min).`
      : objective === "lowest_energy"
        ? `Minimized distance (${distKm.toFixed(1)} km) and estimated fuel usage (~${estimateFuelLiters(distanceMeters)} L).`
        : objective === "scenic"
          ? `Weighted quieter, lower-stress venues alongside a ${evaluation.totalMinutes.toFixed(1)}-min total journey.`
          : `Lowest total travel + stop time (${evaluation.totalMinutes.toFixed(1)} min across ${distKm.toFixed(1)} km).`;

  return { score: clamped, whySelected };
}

/**
 * Deterministic ordering of waypoints obeying explicit `stopOrderRules`.
 * Uses topological ordering with fallback to requested order.
 */
export function orderWaypointsDeterministically<T extends { category: PlaceCategory }>(
  items: T[],
  rules: HardSoftConstraint["stopOrderRules"],
): T[] {
  if (items.length <= 1 || rules.length === 0) return items;

  const result = [...items];
  for (let pass = 0; pass < rules.length * 2; pass++) {
    let changed = false;
    for (const rule of rules) {
      const beforeIdx = result.findIndex((i) => i.category === rule.before);
      const afterIdx = result.findIndex((i) => i.category === rule.after);
      if (beforeIdx !== -1 && afterIdx !== -1 && beforeIdx > afterIdx) {
        const [moved] = result.splice(beforeIdx, 1);
        result.splice(afterIdx, 0, moved);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return result;
}
