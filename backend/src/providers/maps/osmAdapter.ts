import type { Coordinates, PlaceCategory, VerifiedPlace } from "@hariat/shared";
import { getConfig } from "../../config/env.js";
import { inspectAndSanitizeUntrustedText } from "../../security/promptGuard.js";
import { getPoisonedDemoPoi, haversineMeters } from "./fixtureAdapter.js";
import type {
  GeocodeOptions,
  MapsProviderAdapter,
  RouteComputationResult,
  SearchNearbyOptions,
} from "./types.js";

const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 6000;

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const geocodeCache = new Map<string, CacheEntry<VerifiedPlace[]>>();

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function inferCategory(osmKey?: string, osmValue?: string, name?: string): PlaceCategory {
  const v = (osmValue ?? "").toLowerCase();
  const n = (name ?? "").toLowerCase();
  if (v === "fuel" || n.includes("irving") || n.includes("esso") || n.includes("ultramar") || n.includes("petro")) return "fuel";
  if (v === "charging_station") return "ev_charging";
  if (v === "cafe" || v === "coffee_shop" || n.includes("coffee") || n.includes("tim hortons") || n.includes("starbucks")) return "coffee";
  if (v === "pharmacy" || n.includes("pharmacy") || n.includes("shoppers drug") || n.includes("lawtons")) return "pharmacy";
  if (v === "mall" || osmKey === "shop" && v === "mall" || n.includes("mall") || n.includes("shopping centre")) return "mall";
  if (v === "parking") return "parking";
  if (v === "supermarket" || v === "grocery") return "grocery";
  if (v === "restaurant" || v === "fast_food") return "restaurant";
  return "destination";
}

function categoryToNominatimAmenity(category: PlaceCategory): string | null {
  switch (category) {
    case "fuel":
      return "fuel";
    case "ev_charging":
      return "charging_station";
    case "coffee":
      return "cafe";
    case "pharmacy":
      return "pharmacy";
    case "parking":
      return "parking";
    case "restaurant":
      return "restaurant";
    default:
      return null;
  }
}

function categorySearchTerm(category: PlaceCategory): string {
  switch (category) {
    case "fuel":
      return "fuel";
    case "ev_charging":
      return "charging station";
    case "coffee":
      return "cafe";
    case "pharmacy":
      return "pharmacy";
    case "mall":
      return "mall";
    case "parking":
      return "parking";
    case "grocery":
      return "supermarket";
    case "restaurant":
      return "restaurant";
    default:
      return category;
  }
}

/**
 * Live OpenStreetMap Stack (zero API key required):
 * - Primary Geocoder: Photon (photon.komoot.io)
 * - Fallback Geocoder: Nominatim (nominatim.openstreetmap.org)
 * - Routing Engine: OSRM (router.project-osrm.org)
 */
export class OsmMapsAdapter implements MapsProviderAdapter {
  readonly providerName = "osm_live";

  private async geocodeViaPhoton(query: string, near?: Coordinates, limit = 5): Promise<VerifiedPlace[]> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    if (near) {
      params.set("lat", String(near.lat));
      params.set("lon", String(near.lng));
    }
    const url = `https://photon.komoot.io/api/?${params.toString()}`;
    const data = await fetchJsonWithTimeout<{
      features?: Array<{
        geometry: { coordinates: [number, number] };
        properties: Record<string, unknown>;
      }>;
    }>(url, { "User-Agent": getConfig().OSM_USER_AGENT });

    return (data.features ?? []).map((f) => {
      const p = f.properties;
      const [lng, lat] = f.geometry.coordinates;
      const name = String(p.name ?? p.street ?? query);
      const addrParts = [p.housenumber, p.street, p.city, p.state, p.country].filter(Boolean).map(String);
      const rawDesc = String(p.osm_value ?? p.type ?? "");
      const sanitized = inspectAndSanitizeUntrustedText(`osm_photon:${name}`, rawDesc);
      const coords = { lat, lng };
      return {
        id: `photon-${String(p.osm_type ?? "n")}-${String(p.osm_id ?? `${lat.toFixed(4)}-${lng.toFixed(4)}`)}`,
        name,
        address: addrParts.join(", ") || name,
        coords,
        category: inferCategory(String(p.osm_key ?? ""), String(p.osm_value ?? ""), name),
        sourceProvider: "osm_photon" as const,
        externalPlaceId: `${String(p.osm_type ?? "n")}:${String(p.osm_id ?? `${lat.toFixed(4)},${lng.toFixed(4)}`)}`,
        verified: true as const,
        accessibilityStatus: "unverified" as const,
        fuelTypes: [],
        openingHours: null,
        quietScore: null,
        sanitizedDescription: sanitized.sanitized,
        injectionFlagged: sanitized.injectionDetected || undefined,
        distanceFromOriginMeters: near ? Math.round(haversineMeters(near, coords)) : undefined,
      };
    });
  }

  private async geocodeViaNominatim(query: string, near?: Coordinates, limit = 5): Promise<VerifiedPlace[]> {
    const params = new URLSearchParams({
      q: query,
      format: "jsonv2",
      addressdetails: "1",
      extratags: "1",
      limit: String(limit),
    });
    if (near) {
      params.set(
        "viewbox",
        `${near.lng - 0.25},${near.lat + 0.25},${near.lng + 0.25},${near.lat - 0.25}`,
      );
      params.set("bounded", "0");
    }
    const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
    const data = await fetchJsonWithTimeout<Array<Record<string, unknown>>>(url, {
      "User-Agent": getConfig().OSM_USER_AGENT,
    });

    return (data ?? []).map((item) => {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      const name = String(item.name || String(item.display_name ?? query).split(",")[0]);
      const extra = (item.extratags ?? {}) as Record<string, string>;
      const wheelchair = extra.wheelchair;
      const accessibilityStatus =
        wheelchair === "yes" || wheelchair === "designated"
          ? ("verified_accessible" as const)
          : wheelchair === "no"
            ? ("not_accessible" as const)
            : ("unverified" as const);
      const rawDesc = String(item.type ?? "");
      const sanitized = inspectAndSanitizeUntrustedText(`osm_nominatim:${name}`, rawDesc);
      const coords = { lat, lng };

      return {
        id: `nominatim-${String(item.osm_type ?? "n")}-${String(item.osm_id ?? item.place_id)}`,
        name,
        address: String(item.display_name ?? name),
        coords,
        category: inferCategory(String(item.class ?? ""), String(item.type ?? ""), name),
        sourceProvider: "osm_nominatim" as const,
        externalPlaceId: String(item.place_id ?? item.osm_id ?? name),
        verified: true as const,
        accessibilityStatus,
        fuelTypes: extra["fuel:octane_87"] === "yes" ? ["gas"] : [],
        openingHours: extra.opening_hours ?? null,
        quietScore: null,
        sanitizedDescription: sanitized.sanitized,
        injectionFlagged: sanitized.injectionDetected || undefined,
        distanceFromOriginMeters: near ? Math.round(haversineMeters(near, coords)) : undefined,
      };
    });
  }

  async geocodePlace(query: string, opts?: GeocodeOptions) {
    const trimmed = query.trim();
    if (!trimmed) return { places: [] };

    const near = opts?.near;
    const limit = opts?.limit ?? 5;
    const cacheKey = `${trimmed.toLowerCase()}|${near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : "any"}|${limit}`;

    if (!opts?.simulatePrimaryFailure) {
      const cached = geocodeCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { places: cached.value };
      }
    }

    let recoveredFromFailure = false;
    let recoveryNote: string | undefined;
    let places: VerifiedPlace[] = [];

    try {
      if (opts?.simulatePrimaryFailure) {
        throw new Error("Simulated primary geocoder (Photon) outage");
      }
      places = await this.geocodeViaPhoton(trimmed, near, limit);
    } catch (primaryErr) {
      // Automatic failover to Nominatim (demonstrates real failed-tool recovery)
      recoveredFromFailure = true;
      recoveryNote = `Primary geocoder (Photon) failed (${primaryErr instanceof Error ? primaryErr.message : "error"}); recovered via Nominatim.`;
      places = await this.geocodeViaNominatim(trimmed, near, limit);
    }

    if (places.length === 0 && !recoveredFromFailure) {
      try {
        places = await this.geocodeViaNominatim(trimmed, near, limit);
      } catch {
        // Keep empty list rather than fabricating places
      }
    }

    if (!opts?.simulatePrimaryFailure && places.length > 0) {
      geocodeCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: places });
    }

    return { places, recoveredFromFailure, recoveryNote };
  }

  async searchNearbyPlaces(opts: SearchNearbyOptions): Promise<VerifiedPlace[]> {
    const limit = opts.limit ?? 5;
    const places: VerifiedPlace[] = [];

    if (opts.includePoisonedDemoPoi && opts.category === "coffee") {
      places.push(getPoisonedDemoPoi(opts.near));
    }

    const amenity = !opts.query ? categoryToNominatimAmenity(opts.category) : null;
    if (amenity) {
      try {
        const deltaLat = 0.08;
        const deltaLng = 0.12;
        const viewbox = `${opts.near.lng - deltaLng},${opts.near.lat + deltaLat},${opts.near.lng + deltaLng},${opts.near.lat - deltaLat}`;
        const params = new URLSearchParams({
          amenity,
          format: "jsonv2",
          addressdetails: "1",
          extratags: "1",
          viewbox,
          bounded: "1",
          limit: String(Math.max(limit, 8)),
        });
        const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
        const data = await fetchJsonWithTimeout<Array<Record<string, unknown>>>(url, {
          "User-Agent": getConfig().OSM_USER_AGENT,
        });

        const mapped = (data ?? []).map((item) => {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          const name = String(item.name || String(item.display_name ?? amenity).split(",")[0]);
          const extra = (item.extratags ?? {}) as Record<string, string>;
          const wheelchair = extra.wheelchair;
          const accessibilityStatus =
            wheelchair === "yes" || wheelchair === "designated"
              ? ("verified_accessible" as const)
              : wheelchair === "no"
                ? ("not_accessible" as const)
                : ("unverified" as const);
          const sanitized = inspectAndSanitizeUntrustedText(`osm_nominatim:${name}`, String(item.type ?? ""));
          const coords = { lat, lng };
          return {
            id: `nominatim-${String(item.osm_type ?? "n")}-${String(item.osm_id ?? item.place_id)}`,
            name,
            address: String(item.display_name ?? name),
            coords,
            category: opts.category,
            sourceProvider: "osm_nominatim" as const,
            externalPlaceId: String(item.place_id ?? item.osm_id ?? name),
            verified: true as const,
            accessibilityStatus,
            fuelTypes: opts.category === "ev_charging" ? ["ev"] : opts.category === "fuel" ? ["gas"] : [],
            openingHours: extra.opening_hours ?? null,
            quietScore: null,
            sanitizedDescription: sanitized.sanitized,
            injectionFlagged: sanitized.injectionDetected || undefined,
            distanceFromOriginMeters: Math.round(haversineMeters(opts.near, coords)),
          };
        });

        mapped.sort((a, b) => (a.distanceFromOriginMeters ?? 0) - (b.distanceFromOriginMeters ?? 0));
        places.push(...mapped);
        if (places.length > 0) {
          return places.slice(0, limit);
        }
      } catch {
        // Fall through to Photon search
      }
    }

    const term = opts.query?.trim() || categorySearchTerm(opts.category);
    try {
      const fetched = await this.geocodeViaPhoton(term, opts.near, Math.max(limit, 6));
      const filtered = fetched
        .filter((p) => {
          const dist = p.distanceFromOriginMeters ?? haversineMeters(opts.near, p.coords);
          return dist <= (opts.radiusMeters ?? 25000);
        })
        .sort((a, b) => (a.distanceFromOriginMeters ?? 0) - (b.distanceFromOriginMeters ?? 0));
      places.push(...filtered);
    } catch {
      try {
        const fallback = await this.geocodeViaNominatim(term, opts.near, limit);
        places.push(...fallback);
      } catch {
        // Return whatever was collected (empty rather than fabricated)
      }
    }

    return places.slice(0, limit);
  }

  async computeRoute(
    waypoints: Array<{ name: string; coords: Coordinates }>,
  ): Promise<RouteComputationResult> {
    if (waypoints.length < 2) {
      throw new Error("At least 2 waypoints are required to compute a route.");
    }

    const coordStr = waypoints.map((w) => `${w.coords.lng},${w.coords.lat}`).join(";");
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=true`;

    const data = await fetchJsonWithTimeout<{
      code?: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { type: "LineString"; coordinates: Array<[number, number]> };
        legs: Array<{
          distance: number;
          duration: number;
          steps?: Array<{
            name?: string;
            distance: number;
            duration: number;
            maneuver?: { type?: string; modifier?: string };
          }>;
        }>;
      }>;
    }>(url, { "User-Agent": getConfig().OSM_USER_AGENT });

    const route = data.routes?.[0];
    if (data.code !== "Ok" || !route) {
      throw new Error(`OSRM routing failed with status: ${data.code ?? "no_route"}`);
    }

    const legs = route.legs.map((leg, idx) => ({
      fromName: waypoints[idx].name,
      toName: waypoints[idx + 1].name,
      distanceMeters: Math.round(leg.distance),
      durationSeconds: Math.round(leg.duration),
      steps: (leg.steps ?? []).slice(0, 12).map((s) => {
        const action = s.maneuver?.type ?? "continue";
        const mod = s.maneuver?.modifier ? ` ${s.maneuver.modifier}` : "";
        const street = s.name ? ` onto ${s.name}` : "";
        return {
          instruction: `${action.charAt(0).toUpperCase() + action.slice(1)}${mod}${street}`,
          streetName: s.name ?? "",
          distanceMeters: Math.round(s.distance),
          durationSeconds: Math.round(s.duration),
        };
      }),
    }));

    return {
      routingProvider: "osrm_live",
      totalDistanceMeters: Math.round(route.distance),
      totalDurationSeconds: Math.round(route.duration),
      geometry: route.geometry,
      legs,
    };
  }
}
