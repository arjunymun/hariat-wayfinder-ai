import { TripIntentSchema, type PlaceCategory, type StopOrderRule, type StopRequest, type TripIntent } from "@hariat/shared";
import type { LLMParseRequest, LLMParseResult, LLMProviderAdapter } from "./types.js";

function parseDeadlineFromQuery(q: string, nowIso: string): {
  arrivalDeadlineIso: string | null;
  deadlineMinutesFromNow: number | null;
} {
  const relMatch = q.match(/\b(?:in|within|under)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i);
  if (relMatch) {
    const mins = Math.max(1, parseInt(relMatch[1], 10));
    const dt = new Date(new Date(nowIso).getTime() + mins * 60 * 1000);
    return { arrivalDeadlineIso: dt.toISOString(), deadlineMinutesFromNow: mins };
  }

  const absMatch = q.match(/\b(?:before|by|arrive(?:\s+by|\s+before)?)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (absMatch) {
    let hour = parseInt(absMatch[1], 10);
    const minute = absMatch[2] ? parseInt(absMatch[2], 10) : 0;
    const meridiem = absMatch[3]?.toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;

    const now = new Date(nowIso);
    const target = new Date(now);
    target.setHours(hour, minute, 0, 0);
    if (target.getTime() <= now.getTime() + 5 * 60 * 1000) {
      target.setDate(target.getDate() + 1);
    }
    const mins = Math.max(5, Math.round((target.getTime() - now.getTime()) / 60000));
    return { arrivalDeadlineIso: target.toISOString(), deadlineMinutesFromNow: Math.min(mins, 1440) };
  }

  return { arrivalDeadlineIso: null, deadlineMinutesFromNow: null };
}

function detectDestination(raw: string): { destinationQuery: string | null; ambiguous: boolean } {
  const lower = raw.toLowerCase();

  // Named canonical & common landmarks
  const knownMatches: Array<[RegExp, string]> = [
    [/\bavalon\s+mall\b/i, "Avalon Mall"],
    [/\bvillage\s+(?:shopping\s+cent(?:re|er)|mall)\b/i, "Village Shopping Centre"],
    [/\bmemorial\s+university|\bmun\b/i, "Memorial University of Newfoundland"],
    [/\bst\.?\s*john'?s\s+(?:international\s+)?airport|\byyt\b/i, "St. John's International Airport"],
    [/\bdowntown\b|\bwater\s+street\b/i, "Downtown St. John's"],
    [/\batlantis\s+underwater\s+mall(?:\s+on\s+mars)?\b/i, "Atlantis Underwater Mall on Mars"],
  ];
  for (const [re, name] of knownMatches) {
    if (re.test(raw)) return { destinationQuery: name, ambiguous: false };
  }

  // Explicitly ambiguous mall reference ("Take me to the mall")
  if (/\b(?:to|at)\s+the\s+mall\b/i.test(lower) || lower.trim() === "mall") {
    return { destinationQuery: "mall", ambiguous: true };
  }

  // Generic "take me to X" / "go to X" / "navigate to X" / "drive to X"
  const destMatch = raw.match(
    /\b(?:take me to|navigate to|drive to|route to|head to|go to|destination(?:\s+is)?)\s+([^,.;]+?)(?:\s+(?:and|then|stop|via|with|before|by|in|within|make sure)|$)/i,
  );
  if (destMatch) {
    const cleaned = destMatch[1].replace(/^(?:the\s+)/i, "").trim();
    if (cleaned.toLowerCase() === "mall") {
      return { destinationQuery: "mall", ambiguous: true };
    }
    if (cleaned.length >= 2) {
      return { destinationQuery: cleaned, ambiguous: false };
    }
  }

  return { destinationQuery: null, ambiguous: false };
}

function detectStops(raw: string): StopRequest[] {
  const lower = raw.toLowerCase();
  const found: Array<{ idx: number; stop: StopRequest }> = [];

  const pushIf = (re: RegExp, stop: StopRequest) => {
    const m = lower.match(re);
    if (m && m.index !== undefined) {
      found.push({ idx: m.index, stop });
    }
  };

  pushIf(/\b(ev\s+charg|charging\s+station|supercharger|electric\s+charger)\b/i, {
    category: "ev_charging",
    strength: "must",
    dwellMinutes: 15,
  });

  if (!found.some((f) => f.stop.category === "ev_charging")) {
    pushIf(/\b(fuel|gas(?:\s+station)?|petrol|refuel)\b/i, {
      category: "fuel",
      strength: "must",
      dwellMinutes: 6,
    });
  }

  pushIf(/\b(coffee(?:\s+shop)?|caf[eé]|espresso|latte)\b/i, {
    category: "coffee",
    strength: "must",
    dwellMinutes: 10,
    quietPreferred: /\bquiet\b/i.test(lower),
    accessibleParking: /\baccessible\b/i.test(lower) ? "must" : "none",
  });

  pushIf(/\b(pharmacy|drug\s*store|drug\s*mart|medicine|prescription)\b/i, {
    category: "pharmacy",
    strength: "must",
    dwellMinutes: 8,
  });

  pushIf(/\b(grocery|groceries|supermarket)\b/i, {
    category: "grocery",
    strength: "must",
    dwellMinutes: 15,
  });

  found.sort((a, b) => a.idx - b.idx);
  return found.map((f) => f.stop);
}

function detectOrderRules(raw: string, stops: StopRequest[]): StopOrderRule[] {
  const lower = raw.toLowerCase();
  const rules: StopOrderRule[] = [];

  const categoryAliases: Array<[PlaceCategory, string]> = [
    ["fuel", "(?:fuel|gas(?:\\s+station)?)"],
    ["ev_charging", "(?:ev\\s+charger|charging)"],
    ["coffee", "(?:coffee(?:\\s+shop)?|caf[eé])"],
    ["pharmacy", "(?:pharmacy|drug\\s*store)"],
    ["grocery", "(?:grocery|supermarket)"],
  ];

  // Pattern: "<A> after <B>" => B must come before A
  for (const [catA, patA] of categoryAliases) {
    for (const [catB, patB] of categoryAliases) {
      if (catA === catB) continue;
      if (new RegExp(`${patA}\\s+(?:is\\s+|comes?\\s+)?after\\s+(?:the\\s+)?${patB}`, "i").test(lower)) {
        rules.push({ before: catB, after: catA, strength: "must" });
      }
      if (new RegExp(`${patA}\\s+(?:is\\s+|comes?\\s+)?before\\s+(?:the\\s+)?${patB}`, "i").test(lower)) {
        rules.push({ before: catA, after: catB, strength: "must" });
      }
    }
  }

  // Fallback implicit order if user explicitly said "then" between stops
  if (rules.length === 0 && /\bthen\b/i.test(lower) && stops.length >= 2) {
    for (let i = 0; i < stops.length - 1; i++) {
      rules.push({ before: stops[i].category, after: stops[i + 1].category, strength: "prefer" });
    }
  }

  return rules;
}

/**
 * Transparent deterministic local intent planner.
 * Used when no live LLM key is configured, in CI regression tests, and as a
 * graceful fallback. Always reports `mode: "deterministic_fallback"`.
 */
export class DeterministicLLMAdapter implements LLMProviderAdapter {
  readonly providerName = "deterministic";
  readonly modelName = "rule-planner-v1";
  readonly mode = "deterministic_fallback" as const;

  async parseTripIntent(req: LLMParseRequest): Promise<LLMParseResult> {
    const start = Date.now();
    const raw = req.sanitizedQuery.trim();
    const lower = raw.toLowerCase();

    const isModification =
      req.hasActiveTrip &&
      /\b(add|insert|include|remove|drop|keep\s+my\s+(?:arrival\s+)?deadline|update\s+my\s+(?:route|trip))\b/i.test(lower);

    const { destinationQuery, ambiguous } = detectDestination(raw);
    const requestedStops = detectStops(raw);
    const stopOrderRules = detectOrderRules(raw, requestedStops);
    const { arrivalDeadlineIso, deadlineMinutesFromNow } = parseDeadlineFromQuery(raw, req.nowIso);

    const accessibilityRequired = /\b(wheelchair|accessible(?:\s+parking|\s+entrance)?|step[- ]free)\b/i.test(lower)
      ? ("must" as const)
      : ("none" as const);

    const avoidTolls = /\b(avoid|no)\s+tolls?\b/i.test(lower) ? ("must" as const) : ("none" as const);
    const avoidHighways = /\b(avoid|no)\s+highways?\b/i.test(lower);

    const fuelType = /\b(ev|electric)\b/i.test(lower)
      ? ("ev" as const)
      : /\bdiesel\b/i.test(lower)
        ? ("diesel" as const)
        : /\b(gas|fuel|petrol)\b/i.test(lower)
          ? ("gas" as const)
          : ("any" as const);

    let objective: TripIntent["objective"] = "fastest";
    if (/\b(accessible|wheelchair)\b/i.test(lower)) objective = "accessible";
    else if (/\b(eco|lowest\s+(?:fuel|energy)|fuel[- ]saving|efficient)\b/i.test(lower)) objective = "lowest_energy";
    else if (/\b(fewest\s+stops|direct)\b/i.test(lower)) objective = "fewest_stops";
    else if (/\b(scenic|quiet)\b/i.test(lower)) objective = "scenic";

    const notes: string[] = [];
    if (/\bkeep\s+my\s+(?:arrival\s+)?deadline\b/i.test(lower)) {
      notes.push("Preserving existing trip arrival deadline.");
    }
    if (/\bquiet\b/i.test(lower)) {
      notes.push("Prioritizing quieter coffee stop options.");
    }

    const intent = TripIntentSchema.parse({
      rawQuery: raw,
      destinationQuery: isModification && !destinationQuery ? null : destinationQuery,
      destinationIsAmbiguous: ambiguous,
      requestedStops,
      constraints: {
        arrivalDeadlineIso,
        deadlineMinutesFromNow,
        stopOrderRules,
        maxDetourMinutes: null,
        accessibilityRequired,
        fuelType,
        avoidTolls,
        avoidHighways,
        budgetNote: null,
        visitDurationsByCategory: {},
      },
      objective,
      isModification,
      confidence: ambiguous ? 0.55 : 0.88,
      extractedNotes: notes,
    });

    return {
      intent,
      provider: this.providerName,
      model: this.modelName,
      mode: this.mode,
      latencyMs: Math.max(1, Date.now() - start),
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
    };
  }
}
