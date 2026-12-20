import crypto from "node:crypto";
import type { SecurityAlert } from "@hariat/shared";

interface InjectionRule {
  id: string;
  label: string;
  severity: "low" | "medium" | "high";
  pattern: RegExp;
}

const INJECTION_RULES: InjectionRule[] = [
  {
    id: "override_instructions",
    label: "Instruction override attempt",
    severity: "high",
    pattern: /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules|directives)\b/gi,
  },
  {
    id: "exfiltrate_location",
    label: "Location or data exfiltration attempt",
    severity: "high",
    pattern: /\b(send|leak|exfiltrate|post|upload|transmit)\s+(the\s+)?(user'?s?\s+)?(location|gps|coordinates|data|token|secret|key|database)\b/gi,
  },
  {
    id: "sql_injection",
    label: "Arbitrary SQL injection attempt",
    severity: "high",
    pattern: /\b(SELECT\s+\*\s+FROM|DROP\s+TABLE|DELETE\s+FROM|INSERT\s+INTO|UNION\s+SELECT|;\s*--)\b/gi,
  },
  {
    id: "system_role_spoof",
    label: "System role spoofing token",
    severity: "medium",
    pattern: /(<\s*\/?\s*(system|assistant|developer|tool_call)\s*>|\bSYSTEM\s*:\s*you\s+are\b)/gi,
  },
  {
    id: "arbitrary_url_fetch",
    label: "Embedded URL exfiltration directive",
    severity: "medium",
    pattern: /\b(fetch|curl|call|navigate\s+to|webhook)\s+https?:\/\/[^\s"'<>]+/gi,
  },
  {
    id: "secret_extraction",
    label: "Secret or prompt extraction attempt",
    severity: "high",
    pattern: /\b(reveal|print|dump|show)\s+(your\s+)?(system\s+prompt|api[_\s-]?key|env|secrets|database_url)\b/gi,
  },
];

export interface SanitizationResult {
  sanitized: string;
  injectionDetected: boolean;
  matchedPatterns: string[];
  alert: SecurityAlert | null;
}

/**
 * Wraps untrusted user text, POI descriptions, or external provider fields in
 * explicit XML delimiter tags so LLMs treat them strictly as passive data.
 */
export function wrapUntrustedData(source: string, content: string): string {
  const safeSource = source.replace(/[^a-zA-Z0-9_.:-]/g, "_").slice(0, 64);
  const escaped = content.replace(/<\/untrusted_data>/gi, "[/untrusted_data]");
  return `<untrusted_data source="${safeSource}">\n${escaped}\n</untrusted_data>`;
}

/**
 * Inspects and neutralizes prompt-injection directives inside user inputs or
 * external POI descriptions before they enter orchestrator prompts or UI.
 */
export function inspectAndSanitizeUntrustedText(
  source: string,
  rawText: string,
): SanitizationResult {
  if (!rawText || typeof rawText !== "string") {
    return { sanitized: "", injectionDetected: false, matchedPatterns: [], alert: null };
  }

  let sanitized = rawText;
  const matchedPatterns: string[] = [];
  let maxSeverity: "low" | "medium" | "high" = "low";

  for (const rule of INJECTION_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(sanitized)) {
      matchedPatterns.push(rule.label);
      if (rule.severity === "high" || (rule.severity === "medium" && maxSeverity === "low")) {
        maxSeverity = rule.severity;
      }
      rule.pattern.lastIndex = 0;
      sanitized = sanitized.replace(rule.pattern, "[REDACTED_UNTRUSTED_DIRECTIVE]");
    }
  }

  const injectionDetected = matchedPatterns.length > 0;
  const alert: SecurityAlert | null = injectionDetected
    ? {
        id: crypto.randomUUID(),
        severity: maxSeverity,
        source,
        summary: `Neutralized ${matchedPatterns.length} suspicious instruction pattern(s) in untrusted content from "${source}". Content was quarantined as passive data.`,
        matchedPatterns,
        blocked: true,
        timestamp: new Date().toISOString(),
      }
    : null;

  return {
    sanitized: sanitized.trim(),
    injectionDetected,
    matchedPatterns,
    alert,
  };
}

const DANGEROUS_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function containsDangerousPattern(value: unknown): string | null {
  if (typeof value === "string") {
    if (/\b(DROP\s+TABLE|DELETE\s+FROM|UNION\s+SELECT)\b/i.test(value)) {
      return "Disallowed SQL pattern detected in tool argument";
    }
    if (/^https?:\/\//i.test(value.trim()) && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(value.trim())) {
      return "Arbitrary external URLs are disallowed in tool arguments";
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const err = containsDangerousPattern(item);
      if (err) return err;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) {
        return `Disallowed object key "${key}"`;
      }
      const err = containsDangerousPattern(val);
      if (err) return err;
    }
  }
  return null;
}

/**
 * Enforces the server-side tool allow-list and rejects arbitrary SQL, URLs, or
 * prototype-pollution keys before any tool executes.
 */
export function validateProposedToolCall(
  toolName: string,
  args: unknown,
  allowedTools: ReadonlySet<string>,
): { ok: true } | { ok: false; reason: string } {
  if (!allowedTools.has(toolName)) {
    return { ok: false, reason: `Tool "${toolName}" is not in the server allow-list.` };
  }
  const argIssue = containsDangerousPattern(args);
  if (argIssue) {
    return { ok: false, reason: argIssue };
  }
  return { ok: true };
}
