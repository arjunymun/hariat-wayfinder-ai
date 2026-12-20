import type {
  Coordinates,
  GeoJsonLineString,
  PlaceCategory,
  RouteLeg,
  VerifiedPlace,
} from "@hariat/shared";

export interface RouteComputationResult {
  routingProvider: string;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  geometry: GeoJsonLineString;
  legs: RouteLeg[];
}

export interface SearchNearbyOptions {
  near: Coordinates;
  category: PlaceCategory;
  query?: string;
  radiusMeters?: number;
  limit?: number;
  includePoisonedDemoPoi?: boolean;
}

export interface GeocodeOptions {
  near?: Coordinates;
  limit?: number;
  simulatePrimaryFailure?: boolean;
}

export interface MapsProviderAdapter {
  readonly providerName: string;
  geocodePlace(query: string, opts?: GeocodeOptions): Promise<{
    places: VerifiedPlace[];
    recoveredFromFailure?: boolean;
    recoveryNote?: string;
  }>;
  searchNearbyPlaces(opts: SearchNearbyOptions): Promise<VerifiedPlace[]>;
  computeRoute(
    waypoints: Array<{ name: string; coords: Coordinates }>,
    opts?: { avoidTolls?: boolean; avoidHighways?: boolean },
  ): Promise<RouteComputationResult>;
}
