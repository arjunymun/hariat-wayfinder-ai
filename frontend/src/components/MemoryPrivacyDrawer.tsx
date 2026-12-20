import { useState } from "react";
import { BookOpen, History, Navigation, Plus, Shield, Trash2, X } from "lucide-react";
import type { HistoryItem, UserPreference, UserTravelNote } from "@hariat/shared";
import type { StoredTrip } from "../api/client";

interface MemoryPrivacyDrawerProps {
  open: boolean;
  preferences: UserPreference[];
  history: HistoryItem[];
  trips: StoredTrip[];
  notes: UserTravelNote[];
  retentionDays: number;
  onClose: () => void;
  onSavePref: (key: string, value: unknown, note: string, isActive: boolean) => Promise<void>;
  onDeletePref: (key: string) => Promise<void>;
  onDeleteHistoryItem: (id: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onSelectHistoryDestination: (item: HistoryItem) => void;
  onLoadTrip: (trip: StoredTrip) => void;
  onDeleteTrip: (id: string) => Promise<void>;
  onCreateNote: (placeKeyword: string, title: string, content: string) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
}

const PRESET_PREFS: Array<{ key: string; label: string; value: unknown; note: string }> = [
  { key: "avoid_tolls", label: "Avoid toll roads", value: true, note: "Prefer toll-free routes" },
  {
    key: "accessibility_required",
    label: "Require accessible stops",
    value: true,
    note: "Prefer verified wheelchair-accessible parking & entrances",
  },
  { key: "fuel_type", label: "Prefer EV charging", value: "ev", note: "Map fuel stops to EV chargers" },
  {
    key: "optimization_priority",
    label: "Eco / lowest energy priority",
    value: "lowest_energy",
    note: "Minimize distance and estimated fuel usage",
  },
];

export function MemoryPrivacyDrawer({
  open,
  preferences,
  history,
  trips,
  notes,
  retentionDays,
  onClose,
  onSavePref,
  onDeletePref,
  onDeleteHistoryItem,
  onClearHistory,
  onSelectHistoryDestination,
  onLoadTrip,
  onDeleteTrip,
  onCreateNote,
  onDeleteNote,
}: MemoryPrivacyDrawerProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [noteKw, setNoteKw] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-700 bg-[#0F172A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-beacon">Memory and privacy</h2>
              <p className="text-[11px] text-slate-400">
                Explicit long-term preferences separated from session state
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

        <div className="cockpit-scroll flex-1 space-y-6 overflow-y-auto p-5">
          {/* Quick Add Presets */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">Add explicit preference</h3>
            <div className="grid grid-cols-1 gap-1.5">
              {PRESET_PREFS.map((preset) => {
                const exists = preferences.some((p) => p.prefKey === preset.key);
                return (
                  <button
                    key={preset.key}
                    type="button"
                    disabled={busyKey === preset.key || exists}
                    onClick={async () => {
                      setBusyKey(preset.key);
                      await onSavePref(preset.key, preset.value, preset.note, true);
                      setBusyKey(null);
                    }}
                    className="flex items-center justify-between rounded-lg border border-slate-700/80 bg-[#1E293B]/70 px-3 py-2 text-left text-xs text-slate-200 transition hover:border-emerald-400/60 disabled:opacity-45"
                  >
                    <span>
                      <span className="font-medium">{preset.label}</span>
                      <span className="ml-2 text-[10px] text-slate-400">{preset.note}</span>
                    </span>
                    <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  </button>
                );
              })}
            </div>
          </section>

          {/* Saved Long-Term Preferences */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">
              Stored preferences ({preferences.length})
            </h3>
            {preferences.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-700 p-3 text-xs text-slate-400">
                No long-term preferences saved yet. The app never infers sensitive traits.
              </p>
            ) : (
              <div className="space-y-2">
                {preferences.map((pref) => (
                  <div
                    key={pref.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#1E293B]/80 p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-emerald-300">
                          {pref.prefKey}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                          {String(pref.prefValue)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">{pref.sourceNote}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void onSavePref(pref.prefKey, pref.prefValue, pref.sourceNote, !pref.isActive)
                        }
                        className={`rounded px-2 py-1 text-[10px] font-medium ${
                          pref.isActive
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-700 text-slate-400"
                        }`}
                      >
                        {pref.isActive ? "Active" : "Paused"}
                      </button>
                      <button
                        type="button"
                        title="Delete preference"
                        onClick={() => void onDeletePref(pref.prefKey)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Address & Trip History */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <History className="h-3.5 w-3.5 text-sky-400" />
                Saved address history ({history.length})
              </h3>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearHistory()}
                  className="text-[11px] font-medium text-rose-300 hover:text-rose-200"
                >
                  Delete all
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-700 p-3 text-xs text-slate-400">
                No stored destination history. Entries auto-expire after {retentionDays} days.
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/70 bg-[#1E293B]/60 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectHistoryDestination(item)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-semibold text-beacon">{item.label}</div>
                      <div className="truncate text-[10px] text-slate-400">{item.address}</div>
                    </button>
                    <button
                      type="button"
                      title="Delete item"
                      onClick={() => void onDeleteHistoryItem(item.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Personal Local Travel Notes (Capability H — RAG) */}
          <section className="space-y-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300">
              <BookOpen className="h-3.5 w-3.5 text-sky-400" />
              Local travel notes (RAG) ({notes.length})
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!noteKw.trim() || !noteTitle.trim() || !noteContent.trim()) return;
                await onCreateNote(noteKw.trim(), noteTitle.trim(), noteContent.trim());
                setNoteKw("");
                setNoteTitle("");
                setNoteContent("");
              }}
              className="space-y-1.5 rounded-lg border border-slate-700/70 bg-[#1E293B]/50 p-2.5"
            >
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={noteKw}
                  onChange={(e) => setNoteKw(e.target.value)}
                  placeholder="Keyword (e.g., avalon)"
                  className="rounded border border-slate-700 bg-[#0F172A] px-2 py-1 text-[11px] text-beacon placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <input
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Title (e.g., Best lot)"
                  className="rounded border border-slate-700 bg-[#0F172A] px-2 py-1 text-[11px] text-beacon placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
              </div>
              <textarea
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                rows={2}
                placeholder="Tip to cite during planning (sanitized as untrusted data)..."
                className="w-full resize-none rounded border border-slate-700 bg-[#0F172A] px-2 py-1 text-[11px] text-beacon placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
              <button
                type="submit"
                className="w-full rounded bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/30"
              >
                Save local note
              </button>
            </form>
            {notes.length > 0 && (
              <div className="space-y-1.5">
                {notes.map((n) => (
                  <div
                    key={n.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-700/60 bg-[#1E293B]/60 p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-beacon">
                        {n.title}{" "}
                        <span className="font-mono text-[10px] text-sky-300">
                          [{n.placeKeyword}]
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] text-slate-400">{n.content}</p>
                    </div>
                    <button
                      type="button"
                      title="Delete note"
                      onClick={() => void onDeleteNote(n.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Saved Trips */}
          <section className="space-y-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300">
              <Navigation className="h-3.5 w-3.5 text-emerald-400" />
              Saved trips ({trips.length})
            </h3>
            {trips.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-700 p-3 text-xs text-slate-400">
                No committed trips saved yet.
              </p>
            ) : (
              <div className="space-y-1.5">
                {trips.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-700/70 bg-[#1E293B]/60 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onLoadTrip(t)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-semibold text-beacon">{t.title}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {(t.routeOption.totalDistanceMeters / 1000).toFixed(1)} km ·{" "}
                        {t.etaPrediction.expectedMinutes.toFixed(0)} min
                      </div>
                    </button>
                    <button
                      type="button"
                      title="Delete trip"
                      onClick={() => void onDeleteTrip(t.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Retention summary */}
          <div className="rounded-lg border border-slate-800 bg-[#1E293B]/40 p-3 text-[11px] leading-relaxed text-slate-400">
            <strong className="text-slate-200">Data minimization policy:</strong> Sessions expire
            after 24 hours. Exact GPS breadcrumbs are never stored continuously. Trace logs round
            coordinates to ~1.1 km and redact emails and tokens. History auto-expires after{" "}
            {retentionDays} days or can be deleted above at any time.
          </div>
        </div>
      </div>
    </div>
  );
}
