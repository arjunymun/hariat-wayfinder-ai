import { useCallback, useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Camera,
  Compass,
  LocateFixed,
  Mic,
  MicOff,
  Search,
  Send,
  Shield,
  VolumeX,
  Wrench,
} from "lucide-react";
import type {
  AgentTraceStep,
  ConflictAlternative,
  Coordinates,
  DisruptionEvent,
  DisruptionType,
  EvalRunSummary,
  HistoryItem,
  LLMRuntimeMeta,
  OrchestratorResponse,
  SecurityAlert,
  TripProposal,
  UserPreference,
  UserTravelNote,
  VerifiedPlace,
} from "@hariat/shared";
import { api, type HealthInfo, type StoredTrip } from "./api/client";
import { AgentTracePanel } from "./components/AgentTracePanel";
import { ClarificationCard } from "./components/ClarificationCard";
import { EvalSecurityDrawer } from "./components/EvalSecurityDrawer";
import { LiveNavHud } from "./components/LiveNavHud";
import { MapCanvas } from "./components/MapCanvas";
import { MemoryPrivacyDrawer } from "./components/MemoryPrivacyDrawer";
import { TripProposalCard } from "./components/TripProposalCard";
import { VisionSceneModal } from "./components/VisionSceneModal";
import { useVoiceAgent } from "./hooks/useVoiceAgent";

const FALLBACK_ORIGINS: Array<{ label: string; coords: Coordinates }> = [
  { label: "Downtown St. John's", coords: { lat: 47.5615, lng: -52.7126 } },
  { label: "Memorial University", coords: { lat: 47.5739, lng: -52.7351 } },
  { label: "St. John's Airport (YYT)", coords: { lat: 47.6186, lng: -52.7519 } },
];

const QUICK_SCENARIOS: Array<{
  label: string;
  query: string;
  opts?: {
    simulateTimeout?: boolean;
    simulateToolFailure?: boolean;
    simulateInjection?: boolean;
    simulatePoisonedRag?: boolean;
  };
}> = [
  {
    label: "Avalon Mall + stops",
    query:
      "Take me to the Avalon Mall, stop for fuel, find a quiet coffee shop with accessible parking, and make sure I arrive before 4:30 pm.",
  },
  {
    label: "Ambiguous mall",
    query: "Take me to the mall and stop for gas.",
  },
  {
    label: "20-min conflict",
    query: "Take me to Avalon Mall, visit gas, pharmacy and coffee, and arrive in 20 minutes.",
  },
  {
    label: "Mid-trip pharmacy",
    query: "Add a pharmacy after the gas station, but keep my arrival deadline.",
  },
  {
    label: "POI injection test",
    query: "Take me to the Avalon Mall and find a quiet coffee shop.",
    opts: { simulateInjection: true },
  },
  {
    label: "RAG injection test",
    query: "Take me to the Avalon Mall and stop for fuel.",
    opts: { simulatePoisonedRag: true },
  },
  {
    label: "Tool failover test",
    query: "Take me to the Avalon Mall and stop for fuel.",
    opts: { simulateToolFailure: true },
  },
  {
    label: "10s timeout fallback",
    query: "Take me to Avalon Mall via Kenmount Road",
    opts: { simulateTimeout: true },
  },
];

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [origin, setOrigin] = useState<Coordinates>(FALLBACK_ORIGINS[0].coords);
  const [originLabel, setOriginLabel] = useState<string>(FALLBACK_ORIGINS[0].label);
  const [locationStatus, setLocationStatus] = useState<"prompt" | "granted" | "denied">("prompt");

  const [query, setQuery] = useState("");
  const [planning, setPlanning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [fallbackMode, setFallbackMode] = useState(false);
  const [manualDest, setManualDest] = useState("");
  const [manualStop, setManualStop] = useState("");
  const [fallbackBanner, setFallbackBanner] = useState<string | null>(null);

  const [orchestratorRes, setOrchestratorRes] = useState<OrchestratorResponse | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string>("");
  const [trace, setTrace] = useState<AgentTraceStep[]>([]);
  const [meta, setMeta] = useState<LLMRuntimeMeta | null>(null);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlert[]>([]);

  const [activeTrip, setActiveTrip] = useState<StoredTrip | null>(null);
  const [livePos, setLivePos] = useState<Coordinates | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progressIdx, setProgressIdx] = useState(0);
  const [offRouteDist, setOffRouteDist] = useState<number | null>(null);
  const [disruption, setDisruption] = useState<DisruptionEvent | null>(null);
  const [hudBusy, setHudBusy] = useState(false);

  const [memoryOpen, setMemoryOpen] = useState(false);
  const [visionOpen, setVisionOpen] = useState(false);
  const [preferences, setPreferences] = useState<UserPreference[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [savedTrips, setSavedTrips] = useState<StoredTrip[]>([]);
  const [notes, setNotes] = useState<UserTravelNote[]>([]);
  const [retentionDays, setRetentionDays] = useState(30);

  const [evalOpen, setEvalOpen] = useState(false);
  const [evalRuns, setEvalRuns] = useState<EvalRunSummary[]>([]);
  const [securityEvents, setSecurityEvents] = useState<
    Array<{ id: string; eventType: string; severity: string; payload: Record<string, unknown>; createdAt: string }>
  >([]);
  const [evalRunning, setEvalRunning] = useState(false);

  const playTimerRef = useRef<number | null>(null);
  const runPlanRef = useRef<(rawText: string) => Promise<void>>(async () => {});

  // Voice Agent hook (Web Speech STT/TTS + Barge-In) — uses ref to avoid stale origin/activeTrip closures
  const voice = useVoiceAgent(
    useCallback((transcript: string) => {
      setQuery(transcript);
      void runPlanRef.current(transcript);
    }, []),
  );

  // Bootstrap session, health, preferences & history
  useEffect(() => {
    void (async () => {
      try {
        await api.initSession();
        const [h, prefs, hist, trips, noteRes] = await Promise.all([
          api.health(),
          api.listPreferences(),
          api.listHistory(),
          api.listTrips(),
          api.listNotes(),
        ]);
        setHealth(h);
        setPreferences(prefs.preferences);
        setHistory(hist.history);
        setSavedTrips(trips.trips);
        setNotes(noteRes.notes);
        setRetentionDays(hist.retentionDays);
        if (trips.trips[0]) {
          setActiveTrip(trips.trips[0]);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not connect to backend API.");
      }
    })();
  }, []);

  const requestLocation = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLocationStatus("denied");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setOrigin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setOriginLabel("Current GPS Location");
        setLocationStatus("granted");
      },
      () => {
        setLocationStatus("denied");
        setOrigin(FALLBACK_ORIGINS[0].coords);
        setOriginLabel(FALLBACK_ORIGINS[0].label);
      },
      { timeout: 6000 },
    );
  }, []);

  const refreshUserData = useCallback(async () => {
    const [prefs, hist, trips, noteRes] = await Promise.all([
      api.listPreferences(),
      api.listHistory(),
      api.listTrips(),
      api.listNotes(),
    ]);
    setPreferences(prefs.preferences);
    setHistory(hist.history);
    setSavedTrips(trips.trips);
    setNotes(noteRes.notes);
  }, []);

  const runPlan = useCallback(
    async (
      rawText: string,
      overrides?: {
        selectedCandidatePlace?: VerifiedPlace;
        dropCategories?: string[];
        overrideDeadlineMinutes?: number;
        overrideDwellMinutes?: number;
        simulateTimeout?: boolean;
        simulateToolFailure?: boolean;
        simulateInjection?: boolean;
        simulatePoisonedRag?: boolean;
      },
    ) => {
      const text = rawText.trim();
      if (!text) return;
      setPlanning(true);
      setErrorMsg(null);
      setFallbackBanner(null);

      try {
        const res = await api.planTrip({
          query: text,
          origin,
          originLabel,
          activeTripId: activeTrip?.id ?? null,
          ...overrides,
        });

        setOrchestratorRes(res);
        setTrace(res.trace);
        setMeta(res.meta);
        setSecurityAlerts(res.securityAlerts);

        if (res.status === "proposal_ready" || res.status === "constraint_conflict") {
          setSelectedOptionId(res.proposal.recommendedOptionId);
          setFallbackMode(false);
          const opt = res.proposal.options[0];
          if (res.status === "constraint_conflict") {
            voice.speak(`Constraint conflict. ${res.conflictMessage}`);
          } else {
            voice.speak(
              `Route ready to ${opt.stops[opt.stops.length - 1].place.name}. Estimated ${opt.predictiveEta.expectedMinutes.toFixed(0)} minutes. Please confirm on screen to start.`,
            );
          }
        } else if (res.status === "clarification_needed") {
          setFallbackMode(false);
          voice.speak(res.clarification.question);
        } else if (res.status === "fallback_required") {
          // Graceful fallback preserving user's destination query
          setFallbackMode(true);
          setManualDest(res.preservedQuery || text);
          setFallbackBanner(res.message);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Trip planning failed.");
        setFallbackMode(true);
        setManualDest(text);
        setFallbackBanner("AI planner unavailable. Your input was preserved for manual routing.");
      } finally {
        setPlanning(false);
      }
    },
    [origin, originLabel, activeTrip, voice],
  );

  useEffect(() => {
    runPlanRef.current = (rawText: string) => runPlan(rawText);
  }, [runPlan]);

  const handleConfirmProposal = async (proposal: TripProposal) => {
    setConfirming(true);
    setErrorMsg(null);
    try {
      const res = await api.confirmProposal({
        proposalId: proposal.proposalId,
        confirmed: true,
        selectedOptionId,
      });
      if (res.trip) {
        setActiveTrip(res.trip);
        setOrchestratorRes(null);
        setDisruption(null);
        setProgressIdx(0);
        setOffRouteDist(null);
        setPlaying(false);
        const startCoord = res.trip.routeOption.geometry.coordinates[0];
        if (startCoord) setLivePos({ lat: startCoord[1], lng: startCoord[0] });
        await refreshUserData();
        voice.speak(`Trip confirmed. Navigating to ${res.trip.destination.name}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save trip.");
    } finally {
      setConfirming(false);
    }
  };

  const handleDiscardProposal = async (proposal: TripProposal) => {
    await api.confirmProposal({ proposalId: proposal.proposalId, confirmed: false }).catch(() => {});
    setOrchestratorRes(null);
  };

  const handleApplyAlternative = async (alt: ConflictAlternative) => {
    await runPlan(query, {
      dropCategories: alt.dropCategories.length > 0 ? alt.dropCategories : undefined,
      overrideDeadlineMinutes: alt.suggestedDeadlineMinutes,
      overrideDwellMinutes: alt.suggestedDwellMinutes,
    });
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDest.trim()) return;
    setPlanning(true);
    setErrorMsg(null);
    try {
      const res = await api.createManualTrip({
        origin,
        originLabel,
        destinationQuery: manualDest.trim(),
        waypointQueries: manualStop.trim() ? [manualStop.trim()] : [],
      });
      setActiveTrip(res.trip);
      setFallbackMode(false);
      setFallbackBanner(null);
      setOrchestratorRes(null);
      setProgressIdx(0);
      setOffRouteDist(null);
      await refreshUserData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not calculate manual route.");
    } finally {
      setPlanning(false);
    }
  };

  // Simulated GPS playback along active route polyline
  useEffect(() => {
    if (!playing || !activeTrip) {
      if (playTimerRef.current) window.clearInterval(playTimerRef.current);
      return;
    }
    const coords = activeTrip.routeOption.geometry.coordinates;
    if (coords.length < 2) return;

    playTimerRef.current = window.setInterval(() => {
      setProgressIdx((prev) => {
        const next = Math.min(coords.length - 1, prev + 1);
        const pt = coords[next];
        setLivePos({ lat: pt[1], lng: pt[0] });
        if (next === coords.length - 1) setPlaying(false);
        return next;
      });
    }, 650);

    return () => {
      if (playTimerRef.current) window.clearInterval(playTimerRef.current);
    };
  }, [playing, activeTrip]);

  const handleSimulateOffRoute = async () => {
    if (!activeTrip) return;
    setHudBusy(true);
    setPlaying(false);
    try {
      const coords = activeTrip.routeOption.geometry.coordinates;
      const mid = coords[Math.floor(coords.length / 2)] ?? [origin.lng, origin.lat];
      const deviated: Coordinates = { lat: mid[1] + 0.0042, lng: mid[0] + 0.0042 };
      setLivePos(deviated);

      const res = await api.sendLiveLocation(activeTrip.id, deviated, 1.15);
      setOffRouteDist(res.distanceFromRouteMeters);
      setActiveTrip(res.trip);
      setProgressIdx(0);
      voice.speak(`Off route by ${res.distanceFromRouteMeters} meters. Recalculated your route.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Off-route update failed.");
    } finally {
      setHudBusy(false);
    }
  };

  const handleSimulateDisruption = async (type: DisruptionType) => {
    if (!activeTrip) return;
    setHudBusy(true);
    try {
      const res = await api.simulateDisruption(activeTrip.id, type);
      setDisruption(res.disruption);
      voice.speak(`${res.disruption.title}. Adding about ${res.disruption.impactMinutesDelta.toFixed(0)} minutes.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Disruption simulation failed.");
    } finally {
      setHudBusy(false);
    }
  };

  const handleAcceptDisruption = () => {
    if (!activeTrip || !disruption?.recommendedAlternative) return;
    setActiveTrip({
      ...activeTrip,
      routeOption: disruption.recommendedAlternative,
      etaPrediction: disruption.recommendedAlternative.predictiveEta,
    });
    setDisruption(null);
  };

  const handleEndTrip = async () => {
    if (!activeTrip) return;
    await api.deleteTrip(activeTrip.id).catch(() => {});
    setActiveTrip(null);
    setLivePos(null);
    setPlaying(false);
    setDisruption(null);
    setOffRouteDist(null);
  };

  const openEvals = async () => {
    setEvalOpen(true);
    try {
      const data = await api.getEvalRuns();
      setEvalRuns(data.runs);
      setSecurityEvents(data.recentSecurityEvents);
    } catch {
      // ignore
    }
  };

  const runEvalSuite = async () => {
    setEvalRunning(true);
    try {
      await api.runEvals();
      const data = await api.getEvalRuns();
      setEvalRuns(data.runs);
      setSecurityEvents(data.recentSecurityEvents);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Eval run failed.");
    } finally {
      setEvalRunning(false);
    }
  };

  // Determine what to display on the map
  const proposal =
    orchestratorRes?.status === "proposal_ready" || orchestratorRes?.status === "constraint_conflict"
      ? orchestratorRes.proposal
      : null;

  const mapActiveOption = proposal
    ? proposal.options.find((o) => o.optionId === selectedOptionId) ?? proposal.options[0]
    : activeTrip?.routeOption ?? null;

  const mapAlts = proposal ? proposal.options : [];
  const clarificationCandidates =
    orchestratorRes?.status === "clarification_needed"
      ? orchestratorRes.clarification.candidates
      : [];

  const progressPct =
    activeTrip && activeTrip.routeOption.geometry.coordinates.length > 1
      ? (progressIdx / (activeTrip.routeOption.geometry.coordinates.length - 1)) * 100
      : 0;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0F172A] text-[#F8FAFC] lg:flex-row">
      {/* Left Navigation Cockpit */}
      <aside className="flex h-[54vh] w-full flex-col border-b border-slate-800 bg-[#0F172A] lg:h-full lg:w-[440px] lg:shrink-0 lg:border-b-0 lg:border-r">
        {/* Top Brand Header */}
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-400 text-[#0F172A]">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-extrabold tracking-tight text-beacon">
                Hariat Wayfinder
              </h1>
              <p className="text-[10px] text-slate-400">
                {health
                  ? `${health.llm.mode === "live_llm" ? `Live LLM (${health.llm.model})` : "Deterministic mode (no live LLM)"} · ${health.maps.provider}`
                  : "Connecting..."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setVisionOpen(true)}
              title="Scan a parking sign or road notice (Gemini Vision)"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#1E293B] px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-400/60"
            >
              <Camera className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden sm:inline">Scan</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMemoryOpen(true);
                void refreshUserData();
              }}
              title="Memory and privacy controls"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#1E293B] px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-emerald-400/60"
            >
              <Shield className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Memory</span>
            </button>
            <button
              type="button"
              onClick={() => void openEvals()}
              title="AI evaluation suite and security logs"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#1E293B] px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-400/60"
            >
              <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden sm:inline">Evals</span>
            </button>
          </div>
        </header>

        {/* Scrollable Cockpit Content */}
        <div className="cockpit-scroll flex-1 space-y-4 overflow-y-auto p-4">
          {/* Location Bar */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#1E293B]/60 px-3 py-2">
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400">
                Starting from ({locationStatus === "granted" ? "live GPS" : "fallback origin"})
              </div>
              <select
                value={originLabel}
                onChange={(e) => {
                  const chosen = FALLBACK_ORIGINS.find((f) => f.label === e.target.value);
                  if (chosen) {
                    setOrigin(chosen.coords);
                    setOriginLabel(chosen.label);
                  }
                }}
                className="w-full truncate bg-transparent text-xs font-semibold text-beacon focus:outline-none"
              >
                {locationStatus === "granted" && (
                  <option value="Current GPS Location" className="bg-[#0F172A]">
                    Current GPS Location
                  </option>
                )}
                {FALLBACK_ORIGINS.map((f) => (
                  <option key={f.label} value={f.label} className="bg-[#0F172A]">
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={requestLocation}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-[#0F172A] px-2 py-1 text-[11px] font-medium text-sky-300 hover:border-sky-400"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              Use GPS
            </button>
          </div>
          {locationStatus === "denied" && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
              Location permission declined — using fallback origin ({originLabel}). You can switch
              it anytime above.
            </div>
          )}

          {/* Mode Toggle: AI Planner vs Conventional Fallback */}
          <div className="flex items-center gap-2 rounded-lg bg-[#1E293B]/70 p-1 text-xs">
            <button
              type="button"
              onClick={() => setFallbackMode(false)}
              className={`flex-1 rounded-md px-2.5 py-1.5 font-medium transition ${
                !fallbackMode ? "bg-sky-400 font-semibold text-[#0F172A]" : "text-slate-300"
              }`}
            >
              AI trip planner
            </button>
            <button
              type="button"
              onClick={() => setFallbackMode(true)}
              className={`flex-1 rounded-md px-2.5 py-1.5 font-medium transition ${
                fallbackMode ? "bg-amber-400 font-semibold text-[#0F172A]" : "text-slate-300"
              }`}
            >
              Manual fallback
            </button>
          </div>

          {/* AI Composer */}
          {!fallbackMode ? (
            <div className="space-y-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runPlan(query);
                }}
                className="relative"
              >
                <textarea
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  rows={3}
                  placeholder="Try: Take me to the Avalon Mall, stop for fuel, find a quiet coffee shop with accessible parking, and arrive before 4:30 pm."
                  className="w-full resize-none rounded-xl border border-slate-700 bg-[#1E293B] p-3 pr-20 text-sm text-beacon placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/20"
                />
                <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                  {voice.speaking && (
                    <button
                      type="button"
                      onClick={voice.stopSpeaking}
                      title="Stop voice output"
                      className="rounded-lg bg-amber-500/20 p-2 text-amber-300"
                    >
                      <VolumeX className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={voice.toggleListening}
                    title={voice.supported ? "Voice input (barge-in enabled)" : "Voice unavailable"}
                    className={`rounded-lg p-2 transition ${
                      voice.listening
                        ? "bg-rose-500 text-white"
                        : "bg-slate-700/80 text-slate-200 hover:bg-slate-600"
                    }`}
                  >
                    {voice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>
                  <button
                    type="submit"
                    disabled={planning || !query.trim()}
                    className="rounded-lg bg-sky-400 p-2 text-[#0F172A] transition hover:bg-sky-300 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </form>

              {voice.voiceError && (
                <p className="text-[11px] text-amber-300">{voice.voiceError}</p>
              )}

              {/* Quick Acceptance Scenario Chips */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_SCENARIOS.map((sc) => (
                  <button
                    key={sc.label}
                    type="button"
                    disabled={planning}
                    onClick={() => {
                      setQuery(sc.query);
                      void runPlan(sc.query, sc.opts);
                    }}
                    className="rounded-full border border-slate-700/80 bg-[#1E293B]/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-sky-400/70 hover:text-beacon disabled:opacity-50"
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-slate-500">
                Driving safety note: avoid typing while operating a vehicle. Voice mode always
                requires explicit confirmation before changing an active route.
              </p>
            </div>
          ) : (
            /* Conventional Non-AI Fallback Form */
            <form
              onSubmit={handleManualSubmit}
              className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5"
            >
              <div className="flex items-start gap-2">
                <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <h3 className="text-xs font-bold text-amber-200">
                    Conventional address entry (AI bypassed)
                  </h3>
                  <p className="text-[11px] text-amber-100/85">
                    {fallbackBanner ??
                      "Direct geocoding and routing without requiring the AI orchestrator."}
                  </p>
                </div>
              </div>
              <input
                value={manualDest}
                onChange={(e) => setManualDest(e.target.value)}
                placeholder="Destination (e.g., Avalon Mall)"
                className="w-full rounded-lg border border-slate-700 bg-[#0F172A] px-3 py-2 text-xs text-beacon placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <input
                value={manualStop}
                onChange={(e) => setManualStop(e.target.value)}
                placeholder="Optional stop (e.g., Irving Oil Kenmount)"
                className="w-full rounded-lg border border-slate-700 bg-[#0F172A] px-3 py-2 text-xs text-beacon placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={planning || !manualDest.trim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-[#0F172A] hover:bg-amber-300 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {planning ? "Calculating..." : "Calculate direct route"}
              </button>
            </form>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {planning && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-3 text-xs text-sky-200">
              Running tool-verified trip planner, constraint solver, and ETA range model...
            </div>
          )}

          {/* Disambiguation Card */}
          {orchestratorRes?.status === "clarification_needed" && (
            <ClarificationCard
              clarification={orchestratorRes.clarification}
              disabled={planning}
              onSelectCandidate={(place) => {
                void runPlan(orchestratorRes.clarification.originalQuery, {
                  selectedCandidatePlace: place,
                });
              }}
            />
          )}

          {/* Proposal / Constraint Conflict Card */}
          {proposal && (
            <TripProposalCard
              proposal={proposal}
              selectedOptionId={selectedOptionId}
              onSelectOption={setSelectedOptionId}
              onConfirm={() => void handleConfirmProposal(proposal)}
              onDiscard={() => void handleDiscardProposal(proposal)}
              onApplyAlternative={(alt) => void handleApplyAlternative(alt)}
              confirming={confirming}
              conflictBanner={
                orchestratorRes?.status === "constraint_conflict"
                  ? orchestratorRes.conflictMessage
                  : null
              }
            />
          )}

          {/* Active Navigation HUD */}
          {activeTrip && !proposal && (
            <LiveNavHud
              trip={activeTrip}
              playing={playing}
              progressPct={progressPct}
              offRouteDistanceMeters={offRouteDist}
              disruption={disruption}
              busy={hudBusy}
              onTogglePlay={() => setPlaying((p) => !p)}
              onSimulateOffRoute={() => void handleSimulateOffRoute()}
              onSimulateDisruption={(type) => void handleSimulateDisruption(type)}
              onAcceptDisruption={handleAcceptDisruption}
              onDismissDisruption={() => setDisruption(null)}
              onEndTrip={() => void handleEndTrip()}
            />
          )}

          {/* Agent Trace & Security Alert Inspector */}
          <AgentTracePanel trace={trace} meta={meta} securityAlerts={securityAlerts} />
        </div>
      </aside>

      {/* Main Live Map Viewport */}
      <main className="relative h-[46vh] flex-1 lg:h-full">
        <MapCanvas
          origin={origin}
          activeOption={mapActiveOption}
          alternativeOptions={mapAlts}
          clarificationCandidates={clarificationCandidates}
          livePosition={livePos}
          offRouteDistanceMeters={offRouteDist}
          disruption={disruption}
        />

        {/* Compact Top-Right Status Pill on Map */}
        <div className="pointer-events-none absolute right-3 top-3 flex flex-wrap justify-end gap-2">
          {health?.dbMode && (
            <span className="rounded-lg border border-slate-700/70 bg-[#0F172A]/85 px-2.5 py-1 font-mono text-[11px] text-slate-200 backdrop-blur">
              DB: {health.dbMode}
            </span>
          )}
          <span className="rounded-lg border border-slate-700/70 bg-[#0F172A]/85 px-2.5 py-1 text-[11px] text-amber-200 backdrop-blur">
            ETA model: simulated prototype
          </span>
        </div>
      </main>

      {/* Drawers & Vision Scanner */}
      <MemoryPrivacyDrawer
        open={memoryOpen}
        preferences={preferences}
        history={history}
        trips={savedTrips}
        notes={notes}
        retentionDays={retentionDays}
        onClose={() => setMemoryOpen(false)}
        onSavePref={async (k, v, n, a) => {
          await api.upsertPreference(k, v, n, a);
          await refreshUserData();
        }}
        onDeletePref={async (k) => {
          await api.deletePreference(k);
          await refreshUserData();
        }}
        onDeleteHistoryItem={async (id) => {
          await api.deleteHistoryItem(id);
          await refreshUserData();
        }}
        onClearHistory={async () => {
          await api.clearHistory();
          await refreshUserData();
        }}
        onSelectHistoryDestination={(item) => {
          setMemoryOpen(false);
          setQuery(`Take me to ${item.label}`);
          void runPlan(`Take me to ${item.label}`);
        }}
        onLoadTrip={(trip) => {
          setMemoryOpen(false);
          setActiveTrip(trip);
          setOrchestratorRes(null);
          setDisruption(null);
        }}
        onDeleteTrip={async (id) => {
          await api.deleteTrip(id);
          if (activeTrip?.id === id) setActiveTrip(null);
          await refreshUserData();
        }}
        onCreateNote={async (kw, title, content) => {
          await api.createNote({ placeKeyword: kw, title, content });
          await refreshUserData();
        }}
        onDeleteNote={async (id) => {
          await api.deleteNote(id);
          await refreshUserData();
        }}
      />

      <VisionSceneModal
        open={visionOpen}
        onClose={() => setVisionOpen(false)}
        onSaveAdvisoryNote={async (title, kw, content) => {
          await api.createNote({ placeKeyword: kw, title, content });
          await refreshUserData();
        }}
      />

      <EvalSecurityDrawer
        open={evalOpen}
        runs={evalRuns}
        running={evalRunning}
        securityEvents={securityEvents}
        onClose={() => setEvalOpen(false)}
        onRunSuite={() => void runEvalSuite()}
      />
    </div>
  );
}
