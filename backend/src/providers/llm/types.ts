import type { TripIntent } from "@hariat/shared";

export interface LLMParseRequest {
  sanitizedQuery: string;
  systemPrompt: string;
  hasActiveTrip: boolean;
  activeTripSummary?: string;
  nowIso: string;
  signal?: AbortSignal;
}

export interface LLMParseResult {
  intent: TripIntent;
  provider: string;
  model: string;
  mode: "live_llm" | "deterministic_fallback";
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export class AITimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`AI provider timed out after ${timeoutMs}ms.`);
    this.name = "AITimeoutError";
  }
}

export interface LLMProviderAdapter {
  readonly providerName: string;
  readonly modelName: string;
  readonly mode: "live_llm" | "deterministic_fallback";
  parseTripIntent(req: LLMParseRequest): Promise<LLMParseResult>;
}
