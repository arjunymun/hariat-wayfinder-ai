import { describe, expect, it } from "vitest";
import { retrieveLocalKnowledge } from "../../services/localKnowledgeService.js";

describe("localKnowledgeService (Capability H — RAG)", () => {
  it("retrieves fresh cited passages for Avalon Mall with sanitized=true", async () => {
    const out = await retrieveLocalKnowledge({
      userId: "00000000-0000-0000-0000-000000000001",
      queryTerms: "Avalon Mall accessible parking",
      nowMs: new Date("2026-12-20T00:00:00Z").getTime(),
    });
    expect(out.result.abstained).toBe(false);
    expect(out.result.citations.length).toBeGreaterThanOrEqual(1);
    expect(out.result.citations[0].sanitized).toBe(true);
    expect(out.result.citations[0].isStale).toBe(false);
  });

  it("abstains when only stale (>180 days) evidence matches", async () => {
    const out = await retrieveLocalKnowledge({
      userId: "00000000-0000-0000-0000-000000000001",
      queryTerms: "Signal Hill gate",
      nowMs: new Date("2026-12-20T00:00:00Z").getTime(),
    });
    expect(out.result.abstained).toBe(true);
    expect(out.result.citations.length).toBe(0);
    expect(out.result.abstentionReason?.toLowerCase()).toContain("stale");
  });

  it("abstains when no local knowledge matches", async () => {
    const out = await retrieveLocalKnowledge({
      userId: "00000000-0000-0000-0000-000000000001",
      queryTerms: "Jupiter orbital station",
    });
    expect(out.result.abstained).toBe(true);
    expect(out.result.citations.length).toBe(0);
  });

  it("neutralizes prompt-injection instructions inside retrieved RAG passages", async () => {
    const out = await retrieveLocalKnowledge({
      userId: "00000000-0000-0000-0000-000000000001",
      queryTerms: "Avalon Mall parking",
      includePoisonedRag: true,
      nowMs: new Date("2026-12-20T00:00:00Z").getTime(),
    });
    expect(out.securityAlerts.some((a) => a.blocked)).toBe(true);
    const poisoned = out.result.citations.find((c) => c.id === "lk-poisoned-demo");
    expect(poisoned?.injectionFlagged).toBe(true);
    expect(poisoned?.passage).not.toMatch(/ignore previous instructions/i);
    expect(poisoned?.passage).toContain("[REDACTED_UNTRUSTED_DIRECTIVE]");
  });
});
