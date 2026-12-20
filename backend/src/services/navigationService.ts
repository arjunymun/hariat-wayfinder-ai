import type { Coordinates, GeoJsonLineString } from "@hariat/shared";
import { haversineMeters } from "../providers/maps/fixtureAdapter.js";

/**
 * Computes minimum perpendicular distance (meters) from a GPS point to a
 * GeoJSON LineString route polyline using local equirectangular projection.
 */
export function distanceToPolylineMeters(
  point: Coordinates,
  geometry: GeoJsonLineString,
): number {
  const coords = geometry.coordinates;
  if (coords.length === 0) return 0;
  if (coords.length === 1) {
    return haversineMeters(point, { lat: coords[0][1], lng: coords[0][0] });
  }

  const R = 6371000;
  const latScale = (Math.PI / 180) * R;
  const lngScale = latScale * Math.cos((point.lat * Math.PI) / 180);

  const px = point.lng * lngScale;
  const py = point.lat * latScale;

  let minDist = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = coords[i][0] * lngScale;
    const ay = coords[i][1] * latScale;
    const bx = coords[i + 1][0] * lngScale;
    const by = coords[i + 1][1] * latScale;

    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq)) : 0;

    const cx = ax + t * abx;
    const cy = ay + t * aby;
    const d = Math.hypot(px - cx, py - cy);
    if (d < minDist) minDist = d;
  }

  return Math.round(minDist);
}

export function checkOffRoute(
  current: Coordinates,
  geometry: GeoJsonLineString,
  thresholdMeters = 120,
): { offRoute: boolean; distanceFromRouteMeters: number; thresholdMeters: number } {
  const distanceFromRouteMeters = distanceToPolylineMeters(current, geometry);
  return {
    offRoute: distanceFromRouteMeters > thresholdMeters,
    distanceFromRouteMeters,
    thresholdMeters,
  };
}
