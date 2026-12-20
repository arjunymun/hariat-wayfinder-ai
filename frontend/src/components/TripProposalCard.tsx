import { useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Fuel,
  Navigation2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { ConflictAlternative, RouteOption, TripProposal } from "@hariat/shared";

interface TripProposalCardProps {
  proposal: TripProposal;
  selectedOptionId: string;
  onSelectOption: (id: string) => void;
  onConfirm: () => void;
  onDiscard: () => void;
  onApplyAlternative: (alt: ConflictAlternative) => void;
  confirming?: boolean;
  conflictBanner?: string | null;
}

export function TripProposalCard({
  proposal,
  selectedOptionId,
  onSelectOption,
  onConfirm,
  onDiscard,
  onApplyAlternative,
  confirming,
  conflictBanner,
}: TripProposalCardProps) {
  const [showTurns, setShowTurns] = useState(false);
  const activeOption: RouteOption =
    proposal.options.find((o) => o.optionId === selectedOptionId) ?? proposal.options[0];
  const ev = activeOption.constraintEvaluation;
  const eta = activeOption.predictiveEta;

  const etaSpan = Math.max(1, eta.conservativeMinutes - eta.optimisticMinutes);
  const expectedPct = Math.min(
    94,
    Math.max(6, ((eta.expectedMinutes - eta.optimisticMinutes) / etaSpan) * 100),
  );

  return (
    <div className="space-y-3 rounded-xl border border-slate-700/80 bg-[#1E293B]/90 p-4 shadow-xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-beacon">
            {proposal.isModification ? "Proposed mid-trip update" : "Proposed journey"}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Review stops, constraints, and ETA range before committing.
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
          Confirmation required
        </span>
      </div>

      {proposal.changeSummary && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          {proposal.changeSummary}
        </div>
      )}

      {conflictBanner && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2.5 text-xs text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>{conflictBanner}</span>
        </div>
      )}

      {/* Applied Preferences Chips (Capability D transparency) */}
      {proposal.appliedPreferences.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {proposal.appliedPreferences.map((pref) => (
            <span
              key={pref.key}
              title={pref.reason}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200"
            >
              <Sparkles className="h-3 w-3 text-emerald-400" />
              Memory: {pref.key.replace(/_/g, " ")}
            </span>
          ))}
        </div>
      )}

      {/* Multi-objective option switcher */}
      {proposal.options.length > 1 && (
        <div className="grid grid-cols-2 gap-2">
          {proposal.options.map((opt) => {
            const active = opt.optionId === activeOption.optionId;
            return (
              <button
                key={opt.optionId}
                type="button"
                onClick={() => onSelectOption(opt.optionId)}
                className={`rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? "border-sky-400 bg-sky-500/15 text-beacon"
                    : "border-slate-700 bg-[#0F172A]/70 text-slate-300 hover:border-slate-500"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-semibold">{opt.label}</span>
                  <span className="font-mono text-[10px] text-sky-300">{opt.score}</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                  {opt.constraintEvaluation.totalMinutes.toFixed(1)} min ·{" "}
                  {(opt.totalDistanceMeters / 1000).toFixed(1)} km
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Predictive ETA Range Bar (Capability E Prototype) */}
      <div className="rounded-lg border border-slate-700/70 bg-[#0F172A]/80 p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-beacon">
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            Predictive ETA range
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
              eta.confidenceLevel === "high"
                ? "bg-emerald-500/20 text-emerald-300"
                : eta.confidenceLevel === "medium"
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-rose-500/20 text-rose-300"
            }`}
          >
            {eta.confidenceLevel} confidence ({Math.round(eta.confidenceScore * 100)}%)
          </span>
        </div>

        <div className="mt-2 flex items-baseline justify-between font-mono text-xs">
          <span className="text-emerald-300">{eta.optimisticMinutes.toFixed(1)}m fast</span>
          <span className="text-sm font-bold text-beacon">{eta.expectedMinutes.toFixed(1)} min</span>
          <span className="text-amber-300">{eta.conservativeMinutes.toFixed(1)}m safe</span>
        </div>

        <div className="relative mt-1.5 h-2 rounded-full bg-slate-800">
          <div className="absolute inset-0 rounded-full bg-gradient-to-r from-emerald-500/70 via-sky-400/80 to-amber-500/80" />
          <div
            className="absolute top-1/2 h-3.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
            style={{ left: `${expectedPct}%` }}
          />
        </div>

        <ul className="mt-2 space-y-0.5 text-[11px] text-slate-400">
          {eta.uncertaintyDrivers.slice(0, 2).map((d, i) => (
            <li key={i}>• {d}</li>
          ))}
        </ul>
        <p className="mt-1.5 text-[10px] text-slate-500">{eta.dataProvenance}</p>
      </div>

      {/* Why selected & stats */}
      <p className="text-xs leading-relaxed text-slate-300">{activeOption.whySelected}</p>

      <div className="flex items-center justify-between rounded-lg bg-[#0F172A]/60 px-3 py-2 font-mono text-[11px] text-slate-300">
        <span>{(activeOption.totalDistanceMeters / 1000).toFixed(1)} km</span>
        <span className="inline-flex items-center gap-1">
          <Fuel className="h-3 w-3 text-slate-400" />~{activeOption.estimatedFuelLiters.toFixed(2)} L
        </span>
        <span className="inline-flex items-center gap-1 text-emerald-300">
          <ShieldCheck className="h-3 w-3" />
          {activeOption.routingProvider}
        </span>
      </div>

      {/* Ordered Stop List */}
      <div className="space-y-1.5">
        {activeOption.stops.map((stop) => (
          <div
            key={`${stop.order}-${stop.place.id}`}
            className="flex items-center gap-2.5 rounded-lg border border-slate-700/50 bg-[#0F172A]/50 px-2.5 py-2"
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                stop.role === "origin"
                  ? "border border-sky-400 text-sky-300"
                  : stop.role === "destination"
                    ? "bg-emerald-500 text-[#0F172A]"
                    : "bg-sky-400 text-[#0F172A]"
              }`}
            >
              {stop.role === "origin" ? "S" : stop.role === "destination" ? "D" : stop.order}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-medium text-beacon">{stop.place.name}</span>
                {stop.place.injectionFlagged && (
                  <span className="rounded bg-rose-500/20 px-1 py-0.5 text-[9px] font-semibold text-rose-300">
                    Sanitized
                  </span>
                )}
              </div>
              <div className="truncate text-[10px] text-slate-400">
                {stop.role === "waypoint"
                  ? `${stop.place.category.replace("_", " ")} · ${stop.dwellMinutes} min stop · ${stop.place.accessibilityStatus.replace(/_/g, " ")}`
                  : stop.place.address}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Deterministic Constraint Scorecard */}
      {ev.checks.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-slate-400">
            Deterministic constraints ({ev.hardConstraintsPassed}/{ev.hardConstraintsTotal} hard)
          </div>
          {ev.checks.map((c) => (
            <div
              key={c.id}
              className="flex items-start gap-2 rounded-md bg-[#0F172A]/60 px-2.5 py-1.5 text-[11px]"
            >
              {c.satisfied ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-200">
                    {c.label}{" "}
                    <span className="text-[10px] text-slate-500">({c.strength})</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">{c.actualValue}</span>
                </div>
                <p className="text-[10px] text-slate-400">{c.detail}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Actionable Conflict Alternatives */}
      {ev.alternatives.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="text-xs font-semibold text-amber-200">Feasible alternatives</div>
          {ev.alternatives.map((alt) => (
            <button
              key={alt.id}
              type="button"
              onClick={() => onApplyAlternative(alt)}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-[#0F172A]/85 px-2.5 py-2 text-left transition hover:border-amber-300"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-beacon">{alt.title}</div>
                <div className="text-[10px] text-slate-400">{alt.description}</div>
              </div>
              <span
                className={`shrink-0 font-mono text-[11px] font-semibold ${
                  alt.feasible ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {alt.estimatedTotalMinutes.toFixed(0)}m
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Cited Local Knowledge (Capability H — RAG) */}
      {proposal.localKnowledge && (
        <div className="space-y-1.5 rounded-lg border border-slate-700/70 bg-[#0F172A]/70 p-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
              <BookOpen className="h-3.5 w-3.5 text-sky-400" />
              Cited local notes
            </span>
            <span className="text-[9px] text-slate-400">
              {proposal.localKnowledge.abstained ? "Abstained" : "Untrusted data sanitized"}
            </span>
          </div>

          {proposal.localKnowledge.abstained ? (
            <p className="text-[10px] text-slate-400">
              {proposal.localKnowledge.abstentionReason}
            </p>
          ) : (
            <div className="space-y-1.5">
              {proposal.localKnowledge.citations.map((cite) => (
                <div
                  key={cite.id}
                  className="rounded-md border border-slate-800 bg-[#1E293B]/60 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-beacon">
                      {cite.title}
                    </span>
                    {cite.injectionFlagged && (
                      <span className="shrink-0 rounded bg-rose-500/20 px-1 py-0.5 text-[9px] font-semibold text-rose-300">
                        Sanitized
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-slate-300">
                    {cite.passage}
                  </p>
                  <p className="mt-1 font-mono text-[9px] text-slate-500">
                    {cite.source} • Verified {cite.verifiedAt.slice(0, 10)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Turn-by-Turn Directions Accordion */}
      {activeOption.legs.some((l) => l.steps.length > 0) && (
        <div className="rounded-lg border border-slate-700/70 bg-[#0F172A]/60">
          <button
            type="button"
            onClick={() => setShowTurns((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium text-slate-300 hover:text-beacon"
          >
            <span className="inline-flex items-center gap-1.5">
              <Navigation2 className="h-3.5 w-3.5 text-sky-400" />
              Turn-by-turn directions ({activeOption.legs.length} leg
              {activeOption.legs.length > 1 ? "s" : ""})
            </span>
            {showTurns ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>
          {showTurns && (
            <div className="max-h-48 space-y-2 overflow-y-auto border-t border-slate-800 px-3 py-2 text-[10px]">
              {activeOption.legs.map((leg, li) => (
                <div key={li} className="space-y-1">
                  <div className="font-semibold text-sky-300">
                    Leg {li + 1}: {leg.fromName} → {leg.toName} (
                    {(leg.distanceMeters / 1000).toFixed(1)} km,{" "}
                    {Math.round(leg.durationSeconds / 60)} min)
                  </div>
                  {leg.steps.slice(0, 8).map((st, si) => (
                    <div
                      key={si}
                      className="flex items-center justify-between gap-2 text-slate-400"
                    >
                      <span className="truncate">{st.instruction}</span>
                      <span className="shrink-0 font-mono text-[9px] text-slate-500">
                        {st.distanceMeters}m
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Proposal-then-Commit Confirmation Gate */}
      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={onConfirm}
          disabled={confirming}
          className="flex-1 rounded-lg bg-sky-400 px-3 py-2.5 text-sm font-bold text-[#0F172A] transition hover:bg-sky-300 disabled:opacity-60"
        >
          {confirming
            ? "Saving trip..."
            : proposal.isModification
              ? "Confirm updated trip"
              : "Confirm and start trip"}
        </button>
        <button
          type="button"
          onClick={onDiscard}
          disabled={confirming}
          className="rounded-lg border border-slate-600 px-3 py-2.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
        >
          Discard
        </button>
      </div>
    </div>
  );
}
