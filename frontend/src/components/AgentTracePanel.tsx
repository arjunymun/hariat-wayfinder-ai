import { useState } from "react";
import { ChevronDown, ChevronUp, Cpu, ShieldAlert } from "lucide-react";
import type { AgentTraceStep, LLMRuntimeMeta, SecurityAlert } from "@hariat/shared";

interface AgentTracePanelProps {
  trace: AgentTraceStep[];
  meta: LLMRuntimeMeta | null;
  securityAlerts: SecurityAlert[];
}

export function AgentTracePanel({ trace, meta, securityAlerts }: AgentTracePanelProps) {
  const [open, setOpen] = useState(false);

  if (trace.length === 0 && securityAlerts.length === 0) return null;

  return (
    <div className="space-y-2">
      {securityAlerts.map((alert) => (
        <div
          key={alert.id}
          className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs text-rose-100"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <div className="font-semibold text-rose-200">
              Security guard blocked prompt injection ({alert.source})
            </div>
            <p className="mt-0.5 text-[11px] text-rose-100/90">{alert.summary}</p>
          </div>
        </div>
      ))}

      <div className="rounded-xl border border-slate-700/70 bg-[#0F172A]/80">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between px-3 py-2.5 text-left"
        >
          <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-300">
            <Cpu className="h-3.5 w-3.5 text-sky-400" />
            Agent trace ({trace.length} steps)
            {meta && (
              <span className="font-mono text-[10px] text-slate-500">
                {meta.latencyMs}ms · {meta.promptVersion}
              </span>
            )}
          </span>
          {open ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {open && (
          <div className="space-y-1.5 border-t border-slate-800 px-3 py-2.5">
            {meta && (
              <div className="mb-2 flex flex-wrap gap-2 font-mono text-[10px] text-slate-400">
                <span>provider={meta.provider}</span>
                <span>model={meta.model}</span>
                <span>mode={meta.mode}</span>
                <span>cost=${meta.estimatedCostUsd.toFixed(5)}</span>
              </div>
            )}
            {trace.map((step) => (
              <div
                key={step.step}
                className="rounded border border-slate-800 bg-[#1E293B]/60 px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-medium text-slate-200">
                    {step.step}. {step.name}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                      step.status === "ok"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : step.status === "recovered"
                          ? "bg-sky-500/20 text-sky-300"
                          : step.status === "blocked"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {step.status} · {step.latencyMs}ms
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] text-slate-400">{step.summary}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
