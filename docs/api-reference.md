# REST API Reference

Base URL: `http://localhost:4000/api/v1`

## Authentication & Idempotency
- Every endpoint except `/health` uses `X-Session-Token` (opaque 32-byte token stored SHA-256 hashed in PostgreSQL `sessions`). If omitted, a scoped guest session is automatically created and returned in the `X-Session-Token` response header.
- Mutating endpoints (`POST /ai/confirm`, `POST /trips/manual`) honor `Idempotency-Key` scoped to `user_id` and replay cached responses with `X-Idempotent-Replay: true`.

---

### `GET /health`
Returns DB mode (`postgres` | `pglite-local`), active LLM provider/mode, Maps provider, prompt version, and timeout ceiling.

### `POST /session`
Creates or restores a scoped user session.
```json
{ "displayName": "Alex" }
```

### `POST /ai/plan`
Runs the agentic trip orchestrator (prompt guard → LLM/deterministic intent parser → preference memory retrieval → verified geocoding/POI search → deterministic constraint solver & predictive ETA range).
```json
{
  "query": "Take me to the Avalon Mall, stop for fuel, find a quiet coffee shop with accessible parking, and arrive before 4:30 pm.",
  "origin": { "lat": 47.5615, "lng": -52.7126 },
  "originLabel": "Downtown St. John's",
  "simulateInjection": false,
  "simulateToolFailure": false,
  "simulateTimeout": false
}
```
Returns discriminated union on `status`: `clarification_needed` | `proposal_ready` | `constraint_conflict` | `fallback_required`.

### `POST /ai/confirm` *(supports `Idempotency-Key`)*
Commits or discards a pending `proposalId` (must belong to the authenticated session user).
```json
{ "proposalId": "<uuid>", "confirmed": true, "selectedOptionId": "opt-accessible" }
```

### `GET /places/search?q=Avalon+Mall&lat=47.5615&lng=-52.7126`
Direct non-AI geocoding lookup used by the conventional fallback form.

### `POST /trips/manual` *(supports `Idempotency-Key`)*
Direct non-AI multi-stop routing and persistence fallback.
```json
{
  "origin": { "lat": 47.5615, "lng": -52.7126 },
  "destinationQuery": "Avalon Mall",
  "waypointQueries": ["Irving Oil Kenmount"]
}
```

### `GET /trips`, `GET /trips/:id`, `DELETE /trips/:id`
List, inspect, or delete confirmed trips (`DELETE` cascades to `trip_stops`).

### `POST /trips/:id/live-location`
Checks perpendicular distance against the active polyline (`OFF_ROUTE_THRESHOLD_METERS=120`). If off-route, recalculates the route from live coordinates and refreshes Predictive ETA.
```json
{ "coords": { "lat": 47.5658, "lng": -52.7310 }, "observedPaceRatio": 1.15 }
```

### `POST /trips/:id/disruption`
Evaluates a clearly labeled simulated disruption (`road_closure` | `severe_weather` | `fuel_outage`) and returns a detour recommendation with `sourceLabel: "simulated"`.

### `GET /preferences`, `PUT /preferences/:key`, `DELETE /preferences/:key`
Manage explicit long-term user preferences (`avoid_tolls`, `accessibility_required`, `fuel_type`, `optimization_priority`).

### `GET /history`, `DELETE /history/:id`, `DELETE /history`
Inspect, delete an individual destination, or wipe all stored address history.

### `GET /evals/runs`, `POST /evals/run`
View historical evaluation suite metrics + redacted security events, or trigger a fresh 18-case evaluation run stored in PostgreSQL.

### `POST /ai/vision`
Analyzes a parking sign, road notice, or entrance photo via Gemini Vision (`inline_data`). Always returns `requiresConfirmation: true`, `overridesOfficialRules: false`, an explicit uncertainty notice, and sanitized extracted fields.

### `GET /notes`, `POST /notes`, `DELETE /notes/:id`
Manage user-provided local travel notes used by the RAG retrieval layer (`retrieve_local_knowledge`). Content is sanitized against prompt injection on both write and retrieval.
