import type { Coordinates, VerifiedPlace } from "@hariat/shared";
import { getConfig } from "../../config/env.js";
import { inspectAndSanitizeUntrustedText } from "../../security/promptGuard.js";
import { haversineMeters } from "./fixtureAdapter.js";
import type {
  MapsProviderAdapter,
  RouteComputationResult,
  SearchNearbyOptions,
} from "./types.js";

/**
 * Google Maps Platform Adapter (Routes API v2 + Places API New).
 * Ready to activate immediately via `MAPS_PROVIDER=google` and `GOOGLE_MAPS_API_KEY`.
 */
export class GoogleMapsAdapter implements MapsProviderAdapter {
  readonly providerName = "google_places";

  private requireKey(): string {
    const key = getConfig().GOOGLE_MAPS_API_KEY;
    if (!key) {
      throw new Error("MAPS_PROVIDER=google requires GOOGLE_MAPS_API_KEY to be configured.");
    }
    return key;
  }

  async geocodePlace(query: string, opts?: { near?: Coordinates; limit?: number }) {
    const key = this.requireKey();
    const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.accessibilityOptions,places.editorialSummary",
      },
      body: JSON.stringify({
        textQuery: query,
        maxResultCount: opts?.limit ?? 5,
        ...(opts?.near
          ? {
              locationBias: {
                circle: {
                  center: { latitude: opts.near.lat, longitude: opts.near.lng },
                  radius: 25000,
                },
              },
            }
          : {}),
      }),
    });

    if (!res.ok) {
      throw new Error(`Google Places searchText failed with HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      places?: Array<{
        id: string;
        displayName?: { text: string };
        formattedAddress?: string;
        location?: { latitude: number; longitude: number };
        accessibilityOptions?: { wheelchairAccessibleEntrance?: boolean; wheelchairAccessibleParking?: boolean };
        editorialSummary?: { text: string };
      }>;
    };

    const places: VerifiedPlace[] = (json.places ?? []).map((p) => {
      const coords = {
        lat: p.location?.latitude ?? 0,
        lng: p.location?.longitude ?? 0,
      };
      const name = p.displayName?.text ?? query;
      const sanitized = inspectAndSanitizeUntrustedText(
        `google_places:${name}`,
        p.editorialSummary?.text ?? "",
      );
      const accessible =
        p.accessibilityOptions?.wheelchairAccessibleParking ||
        p.accessibilityOptions?.wheelchairAccessibleEntrance;
      return {
        id: `gplaces-${p.id}`,
        name,
        address: p.formattedAddress ?? name,
        coords,
        category: "destination",
        sourceProvider: "google_places",
        externalPlaceId: p.id,
        verified: true,
        accessibilityStatus: accessible ? "verified_accessible" : "unverified",
        fuelTypes: [],
        openingHours: null,
        quietScore: null,
        sanitizedDescription: sanitized.sanitized,
        injectionFlagged: sanitized.injectionDetected || undefined,
        distanceFromOriginMeters: opts?.near ? Math.round(haversineMeters(opts.near, coords)) : undefined,
      };
    });

    return { places };
  }

  async searchNearbyPlaces(opts: SearchNearbyOptions): Promise<VerifiedPlace[]> {
    const res = await this.geocodePlace(`${opts.query ?? opts.category}`, {
      near: opts.near,
      limit: opts.limit ?? 5,
    });
    return res.places;
  }

  async computeRoute(
    waypoints: Array<{ name: string; coords: Coordinates }>,
    opts?: { avoidTolls?: boolean; avoidHighways?: boolean },
  ): Promise<RouteComputationResult> {
    const key = this.requireKey();
    const origin = waypoints[0];
    const destination = waypoints[waypoints.length - 1];
    const intermediates = waypoints.slice(1, -1);

    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "routes.duration,routes.distanceMeters,routes.polyline.geoJsonLinestring,routes.legs.distanceMeters,routes.legs.duration",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.coords.lat, longitude: origin.coords.lng } } },
        destination: {
          location: { latLng: { latitude: destination.coords.lat, longitude: destination.coords.lng } },
        },
        intermediates: intermediates.map((w) => ({
          location: { latLng: { latitude: w.coords.lat, longitude: w.coords.lng } },
        })),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
        routeModifiers: {
          avoidTolls: Boolean(opts?.avoidTolls),
          avoidHighways: Boolean(opts?.avoidHighways),
        },
        polylineEncoding: "GEO_JSON_LINESTRING",
      }),
    });

    if (!res.ok) {
      throw new Error(`Google Routes API failed with HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      routes?: Array<{
        distanceMeters: number;
        duration: string;
        polyline?: { geoJsonLinestring?: { type: "LineString"; coordinates: Array<[number, number]> } };
        legs?: Array<{ distanceMeters: number; duration: string }>;
      }>;
    };
    const route = json.routes?.[0];
    if (!route) throw new Error("Google Routes API returned no routes.");

    const parseSec = (d: string) => Math.round(parseFloat(d.replace("s", "")) || 0);

    return {
      routingProvider: "google_routes_v2",
      totalDistanceMeters: route.distanceMeters,
      totalDurationSeconds: parseSec(route.duration),
      geometry: route.polyline?.geoJsonLinestring ?? {
        type: "LineString",
        coordinates: waypoints.map((w) => [w.coords.lng, w.coords.lat]),
      },
      legs: (route.legs ?? []).map((leg, i) => ({
        fromName: waypoints[i].name,
        toName: waypoints[i + 1].name,
        distanceMeters: leg.distanceMeters,
        durationSeconds: parseSec(leg.duration),
        steps: [],
      })),
    };
  }
}
