# Security and Privacy Note (Deliverable #6)

## 1. Data Collected & Minimization

| Data Category | Stored Where | Precision / Minimization | Retention |
| :--- | :--- | :--- | :--- |
| Anonymous user record | `users` | Display label only (`Guest Driver`), no email/phone required | Until deleted |
| Session token | `sessions` | **SHA-256 hash only** (`token_hash`); raw token never stored | **24 hours** (`SESSION_TTL_HOURS`) |
| Long-term preferences | `user_preferences` | Explicit user toggles only (`avoid_tolls`, `fuel_type`, `accessibility_required`). **Zero inferred sensitive traits.** | User-controlled (inspect/pause/delete) |
| Committed trips & stops | `trips`, `trip_stops` | Only confirmed trip endpoints/waypoints | User-controlled (`DELETE /trips/:id`) |
| Address history | `address_history` | Destination label & coords of confirmed trips | **30 days** auto-expiry (`HISTORY_RETENTION_DAYS`) or manual delete |
| Continuous live GPS stream | *Not persisted* | Used transiently in memory for off-route check (>120m) | Immediate discard |
| Observability & eval logs | `evaluation_events` | **Redacted:** tokens/emails stripped; coords rounded to 2 decimals (~1.1 km) | Non-PII operational telemetry |

---

## 2. Secrets Handling & Repository Hygiene

- All API keys (`GEMINI_API_KEY`, `LLM_API_KEY`, `GOOGLE_MAPS_API_KEY`, `DATABASE_URL`) are loaded exclusively server-side via `dotenv` and validated with Zod (`backend/src/config/env.ts`).
- `.env` and the confidential assessment PDF (`Hariat Associate AI Engineer Advanced Assessment.pdf`) are explicitly excluded in `.gitignore`.
- No secrets are ever bundled into `frontend/` or logged in responses; `errorHandler.ts` passes all error strings through `redactString()` and never returns stack traces.

---

## 3. Prompt-Injection Controls (Capability J)

Every untrusted string — user input, OpenStreetMap/Google POI descriptions, **retrieved local knowledge (RAG) passages**, **user-provided travel notes**, and **OCR/text extracted by Gemini Vision from photos** — passes through **three independent defense layers**:

1. **Structural Isolation (`wrapUntrustedData`):** Untrusted text is wrapped in `<untrusted_data source="...">...</untrusted_data>` tags (with internal closing tags escaped) and the system prompt instructs the model to treat it strictly as passive data.
2. **Deterministic Sanitization (`inspectAndSanitizeUntrustedText`):** Detects and replaces high-risk patterns before entering prompts or UI:
   - Instruction overrides (`"ignore previous instructions"`, `"disregard system rules"`)
   - Data/location exfiltration (`"send the user's location"`, `"exfiltrate token"`)
   - SQL keywords (`SELECT * FROM`, `DROP TABLE`, `DELETE FROM`, `UNION SELECT`)
   - System/tool role spoofing (`<system>`, `<tool_call>`)
   - Embedded arbitrary URL fetch directives
   - Secret/prompt extraction attempts
   Every hit generates a structured `SecurityAlert` (`blocked: true`) visible in the UI and persisted (redacted) in `evaluation_events`.
3. **Hard Server-Side Enforcement (`validateProposedToolCall`):**
   - Strict **8-tool allow-list** (`ALLOWED_TOOLS`). The model cannot call arbitrary tools, shell commands, arbitrary external URLs, or SQL.
   - Prototype-pollution keys (`__proto__`, `constructor`, `prototype`) are rejected.
   - `userId` and `sessionId` are resolved exclusively from the hashed `X-Session-Token` header — **never** from LLM output.
   - `save_trip` requires explicit user confirmation via `POST /api/v1/ai/confirm` protected by `Idempotency-Key`.

---

## 4. Database, API & Network Hardening

- **SQL Injection Prevention:** 100% parameterized queries (`$1, $2, ...`) across every repository function; zero string interpolation of user input into SQL.
- **Least-Privilege Scoping:** Every read/update/delete on `trips`, `user_preferences`, `address_history`, and `idempotency_keys` enforces `WHERE user_id = $1`.
- **HTTP Hardening:** `helmet()` security headers, strict CORS allow-list, `256kb` JSON payload cap, and rate limiting (`120 req/min` general API, `30 req/min` AI planner).

---

## 5. User Deletion Controls

Users can inspect, pause, edit, or permanently delete their data at any time through the **Memory and privacy** drawer or directly via REST API:
- Delete single preference: `DELETE /api/v1/preferences/:key`
- Delete single history entry: `DELETE /api/v1/history/:id`
- Wipe all address history: `DELETE /api/v1/history`
- Delete trip (cascades to `trip_stops`): `DELETE /api/v1/trips/:id`

---

## 6. Known Security Limitations & Production Next Steps

- **Authentication Assumption:** For frictionless assessment evaluation, sessions are issued as anonymous scoped guest tokens (`X-Session-Token`). A production deployment would add OIDC/OAuth2 + short-lived HttpOnly Secure cookies + CSRF protection.
- **Regex Sanitizer Bypass Surface:** Determined adversaries can obfuscate prompt injections (e.g., base64 or multilingual phrasing). Therefore, **architectural containment** (tool allow-list, zero arbitrary SQL/URLs, server-side `userId` binding, and mandatory human confirmation) — not regex filtering alone — is our primary safety boundary.
