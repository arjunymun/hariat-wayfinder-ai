import { describe, expect, it } from "vitest";
import { analyzeSceneImage } from "../../services/visionService.js";
import { resetConfigForTests } from "../../config/env.js";

describe("visionService (Capability G — Multimodal Safety)", () => {
  it("returns honest fallback with mandatory safety flags when live vision key is absent", async () => {
    const prevProvider = process.env.LLM_PROVIDER;
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.LLM_PROVIDER = "deterministic";
    process.env.GEMINI_API_KEY = "";
    resetConfigForTests();

    try {
      const res = await analyzeSceneImage({
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        mimeType: "image/png",
        contextHint: "Avalon Mall parking sign",
      });
      expect(res.mode).toBe("deterministic_fallback");
      expect(res.requiresConfirmation).toBe(true);
      expect(res.overridesOfficialRules).toBe(false);
      expect(res.confidenceLevel).toBe("low");
      expect(res.uncertaintyNotice.toLowerCase()).toContain("never override");
    } finally {
      process.env.LLM_PROVIDER = prevProvider;
      process.env.GEMINI_API_KEY = prevKey;
      resetConfigForTests();
    }
  });
});
