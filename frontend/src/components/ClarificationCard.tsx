import { MapPin, ShieldCheck, HelpCircle } from "lucide-react";
import type { ClarificationRequest, VerifiedPlace } from "@hariat/shared";

interface ClarificationCardProps {
  clarification: ClarificationRequest;
  onSelectCandidate: (place: VerifiedPlace) => void;
  disabled?: boolean;
}

export function ClarificationCard({
  clarification,
  onSelectCandidate,
  disabled,
}: ClarificationCardProps) {
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
      <div className="flex items-start gap-2.5">
        <HelpCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-beacon">Clarification needed</h3>
          <p className="mt-1 text-sm text-slate-200">{clarification.question}</p>
          <p className="mt-1 text-xs text-amber-200/80">{clarification.reason}</p>
        </div>
      </div>

      {clarification.candidates.length > 0 && (
        <div className="mt-3 space-y-2">
          {clarification.candidates.map((place, idx) => (
            <button
              key={place.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelectCandidate(place)}
              className="flex w-full items-start gap-3 rounded-lg border border-slate-700/80 bg-[#0F172A]/85 p-3 text-left transition hover:border-sky-400/70 hover:bg-slate-800/90 disabled:opacity-50"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-400 font-mono text-xs font-bold text-[#0F172A]">
                {String.fromCharCode(65 + idx)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-beacon">{place.name}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    <ShieldCheck className="h-3 w-3" />
                    {place.sourceProvider}
                  </span>
                </div>
                <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-400">
                  <MapPin className="h-3 w-3 shrink-0" />
                  {place.address}
                </p>
                {place.distanceFromOriginMeters !== undefined && (
                  <p className="mt-1 font-mono text-[11px] text-sky-300">
                    {(place.distanceFromOriginMeters / 1000).toFixed(1)} km from origin
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
