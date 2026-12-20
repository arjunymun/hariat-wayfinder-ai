import {
  AlertTriangle,
  CloudRain,
  Navigation,
  Pause,
  Play,
  RouteOff,
  Trash2,
  ZapOff,
} from "lucide-react";
import type { DisruptionEvent, DisruptionType } from "@hariat/shared";
import type { StoredTrip } from "../api/client";

interface LiveNavHudProps {
  trip: StoredTrip;
  playing: boolean;
  progressPct: number;
  offRouteDistanceMeters: number | null;
  disruption: DisruptionEvent | null;
  busy: boolean;
  onTogglePlay: () => void;
  onSimulateOffRoute: () => void;
  onSimulateDisruption: (type: DisruptionType) => void;
  onAcceptDisruption: () => void;
  onDismissDisruption: () => void;
  onEndTrip: () => void;
}

export function LiveNavHud({
  trip,
  playing,
  progressPct,
  offRouteDistanceMeters,
  disruption,
  busy,
  onTogglePlay,
  onSimulateOffRoute,
  onSimulateDisruption,
  onAcceptDisruption,
  onDismissDisruption,
  onEndTrip,
}: LiveNavHudProps) {
  const eta = trip.etaPrediction;
  const isOff = Boolean(offRouteDistanceMeters && offRouteDistanceMeters > 120);

  return (
    <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-[#1E293B]/95 p-4 shadow-xl">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
            <Navigation className="h-3.5 w-3.5" />
            Active navigation
          </div>
          <h3 className="truncate text-sm font-bold text-beacon">{trip.title}</h3>
          <p className="font-mono text-[11px] text-slate-400">
            ETA {eta.expectedMinutes.toFixed(1)} min ({eta.optimisticMinutes.toFixed(0)}–
            {eta.conservativeMinutes.toFixed(0)}m range) ·{" "}
            {(trip.routeOption.totalDistanceMeters / 1000).toFixed(1)} km
          </p>
        </div>
        <button
          type="button"
          onClick={onEndTrip}
          title="Delete trip"
          className="rounded-lg border border-slate-700 p-1.5 text-slate-400 transition hover:border-rose-500/50 hover:text-rose-300"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* Live GPS Simulation Bar */}
      <div className="space-y-2 rounded-lg bg-[#0F172A]/80 p-3">
        <div className="flex items-center justify-between text-[11px] text-slate-300">
          <span>Simulated GPS playback</span>
          <span className="font-mono text-sky-300">{Math.round(progressPct)}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${isOff ? "bg-amber-400" : "bg-sky-400"}`}
            style={{ width: `${Math.min(100, progressPct)}%` }}
          />
        </div>
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onTogglePlay}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-sky-500/20 px-2.5 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/30"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? "Pause drive" : "Simulate drive"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSimulateOffRoute}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            <RouteOff className="h-3.5 w-3.5" />
            Simulate off-route
          </button>
        </div>
        {offRouteDistanceMeters !== null && (
          <p className={`text-[11px] ${isOff ? "text-amber-300" : "text-emerald-300"}`}>
            {isOff
              ? `Deviation ${offRouteDistanceMeters}m (>120m threshold) — route recalculated from live GPS.`
              : `On route (${offRouteDistanceMeters}m from centerline).`}
          </p>
        )}
      </div>

      {/* Simulated Disruption Triggers (Capability F Prototype) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-400">
            Test disruption intelligence
          </span>
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
            Simulated scenario
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onSimulateDisruption("road_closure")}
            className="flex flex-col items-center gap-1 rounded-lg border border-slate-700 bg-[#0F172A]/70 px-2 py-2 text-[10px] text-slate-300 transition hover:border-amber-400/60 hover:text-amber-200 disabled:opacity-50"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            Closure
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSimulateDisruption("severe_weather")}
            className="flex flex-col items-center gap-1 rounded-lg border border-slate-700 bg-[#0F172A]/70 px-2 py-2 text-[10px] text-slate-300 transition hover:border-amber-400/60 hover:text-amber-200 disabled:opacity-50"
          >
            <CloudRain className="h-3.5 w-3.5 text-sky-400" />
            Weather
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSimulateDisruption("fuel_outage")}
            className="flex flex-col items-center gap-1 rounded-lg border border-slate-700 bg-[#0F172A]/70 px-2 py-2 text-[10px] text-slate-300 transition hover:border-amber-400/60 hover:text-amber-200 disabled:opacity-50"
          >
            <ZapOff className="h-3.5 w-3.5 text-rose-400" />
            Outage
          </button>
        </div>
      </div>

      {/* Disruption Reroute Card */}
      {disruption && (
        <div className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/15 p-3">
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-xs font-bold text-amber-200">{disruption.title}</h4>
            <span className="shrink-0 rounded bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-amber-100">
              Source: {disruption.sourceLabel}
            </span>
          </div>
          <p className="text-[11px] text-slate-200">{disruption.description}</p>
          <div className="font-mono text-[11px] text-amber-200">
            Impact: +{disruption.impactMinutesDelta.toFixed(1)} min · +
            {(disruption.impactDistanceMetersDelta / 1000).toFixed(1)} km
          </div>
          <p className="text-[10px] text-amber-100/75">{disruption.evidence}</p>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onAcceptDisruption}
              className="flex-1 rounded-md bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-amber-300"
            >
              Use detour route
            </button>
            <button
              type="button"
              onClick={onDismissDisruption}
              className="rounded-md border border-amber-400/40 px-2.5 py-1.5 text-xs text-amber-100 hover:bg-amber-500/20"
            >
              Keep current
            </button>
          </div>
        </div>
      )}

      <p className="text-[10px] text-slate-400">
        Tip: Type a mid-trip change in the planner above (e.g., “Add a pharmacy after the gas
        station, keep my arrival deadline”) to update this trip safely.
      </p>
    </div>
  );
}
