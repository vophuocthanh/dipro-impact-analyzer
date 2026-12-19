import { AiError, ClaudeProvider, generateInsights } from "@dipro/ai-engine";
import { AppError, type AiPort } from "@dipro/application";
import type { ApiConfig } from "./config.ts";

/** AiPort over ai-engine (ADR-013). Null when AI is off: the rest of the API works the same. */
export function aiAdapter(config: ApiConfig): AiPort | null {
  const ai = config.ai;
  if (!ai) return null;
  const provider = new ClaudeProvider({ model: ai.model, effort: ai.effort });
  return {
    provider: provider.name,
    model: provider.model,
    async insights(req) {
      try {
        return await generateInsights({ ...req, provider, language: ai.language });
      } catch (e) {
        // A provider failure is the caller's to see (503), not an internal error.
        throw e instanceof AiError ? new AppError("unavailable", `AI: ${e.message}`) : e;
      }
    },
  };
}
