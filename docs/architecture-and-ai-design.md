# Architecture and AI Design Note (Deliverable #5)

## 1. System Architecture & Trust Boundaries

```mermaid
flowchart TB
    subgraph Client["Untrusted Client (React + MapLibre GL)"]
        UI["Navigation Cockpit"]
        Voice["Web Speech STT/TTS\n(Barge-in + Safety Gate)"]
        Manual["Conventional Address Form\n(10s AI Timeout Fallback)"]
    end

    subgraph Boundary["Server-Side Trust Boundary (Node.js + Express + Zod)"]
        Auth["Session Token Hashing (SHA-256)\nRate Limiting • Helmet • Idempotency-Key"]
        Guard["Prompt-Injection Guard\n(&lt;untrusted_data&gt; + Pattern Sanitizer + Tool Allow-List)"]
        Orch["Agentic Trip Orchestrator\n(Prompt v1.0.0 • 10s Timeout • Bounded Steps)"]
        Tools["8 Allow-Listed Tools\n(Zod Argument Validation • Gated save_trip)"]
        Det["Deterministic Core (Zero LLM Math)\n• Constraint Solver & Multi-Objective Scorer\n• Predictive ETA Range (Simulated Profile)\n• Off-Route Geometry & Disruption Simulator"]
        Redact["PII & Coordinate Redactor"]
    end

    subgraph Adapters["Pluggable External Adapters"]
        LLM["LLMProviderAdapter\nGemini Free | OpenAI-Compatible (Groq/Ollama) | Deterministic"]
        Maps["MapsProviderAdapter\nOSM Live (Photon → Nominatim + OSRM) | Google Routes v2 | Fixture"]
    end

    subgraph Storage["PostgreSQL (Parameterized SQL Only)"]
        DB[("users • sessions • user_preferences\ntrips • trip_stops • address_history\nidempotency_keys • evaluation_runs • evaluation_events")]
    end

    UI & Voice & Manual -->|REST /api/v1/*| Auth
    Auth --> Orch & Det
    Orch <--> Guard
    Orch <--> LLM
    Orch --> Tools
    Tools --> Det & Maps & DB
    Guard -->|Sanitizes POI text| Maps
    Orch --> Redact --> DB
```

### Key Architectural Principle: **Propose vs. Execute**
- **The LLM proposes structured intent** (`TripIntent`). It **never** computes ETAs, distance math, stop-order checks, fuel estimates, or SQL queries, and it **never** invents coordinates or directly writes to the database.
- **Deterministic server-side services validate and execute.** `constraintSolver.ts`, `predictiveEta.ts`, `navigationService.ts`, and `MapsProviderAdapter` own all numerical and geographic truth.
- **Proposal-then-Commit Gate:** Every AI route (and mid-trip edit) produces a short-lived `TripProposal` (15-min TTL, scoped to `userId`). Persistence happens **only** after explicit `POST /api/v1/ai/confirm` with `confirmed: true` and an `Idempotency-Key`.

---

## 2. Model & Provider Abstraction

| Provider | Env Setting | Model / Mechanism | Cost Profile | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Google Gemini Free Tier** | `LLM_PROVIDER=gemini` | `gemini-3.5-flash-lite` (structured JSON schema + multimodal `inline_data`, `temperature: 0.1`) | $0 free tier (paid ref: ~$0.075/1M in, $0.30/1M out) | Recommended live demo model |
| **OpenAI-Compatible** | `LLM_PROVIDER=openai-compatible` | Groq (`llama-3.3-70b-versatile`), OpenRouter, OpenAI, or local Ollama | $0 free tier / local | Single adapter via `LLM_BASE_URL` |
| **Deterministic Planner** | `LLM_PROVIDER=deterministic` | Transparent rule-based NLP parser (`rule-planner-v1`) | $0, <5ms | CI/offline & timeout fallback; visibly badged in UI |

Every call is wrapped in `parseIntentWithTimeout()` using `AbortController` enforcing the **10,000 ms (`AI_TIMEOUT_MS`) ceiling**. On timeout, the backend returns `status: "fallback_required"` with `preservedQuery` so the UI immediately offers conventional address entry without losing the user's destination.

---

## 3. Prompt Strategy & Versioning

- Versioned in `backend/src/ai/prompts/v1_trip_planner.ts` (`PROMPT_VERSION = "trip-planner-v1.0.0"`).
- Recorded on every `AgentTraceStep` meta payload and every row in `evaluation_runs` so regressions can be traced back to exact prompt revisions.
- Core instructions enforce: strict grounding, disambiguation on generic destinations (`destinationIsAmbiguous = true`), separation of hard (`must`) vs soft (`prefer`) constraints, `<untrusted_data>` isolation, and strict JSON output.

---

## 4. Structured Schemas (`shared/src/schemas.ts`)

Shared Zod schemas act as the single contract across frontend, backend, tools, and evals:
- `VerifiedPlaceSchema`: forces `verified: z.literal(true)`, `sourceProvider`, `externalPlaceId`, `accessibilityStatus`, and `sanitizedDescription`.
- `TripIntentSchema`: captures `destinationQuery`, `destinationIsAmbiguous`, `requestedStops[]`, `constraints` (deadline, stopOrderRules, maxDetour, accessibility, fuelType, avoidTolls), `objective`, and `isModification`.
- `OrchestratorResponseSchema`: strict discriminated union on `status` (`clarification_needed` | `proposal_ready` | `constraint_conflict` | `fallback_required`).

---

## 5. Allow-Listed Tool Registry (`backend/src/ai/tools/registry.ts`)

| Tool | Purpose | Validation & Guardrails | Side Effect |
| :--- | :--- | :--- | :--- |
| `geocode_place` | Resolve landmark/address to verified coords | Zod bounds + Photon→Nominatim failover | Read-only |
| `search_nearby_places` | Corridor POI discovery (fuel/EV/coffee/pharmacy) | Every description sanitized by `promptGuard` | Read-only |
| `compute_route` | Road polyline, legs, distance, duration | 2–10 waypoints max; OSRM/Google/Fixture | Read-only |
| `estimate_stop_duration` | Category dwell-time estimation | Bounded `1..180` min integer | Read-only |
| `evaluate_constraints` | Hard/soft solver + conflict alternatives | 100% deterministic TypeScript | Read-only |
| `get_user_preferences` | Selective active memory retrieval | Scoped strictly to server-verified `userId` | Read-only |
| `retrieve_local_knowledge` | Cited, fresh local notes & user travel tips (RAG) | 180-day staleness abstention + `promptGuard` sanitization | Read-only |
| `save_trip` | Persist confirmed trip into PostgreSQL | Requires `userConfirmed: true` + `proposalId` | Gated write |

---

## 6. Latency & Cost Observations

- **Deterministic Mode + Fixture Maps (CI/Eval):** ~25–35 ms average per scenario, **$0.000000** cost.
- **Live OpenStreetMap Stack (`osm_live`):** Photon geocoding typically ~250–600 ms; Nominatim bounded `amenity=` POI search ~250–700 ms; OSRM routing typically ~300–900 ms.
- **Live Gemini `gemini-3.5-flash-lite` + Live OSM (Measured):** Typical end-to-end trip planning **1.0 s – 2.8 s** (4.8 s cold start), **~385 input / ~216 output tokens**, **~$0.000094** reference cost per request — comfortably inside the 10-second timeout target.

---

## 7. Known Weaknesses & Honest Limitations

1. **No Live Traffic Feed in Default OSM Stack:** Predictive ETA uses OSRM base geometry plus a **reproducible simulated time-of-day variance profile** (`trafficProfile.json`). Real traffic-aware routing requires enabling `MAPS_PROVIDER=google` with a billed Google Maps Routes API key.
2. **Sparse OSM Accessibility Tags:** Many real-world OpenStreetMap POIs lack `wheelchair=yes|no`, so the solver accurately surfaces them as `unverified` rather than falsely claiming accessibility.
3. **Simulated Disruptions:** Road closure, weather, and charger-outage alerts are simulated triggers tagged `sourceLabel: "simulated"` rather than live municipal/Environment Canada feeds.
4. **Voice Mode Browser Dependence:** Web Speech API (`SpeechRecognition`) works best in Chromium browsers; unsupported browsers gracefully display a touch/text alternative.
5. **Single-Process Proposal Cache:** Pending 15-minute `TripProposal` entries live in memory (`Map`). Multi-instance horizontal scaling would move pending proposals to PostgreSQL or Redis.
6. **Vision & Local Knowledge Boundaries:** Multimodal sign interpretation (`POST /api/v1/ai/vision`) is always flagged as uncertain (`overridesOfficialRules: false`) and requires confirmation; RAG local knowledge (`retrieve_local_knowledge`) intentionally abstains when evidence is missing or older than 180 days.
