import { getConfig } from "../../config/env.js";
import { DeterministicLLMAdapter } from "./deterministicAdapter.js";
import { GeminiLLMAdapter } from "./geminiAdapter.js";
import { OpenAICompatibleLLMAdapter } from "./openaiCompatibleAdapter.js";
import { AITimeoutError, type LLMParseRequest, type LLMParseResult, type LLMProviderAdapter } from "./types.js";

export function getLLMAdapter(): LLMProviderAdapter {
  const cfg = getConfig();
  if (cfg.LLM_PROVIDER === "gemini" && cfg.GEMINI_API_KEY) {
    return new GeminiLLMAdapter();
  }
  if (cfg.LLM_PROVIDER === "openai-compatible" && (cfg.LLM_API_KEY || cfg.LLM_BASE_URL.includes("localhost"))) {
    return new OpenAICompatibleLLMAdapter();
  }
  return new DeterministicLLMAdapter();
}

/**
 * Executes LLM intent parsing under a hard AbortController timeout ceiling
 * (`AI_TIMEOUT_MS`, default 10,000ms per Hariat brief requirement).
 */
export async function parseIntentWithTimeout(
  adapter: LLMProviderAdapter,
  req: Omit<LLMParseRequest, "signal">,
  timeoutMs?: number,
): Promise<LLMParseResult> {
  const limit = timeoutMs ?? getConfig().AI_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new AITimeoutError(limit));
    }, limit);
  });

  try {
    return await Promise.race([
      adapter.parseTripIntent({ ...req, signal: controller.signal }),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
