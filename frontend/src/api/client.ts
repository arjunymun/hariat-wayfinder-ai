import type {
  AppliedPreference,
  Coordinates,
  DisruptionEvent,
  DisruptionType,
  EvalRunSummary,
  HistoryItem,
  OrchestratorResponse,
  PredictiveEta,
  RouteOption,
  SecurityAlert,
  UserPreference,
  UserTravelNote,
  VerifiedPlace,
  VisionAnalysisResult,
} from "@hariat/shared";

const TOKEN_STORAGE_KEY = "hariat_wayfinder_session_token";

export interface HealthInfo {
  status: string;
  dbMode: string;
  llm: { provider: string; model: string; mode: "live_llm" | "deterministic_fallback" };
  maps: { provider: string };
  promptVersion: string;
  aiTimeoutMs: number;
  toolsCount: number;
}

export interface StoredTrip {
  id: string;
  userId: string;
  status: string;
  title: string;
  origin: VerifiedPlace;
  destination: VerifiedPlace;
  objective: string;
  routeOption: RouteOption;
  etaPrediction: PredictiveEta;
  appliedPreferences: AppliedPreference[];
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore private-mode storage errors
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  const token = getToken();
  if (token) headers["X-Session-Token"] = token;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const res = await fetch(`/api/v1${path}`, { ...options, headers });
  const newToken = res.headers.get("X-Session-Token");
  if (newToken) saveToken(newToken);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => apiFetch<HealthInfo>("/health"),

  initSession: async () => {
    const res = await apiFetch<{ token: string; userId: string; sessionId: string; displayName: string }>(
      "/session",
      { method: "POST", body: JSON.stringify({}) },
    );
    saveToken(res.token);
    return res;
  },

  planTrip: (body: {
    query: string;
    origin: Coordinates;
    originLabel?: string;
    activeTripId?: string | null;
    selectedCandidatePlace?: VerifiedPlace | null;
    dropCategories?: string[];
    overrideDeadlineMinutes?: number;
    overrideDwellMinutes?: number;
    simulateTimeout?: boolean;
    simulateToolFailure?: boolean;
    simulateInjection?: boolean;
    simulateMalformedToolOutput?: boolean;
    simulatePoisonedRag?: boolean;
  }) =>
    apiFetch<OrchestratorResponse>("/ai/plan", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  confirmProposal: (body: { proposalId: string; confirmed: boolean; selectedOptionId?: string }) =>
    apiFetch<{ status: string; trip?: StoredTrip }>("/ai/confirm", {
      method: "POST",
      body: JSON.stringify(body),
      idempotencyKey: crypto.randomUUID(),
    }),

  searchPlaces: (q: string, near?: Coordinates) => {
    const params = new URLSearchParams({ q });
    if (near) {
      params.set("lat", String(near.lat));
      params.set("lng", String(near.lng));
    }
    return apiFetch<{ query: string; provider: string; places: VerifiedPlace[] }>(
      `/places/search?${params.toString()}`,
    );
  },

  createManualTrip: (body: {
    origin: Coordinates;
    originLabel?: string;
    destinationQuery: string;
    waypointQueries?: string[];
  }) =>
    apiFetch<{ status: string; trip: StoredTrip }>("/trips/manual", {
      method: "POST",
      body: JSON.stringify(body),
      idempotencyKey: crypto.randomUUID(),
    }),

  listTrips: () => apiFetch<{ trips: StoredTrip[] }>("/trips"),
  deleteTrip: (id: string) => apiFetch<{ deleted: boolean }>(`/trips/${id}`, { method: "DELETE" }),

  sendLiveLocation: (tripId: string, coords: Coordinates, observedPaceRatio?: number) =>
    apiFetch<{
      offRoute: boolean;
      recalculated: boolean;
      distanceFromRouteMeters: number;
      thresholdMeters: number;
      etaPrediction: PredictiveEta;
      trip: StoredTrip;
    }>(`/trips/${tripId}/live-location`, {
      method: "POST",
      body: JSON.stringify({ coords, observedPaceRatio }),
    }),

  simulateDisruption: (tripId: string, type: DisruptionType) =>
    apiFetch<{ disruption: DisruptionEvent }>(`/trips/${tripId}/disruption`, {
      method: "POST",
      body: JSON.stringify({ type }),
    }),

  listPreferences: () => apiFetch<{ preferences: UserPreference[] }>("/preferences"),
  upsertPreference: (key: string, value: unknown, sourceNote?: string, isActive = true) =>
    apiFetch<{ preference: UserPreference }>(`/preferences/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify({ value, sourceNote, isActive }),
    }),
  deletePreference: (key: string) =>
    apiFetch<{ deleted: boolean }>(`/preferences/${encodeURIComponent(key)}`, {
      method: "DELETE",
    }),

  listHistory: () => apiFetch<{ history: HistoryItem[]; retentionDays: number }>("/history"),
  deleteHistoryItem: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/history/${id}`, { method: "DELETE" }),
  clearHistory: () => apiFetch<{ deletedCount: number }>("/history", { method: "DELETE" }),

  getEvalRuns: () =>
    apiFetch<{
      runs: EvalRunSummary[];
      recentSecurityEvents: Array<{
        id: string;
        eventType: string;
        severity: string;
        payload: Record<string, unknown>;
        createdAt: string;
      }>;
    }>("/evals/runs"),
  runEvals: () => apiFetch<{ run: EvalRunSummary }>("/evals/run", { method: "POST" }),

  analyzeScene: (body: {
    imageBase64: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    contextHint?: string;
  }) =>
    apiFetch<{ analysis: VisionAnalysisResult }>("/ai/vision", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  listNotes: () => apiFetch<{ notes: UserTravelNote[] }>("/notes"),
  createNote: (body: { placeKeyword: string; title: string; content: string }) =>
    apiFetch<{ note: UserTravelNote; securityAlert: SecurityAlert | null }>("/notes", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteNote: (id: string) => apiFetch<{ deleted: boolean }>(`/notes/${id}`, { method: "DELETE" }),
};
