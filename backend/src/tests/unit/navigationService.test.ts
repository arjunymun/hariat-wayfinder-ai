import { describe, expect, it } from "vitest";
import { checkOffRoute, distanceToPolylineMeters } from "../../services/navigationService.js";
import type { GeoJsonLineString } from "@hariat/shared";

const LINE: GeoJsonLineString = {
  type: "LineString",
  coordinates: [
    [-52.7126, 47.5615],
    [-52.735, 47.5615],
    [-52.7524, 47.5615],
  ],
};

describe("navigationService (Haversine & off-route geometry)", () => {
  it("reports on-route when GPS point is close to centerline", () => {
    const check = checkOffRoute({ lat: 47.5618, lng: -52.73 }, LINE, 120);
    expect(check.offRoute).toBe(false);
    expect(check.distanceFromRouteMeters).toBeLessThan(60);
  });

  it("detects off-route when GPS deviates > 120m", () => {
    const check = checkOffRoute({ lat: 47.5645, lng: -52.73 }, LINE, 120);
    expect(check.offRoute).toBe(true);
    expect(distanceToPolylineMeters({ lat: 47.5645, lng: -52.73 }, LINE)).toBeGreaterThan(250);
  });
});
