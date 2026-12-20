import { describe, expect, it } from "vitest";
import {
  evaluateRouteConstraints,
  orderWaypointsDeterministically,
  scoreRouteOption,
} from "../../services/constraintSolver.js";
import type { RouteStop, VerifiedPlace } from "@hariat/shared";

function makePlace(
  id: string,
  category: VerifiedPlace["category"],
  accessibilityStatus: VerifiedPlace["accessibilityStatus"] = "verified_accessible",
): VerifiedPlace {
  return {
    id,
    name: id,
    address: "1 Kenmount Rd",
    coords: { lat: 47.56, lng: -52.75 },
    category,
    sourceProvider: "fixture_test",
    externalPlaceId: id,
    verified: true,
    accessibilityStatus,
    fuelTypes: category === "fuel" ? ["gas"] : category === "ev_charging" ? ["ev"] : [],
    openingHours: "24/7",
    quietScore: 0.7,
    sanitizedDescription: "",
  };
}

describe("constraintSolver (deterministic math)", () => {
  it("detects infeasible 20-min deadline and returns exact shortfall + alternatives", () => {
    const stops: RouteStop[] = [
      { order: 0, role: "origin", place: makePlace("start", "destination"), dwellMinutes: 0 },
      { order: 1, role: "waypoint", place: makePlace("gas", "fuel"), dwellMinutes: 6 },
      { order: 2, role: "waypoint", place: makePlace("pharm", "pharmacy"), dwellMinutes: 8 },
      { order: 3, role: "waypoint", place: makePlace("cafe", "coffee"), dwellMinutes: 10 },
      { order: 4, role: "destination", place: makePlace("mall", "mall"), dwellMinutes: 0 },
    ];

    const res = evaluateRouteConstraints({
      stops,
      driveDurationSeconds: 15 * 60, // 15 min drive + 24 min dwell = 39 min
      totalDistanceMeters: 10000,
      constraints: {
        arrivalDeadlineIso: null,
        deadlineMinutesFromNow: 20,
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

    expect(res.feasible).toBe(false);
    expect(res.totalMinutes).toBe(39);
    expect(res.shortfallMinutes).toBe(19);
    expect(res.alternatives.length).toBeGreaterThanOrEqual(2);
    expect(res.alternatives.some((a) => a.suggestedDeadlineMinutes === 42)).toBe(true);
  });

  it("enforces explicit stop ordering rules deterministically", () => {
    const ordered = orderWaypointsDeterministically(
      [
        { category: "coffee" as const, id: "c" },
        { category: "pharmacy" as const, id: "p" },
        { category: "fuel" as const, id: "f" },
      ],
      [
        { before: "fuel", after: "pharmacy", strength: "must" },
        { before: "pharmacy", after: "coffee", strength: "must" },
      ],
    );

    expect(ordered.map((i) => i.category)).toEqual(["fuel", "pharmacy", "coffee"]);
  });

  it("scores accessible routes higher when objective is accessible", () => {
    const evalOk = evaluateRouteConstraints({
      stops: [
        { order: 0, role: "origin", place: makePlace("s", "destination"), dwellMinutes: 0 },
        { order: 1, role: "waypoint", place: makePlace("c1", "coffee", "verified_accessible"), dwellMinutes: 8 },
        { order: 2, role: "destination", place: makePlace("m", "mall"), dwellMinutes: 0 },
      ],
      driveDurationSeconds: 600,
      totalDistanceMeters: 5000,
      constraints: {
        arrivalDeadlineIso: null,
        deadlineMinutesFromNow: null,
        stopOrderRules: [],
        maxDetourMinutes: null,
        accessibilityRequired: "must",
        fuelType: "any",
        avoidTolls: "none",
        avoidHighways: false,
        budgetNote: null,
        visitDurationsByCategory: {},
      },
      objective: "accessible",
    });

    const acc = scoreRouteOption({
      objective: "accessible",
      evaluation: evalOk,
      distanceMeters: 5000,
      waypoints: [makePlace("c1", "coffee", "verified_accessible")],
    });
    const nonAcc = scoreRouteOption({
      objective: "accessible",
      evaluation: evalOk,
      distanceMeters: 5000,
      waypoints: [makePlace("c2", "coffee", "not_accessible")],
    });
    expect(acc.score).toBeGreaterThan(nonAcc.score);
  });
});
