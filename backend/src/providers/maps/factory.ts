import { getConfig } from "../../config/env.js";
import { FixtureMapsAdapter } from "./fixtureAdapter.js";
import { GoogleMapsAdapter } from "./googleAdapter.js";
import { OsmMapsAdapter } from "./osmAdapter.js";
import type { MapsProviderAdapter } from "./types.js";

let customAdapter: MapsProviderAdapter | null = null;

export function getMapsAdapter(): MapsProviderAdapter {
  if (customAdapter) return customAdapter;
  const provider = getConfig().MAPS_PROVIDER;
  switch (provider) {
    case "google":
      return new GoogleMapsAdapter();
    case "fixture":
      return new FixtureMapsAdapter();
    case "osm":
    default:
      return new OsmMapsAdapter();
  }
}

export function setMapsAdapterForTests(adapter: MapsProviderAdapter | null): void {
  customAdapter = adapter;
}
