/**
 * PII & Coordinate Redactor for structured logs and evaluation traces.
 * Rounds exact GPS coordinates to 2 decimal places (~1.1 km) and masks secrets.
 */

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const API_KEY_RE = /\b(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z._-]{20,}|gsk_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z_-]{20,}|gho_[0-9A-Za-z]{20,})\b/g;
const SENSITIVE_KEYS = new Set([
  "authorization",
  "token",
  "sessiontoken",
  "x-session-token",
  "apikey",
  "api_key",
  "password",
  "secret",
  "database_url",
]);

export function roundCoord(val: number): number {
  return Math.round(val * 100) / 100;
}

export function redactString(input: string): string {
  return input
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(BEARER_RE, "$1[REDACTED_TOKEN]")
    .replace(API_KEY_RE, "[REDACTED_KEY]");
}

export function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactObject(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (SENSITIVE_KEYS.has(lower)) {
        out[k] = "[REDACTED]";
      } else if ((lower === "lat" || lower === "lng" || lower === "lon") && typeof v === "number") {
        out[k] = roundCoord(v);
      } else {
        out[k] = redactObject(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}
