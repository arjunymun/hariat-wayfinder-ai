import { useCallback, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type {
  Coordinates,
  DisruptionEvent,
  RouteOption,
  VerifiedPlace,
} from "@hariat/shared";

interface MapCanvasProps {
  origin: Coordinates;
  activeOption: RouteOption | null;
  alternativeOptions: RouteOption[];
  clarificationCandidates: VerifiedPlace[];
  livePosition: Coordinates | null;
  offRouteDistanceMeters: number | null;
  disruption: DisruptionEvent | null;
}

type MapTheme = "dark" | "voyager";

const CARTO_API_KEY = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_CARTO_API_KEY ?? ""
).trim();

function makeRasterFallbackStyle(theme: MapTheme): maplibregl.StyleSpecification {
  const tileSet = theme === "voyager" ? "rastertiles/voyager" : "dark_all";
  return {
    version: 8,
    sources: {
      "carto-raster": {
        type: "raster",
        tiles: [
          `https://a.basemaps.cartocdn.com/${tileSet}/{z}/{x}/{y}@2x.png`,
          `https://b.basemaps.cartocdn.com/${tileSet}/{z}/{x}/{y}@2x.png`,
          `https://c.basemaps.cartocdn.com/${tileSet}/{z}/{x}/{y}@2x.png`,
        ],
        tileSize: 256,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
      },
    },
    layers: [
      {
        id: "carto-raster-layer",
        type: "raster",
        source: "carto-raster",
        minzoom: 0,
        maxzoom: 19,
      },
    ],
  };
}

function getMapStyle(theme: MapTheme): string | maplibregl.StyleSpecification {
  if (CARTO_API_KEY) {
    const styleName = theme === "voyager" ? "voyager-gl-style" : "dark-matter-gl-style";
    return `https://basemaps.cartocdn.com/gl/${styleName}/style.json?key=${encodeURIComponent(CARTO_API_KEY)}`;
  }
  return makeRasterFallbackStyle(theme);
}

function ensureRouteLayers(map: maplibregl.Map, theme: MapTheme): void {
  const activeColor = theme === "voyager" ? "#0284C7" : "#38BDF8";
  const glowColor = theme === "voyager" ? "#0284C7" : "#38BDF8";

  if (!map.getSource("alt-routes")) {
    map.addSource("alt-routes", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
  }
  if (!map.getLayer("alt-routes-line")) {
    map.addLayer({
      id: "alt-routes-line",
      type: "line",
      source: "alt-routes",
      paint: {
        "line-color": theme === "voyager" ? "#475569" : "#64748B",
        "line-width": 4,
        "line-opacity": 0.55,
        "line-dasharray": [2, 2],
      },
    });
  }

  if (!map.getSource("detour-route")) {
    map.addSource("detour-route", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
  }
  if (!map.getLayer("detour-route-line")) {
    map.addLayer({
      id: "detour-route-line",
      type: "line",
      source: "detour-route",
      paint: {
        "line-color": "#F59E0B",
        "line-width": 5,
        "line-opacity": 0.92,
        "line-dasharray": [3, 1.5],
      },
    });
  }

  if (!map.getSource("active-route")) {
    map.addSource("active-route", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
  }
  if (!map.getLayer("active-route-glow")) {
    map.addLayer({
      id: "active-route-glow",
      type: "line",
      source: "active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": glowColor,
        "line-width": 10,
        "line-opacity": theme === "voyager" ? 0.25 : 0.22,
      },
    });
  }
  if (!map.getLayer("active-route-line")) {
    map.addLayer({
      id: "active-route-line",
      type: "line",
      source: "active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": activeColor,
        "line-width": 4.5,
        "line-opacity": 0.96,
      },
    });
  }
}

export function MapCanvas({
  origin,
  activeOption,
  alternativeOptions,
  clarificationCandidates,
  livePosition,
  offRouteDistanceMeters,
  disruption,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const liveMarkerRef = useRef<maplibregl.Marker | null>(null);
  const mapReadyRef = useRef(false);
  const [mapTheme, setMapTheme] = useState<MapTheme>("voyager");
  const [webglError, setWebglError] = useState<string | null>(null);

  const syncOverlays = useCallback(
    (map: maplibregl.Map, theme: MapTheme) => {
      if (!mapReadyRef.current) return;
      ensureRouteLayers(map, theme);

      for (const m of markersRef.current) m.remove();
      markersRef.current = [];

      const activeSource = map.getSource("active-route") as maplibregl.GeoJSONSource | undefined;
      const altSource = map.getSource("alt-routes") as maplibregl.GeoJSONSource | undefined;
      const detourSource = map.getSource("detour-route") as maplibregl.GeoJSONSource | undefined;

      altSource?.setData({
        type: "FeatureCollection",
        features: alternativeOptions
          .filter((o) => o.optionId !== activeOption?.optionId)
          .map((o) => ({
            type: "Feature" as const,
            properties: {},
            geometry: o.geometry,
          })),
      });

      detourSource?.setData({
        type: "FeatureCollection",
        features: disruption?.recommendedAlternative
          ? [
              {
                type: "Feature",
                properties: {},
                geometry: disruption.recommendedAlternative.geometry,
              },
            ]
          : [],
      });

      const bounds = new maplibregl.LngLatBounds();
      let hasBounds = false;

      if (activeOption) {
        activeSource?.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: activeOption.geometry,
            },
          ],
        });

        for (const [lng, lat] of activeOption.geometry.coordinates) {
          bounds.extend([lng, lat]);
          hasBounds = true;
        }

        for (const stop of activeOption.stops) {
          const el = document.createElement("div");
          const isOrigin = stop.role === "origin";
          const isDest = stop.role === "destination";
          el.className =
            "flex items-center justify-center rounded-full font-mono text-xs font-semibold shadow-lg border-2";
          el.style.width = isDest || isOrigin ? "30px" : "26px";
          el.style.height = isDest || isOrigin ? "30px" : "26px";
          el.style.background = isOrigin ? "#0F172A" : isDest ? "#10B981" : "#38BDF8";
          el.style.borderColor = "#F8FAFC";
          el.style.color = isOrigin ? "#38BDF8" : "#0F172A";
          el.textContent = isOrigin ? "S" : isDest ? "D" : String(stop.order);

          // Build popup using safe DOM nodes (prevents DOM XSS from external geocoder text)
          const popupEl = document.createElement("div");
          popupEl.style.cssText =
            "color:#0f172a;font-family:sans-serif;font-size:12px;max-width:210px";
          const titleEl = document.createElement("strong");
          titleEl.textContent = stop.place.name;
          const addrEl = document.createElement("div");
          addrEl.style.color = "#475569";
          addrEl.textContent = stop.place.address;
          const srcEl = document.createElement("div");
          srcEl.style.cssText = "color:#0284c7;font-size:11px";
          srcEl.textContent = `Source: ${stop.place.sourceProvider}`;
          popupEl.append(titleEl, addrEl, srcEl);
          if (stop.dwellMinutes > 0) {
            const dwellEl = document.createElement("div");
            dwellEl.style.fontSize = "11px";
            dwellEl.textContent = `Planned stop: ${stop.dwellMinutes} min`;
            popupEl.appendChild(dwellEl);
          }

          const popup = new maplibregl.Popup({ offset: 18 }).setDOMContent(popupEl);

          const marker = new maplibregl.Marker({ element: el })
            .setLngLat([stop.place.coords.lng, stop.place.coords.lat])
            .setPopup(popup)
            .addTo(map);
          markersRef.current.push(marker);
        }
      } else {
        activeSource?.setData({ type: "FeatureCollection", features: [] });
        const el = document.createElement("div");
        el.style.width = "16px";
        el.style.height = "16px";
        el.style.borderRadius = "9999px";
        el.style.background = "#0284C7";
        el.style.border = "3px solid #F8FAFC";
        el.style.boxShadow = "0 0 0 6px rgba(2,132,199,0.24)";
        markersRef.current.push(
          new maplibregl.Marker({ element: el }).setLngLat([origin.lng, origin.lat]).addTo(map),
        );
      }

      for (const [idx, cand] of clarificationCandidates.entries()) {
        const el = document.createElement("div");
        el.className =
          "flex items-center justify-center rounded-full font-mono text-xs font-bold shadow-lg border-2";
        el.style.width = "26px";
        el.style.height = "26px";
        el.style.background = "#F59E0B";
        el.style.borderColor = "#F8FAFC";
        el.style.color = "#0F172A";
        el.textContent = String.fromCharCode(65 + idx);
        markersRef.current.push(
          new maplibregl.Marker({ element: el })
            .setLngLat([cand.coords.lng, cand.coords.lat])
            .addTo(map),
        );
        bounds.extend([cand.coords.lng, cand.coords.lat]);
        hasBounds = true;
      }

      if (disruption) {
        const el = document.createElement("div");
        el.className =
          "flex items-center justify-center rounded-full font-bold shadow-xl border-2";
        el.style.width = "30px";
        el.style.height = "30px";
        el.style.background = "#F59E0B";
        el.style.borderColor = "#F8FAFC";
        el.style.color = "#0F172A";
        el.textContent = "!";
        markersRef.current.push(
          new maplibregl.Marker({ element: el })
            .setLngLat([disruption.affectedCoords.lng, disruption.affectedCoords.lat])
            .addTo(map),
        );
      }

      if (hasBounds && !bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 72, maxZoom: 14.2, duration: 600 });
      }
    },
    [origin, activeOption, alternativeOptions, clarificationCandidates, disruption],
  );

  // Initialize map once (gracefully guards against software/no-WebGL environments)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: getMapStyle(mapTheme),
        center: [origin.lng, origin.lat],
        zoom: 12.6,
        attributionControl: { compact: true },
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : "WebGL map unavailable");
      return;
    }
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");

    map.on("style.load", () => {
      mapReadyRef.current = true;
      ensureRouteLayers(map, mapTheme);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      mapReadyRef.current = false;
    };
  }, []);

  // Re-sync route layers and markers whenever overlays change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (mapReadyRef.current && map.isStyleLoaded()) {
      syncOverlays(map, mapTheme);
    } else {
      const onStyle = () => syncOverlays(map, mapTheme);
      map.once("style.load", onStyle);
      return () => {
        map.off("style.load", onStyle);
      };
    }
  }, [syncOverlays, mapTheme]);

  // Switch cleanly between CARTO Voyager & Dark Matter vector styles
  const handleSwitchTheme = (next: MapTheme) => {
    if (next === mapTheme) return;
    setMapTheme(next);
    const map = mapRef.current;
    if (!map) return;
    mapReadyRef.current = false;
    map.setStyle(getMapStyle(next));
    map.once("style.load", () => {
      mapReadyRef.current = true;
      syncOverlays(map, next);
    });
  };

  // Update animated live vehicle GPS marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!livePosition) {
      liveMarkerRef.current?.remove();
      liveMarkerRef.current = null;
      return;
    }

    const isOff = Boolean(offRouteDistanceMeters && offRouteDistanceMeters > 120);
    if (!liveMarkerRef.current) {
      const wrapper = document.createElement("div");
      wrapper.className = "relative flex items-center justify-center";
      wrapper.style.width = "24px";
      wrapper.style.height = "24px";

      const ring = document.createElement("div");
      ring.className = "gps-pulse-ring absolute inset-0 rounded-full";
      ring.style.background = isOff ? "rgba(245,158,11,0.5)" : "rgba(56,189,248,0.5)";

      const dot = document.createElement("div");
      dot.className = "relative rounded-full border-2 border-white shadow-lg";
      dot.style.width = "14px";
      dot.style.height = "14px";
      dot.style.background = isOff ? "#F59E0B" : "#0284C7";

      wrapper.appendChild(ring);
      wrapper.appendChild(dot);

      liveMarkerRef.current = new maplibregl.Marker({ element: wrapper })
        .setLngLat([livePosition.lng, livePosition.lat])
        .addTo(map);
    } else {
      liveMarkerRef.current.setLngLat([livePosition.lng, livePosition.lat]);
      const el = liveMarkerRef.current.getElement();
      const ring = el.children[0] as HTMLElement | undefined;
      const dot = el.children[1] as HTMLElement | undefined;
      if (ring) ring.style.background = isOff ? "rgba(245,158,11,0.5)" : "rgba(56,189,248,0.5)";
      if (dot) dot.style.background = isOff ? "#F59E0B" : "#0284C7";
    }
  }, [livePosition, offRouteDistanceMeters]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0b1220]">
      <div ref={containerRef} className="h-full w-full" />
      {webglError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0b1220] p-6 text-center">
          <div className="text-sm font-semibold text-beacon">Interactive map requires WebGL</div>
          <p className="max-w-sm text-xs text-slate-400">
            All routing, constraint checks, ETA predictions, and navigation controls remain active
            in the cockpit sidebar ({webglError}).
          </p>
        </div>
      )}

      {/* Map Theme Switcher (CARTO Vector GL Voyager / Dark Matter) */}
      <div className="pointer-events-auto absolute right-3 top-12 z-10 flex items-center gap-1 rounded-lg border border-slate-700/70 bg-[#0F172A]/90 p-1 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={() => handleSwitchTheme("voyager")}
          className={`rounded-md px-2 py-1 text-[10px] font-semibold transition ${
            mapTheme === "voyager"
              ? "bg-sky-400 text-[#0F172A]"
              : "text-slate-300 hover:text-beacon"
          }`}
        >
          Voyager{CARTO_API_KEY ? " GL" : ""}
        </button>
        <button
          type="button"
          onClick={() => handleSwitchTheme("dark")}
          className={`rounded-md px-2 py-1 text-[10px] font-semibold transition ${
            mapTheme === "dark"
              ? "bg-sky-400 text-[#0F172A]"
              : "text-slate-300 hover:text-beacon"
          }`}
        >
          Dark{CARTO_API_KEY ? " GL" : ""}
        </button>
      </div>

      {/* Floating Live Telemetry Summary Pill (Top-Left) */}
      {activeOption && (
        <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-3 rounded-xl border border-slate-700/70 bg-[#0F172A]/90 px-3.5 py-2 shadow-xl backdrop-blur">
          <div>
            <div className="text-[10px] text-slate-400">Expected ETA</div>
            <div className="font-mono text-sm font-bold text-beacon">
              {activeOption.predictiveEta.expectedMinutes.toFixed(1)}{" "}
              <span className="text-[10px] font-normal text-slate-400">min</span>
            </div>
          </div>
          <div className="h-6 w-px bg-slate-700" />
          <div>
            <div className="text-[10px] text-slate-400">Distance</div>
            <div className="font-mono text-sm font-bold text-sky-300">
              {(activeOption.totalDistanceMeters / 1000).toFixed(1)}{" "}
              <span className="text-[10px] font-normal text-slate-400">km</span>
            </div>
          </div>
          <div className="h-6 w-px bg-slate-700" />
          <div>
            <div className="text-[10px] text-slate-400">Stops</div>
            <div className="font-mono text-sm font-bold text-emerald-300">
              {Math.max(0, activeOption.stops.length - 2)}
            </div>
          </div>
        </div>
      )}

      {/* Compact Marker Legend + Coordinate Readout */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2">
        <div className="rounded-lg border border-slate-700/60 bg-[#0F172A]/85 px-2.5 py-1 font-mono text-[11px] text-slate-300 backdrop-blur">
          {origin.lat.toFixed(4)}° N, {Math.abs(origin.lng).toFixed(4)}° W
        </div>
        <div className="hidden items-center gap-2 rounded-lg border border-slate-700/60 bg-[#0F172A]/85 px-2.5 py-1 text-[10px] text-slate-300 backdrop-blur sm:flex">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full border border-white bg-[#0F172A]" />
            Start
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
            Stop
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            Dest
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
            Alert / Detour
          </span>
        </div>
      </div>
    </div>
  );
}
