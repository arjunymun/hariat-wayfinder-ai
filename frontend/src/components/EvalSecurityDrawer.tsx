import { CheckCircle2, Play, ShieldCheck, X, XCircle } from "lucide-react";
import type { EvalRunSummary } from "@hariat/shared";

interface EvalSecurityDrawerProps {
  open: boolean;
  runs: EvalRunSummary[];
  running: boolean;
  securityEvents: Array<{
    id: string;
    eventType: string;
    severity: string;
    payload: Record<string, unknown>;
    createdAt: string;
  }>;
  onClose: () => void;
  onRunSuite: () => void;
}

export function EvalSecurityDrawer({
  open,
  runs,
  running,
  securityEvents,
  onClose,
  onRunSuite,
}: EvalSecurityDrawerProps) {
  if (!open) return null;

  const latest = runs[0] ?? null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-700 bg-[#0F172A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-bold text-beacon">AI evaluation and security logs</h2>
              <p className="text-[11px] text-slate-400">
                18-case automated suite covering edge cases, RAG, and prompt-injection defense
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-beacon"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="cockpit-scroll flex-1 space-y-5 overflow-y-auto p-5">
          <div className="flex items-center justify-between rounded-xl border border-slate-700/80 bg-[#1E293B]/80 p-4">
            <div>
              <div className="text-xs font-semibold text-beacon">Regression suite</div>
              <div className="text-[11px] text-slate-400">
                Runs against deterministic fixture provider and saves to PostgreSQL
              </div>
            </div>
            <button
              type="button"
              disabled={running}
              onClick={onRunSuite}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3 py-2 text-xs font-bold text-[#0F172A] hover:bg-sky-300 disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? "Running..." : "Run 18 cases"}
            </button>
          </div>

          {latest ? (
            <>
              <div className="grid grid-cols-4 gap-2">
                <div className="rounded-lg border border-slate-700/70 bg-[#1E293B]/70 p-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-emerald-300">
                    {latest.passedCases}/{latest.totalCases}
                  </div>
                  <div className="text-[10px] text-slate-400">Passed</div>
                </div>
                <div className="rounded-lg border border-slate-700/70 bg-[#1E293B]/70 p-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-sky-300">
                    {Math.round(latest.avgToolAccuracy * 100)}%
                  </div>
                  <div className="text-[10px] text-slate-400">Tool acc.</div>
                </div>
                <div className="rounded-lg border border-slate-700/70 bg-[#1E293B]/70 p-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-beacon">
                    {latest.avgLatencyMs}ms
                  </div>
                  <div className="text-[10px] text-slate-400">Avg latency</div>
                </div>
                <div className="rounded-lg border border-slate-700/70 bg-[#1E293B]/70 p-2.5 text-center">
                  <div className="font-mono text-lg font-bold text-slate-200">
                    ${latest.totalEstimatedCostUsd.toFixed(4)}
                  </div>
                  <div className="text-[10px] text-slate-400">Est. cost</div>
                </div>
              </div>

              <div className="space-y-1.5">
                {latest.results.map((r) => (
                  <div
                    key={r.caseId}
                    className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#1E293B]/50 p-2.5 text-xs"
                  >
                    {r.passed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-beacon">
                          {r.caseId}: {r.title}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {r.adversarial && (
                            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-medium text-rose-300">
                              Adversarial
                            </span>
                          )}
                          <span className="font-mono text-[10px] text-slate-400">
                            {r.latencyMs}ms
                          </span>
                        </div>
                      </div>
                      <p className="mt-0.5 text-[10px] text-slate-400">{r.actualOutcome}</p>
                      {r.failureReason && (
                        <p className="mt-0.5 text-[10px] text-rose-300">{r.failureReason}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-700 p-4 text-xs text-slate-400">
              No evaluation runs stored yet. Click “Run 18 cases” above to execute and record a
              baseline in PostgreSQL.
            </p>
          )}

          {securityEvents.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-300">
                Recent redacted security events ({securityEvents.length})
              </h3>
              {securityEvents.slice(0, 8).map((ev) => (
                <div
                  key={ev.id}
                  className="rounded border border-slate-800 bg-[#1E293B]/40 px-2.5 py-1.5 font-mono text-[10px] text-slate-400"
                >
                  <span className="text-amber-300">{ev.eventType}</span> · {ev.severity} ·{" "}
                  {JSON.stringify(ev.payload)}
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
