import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

export interface StructuredRequest<T> {
  /** Stable across calls, so it is cached by the API. */
  system: string;
  input: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  signal?: AbortSignal;
}
export interface StructuredResponse<T> {
  output: T;
  usage: { inputTokens: number; outputTokens: number };
}

/** ADR-005: one structured call; features are pipelines on top, shared by every provider. */
export interface AIProvider {
  readonly name: string;
  readonly model: string;
  generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>>;
}

export class AiError extends Error {
  override name = "AiError";
}

export interface ClaudeOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Per attempt, ms. */
  timeoutMs?: number;
  /** The SDK retries 429/5xx/timeouts itself with backoff. */
  maxRetries?: number;
  /** Calls in flight at once from this process (a simple rate limit). */
  concurrency?: number;
  /** For tests. */
  client?: Anthropic;
}

export const DEFAULT_MODEL = "claude-opus-5-5";

export class ClaudeProvider implements AIProvider {
  readonly name = "claude";
  readonly model: string;
  private readonly client: Anthropic;
  private readonly effort: NonNullable<ClaudeOptions["effort"]>;
  private readonly limit: number;
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(o: ClaudeOptions = {}) {
    this.model = o.model ?? DEFAULT_MODEL;
    this.effort = o.effort ?? "medium";
    this.limit = Math.max(1, o.concurrency ?? 2);
    // Credentials: ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
    this.client = o.client ?? new Anthropic({ timeout: o.timeoutMs ?? 180_000, maxRetries: o.maxRetries ?? 2 });
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      const res = await this.client.beta.messages.parse(
        {
          model: this.model,
          max_tokens: req.maxTokens,
          // A safety-classifier decline is re-run on a fallback model inside the same call.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: req.input }],
          output_config: { effort: this.effort, format: betaZodOutputFormat(req.schema) },
        },
        { signal: req.signal },
      );
      if (res.stop_reason === "refusal")
        throw new AiError(`the model declined (${res.stop_details?.category ?? "no category"})`);
      if (res.stop_reason === "max_tokens") throw new AiError("output hit max_tokens; raise the budget");
      if (res.parsed_output == null) throw new AiError("the model returned no structured output");
      return {
        output: res.parsed_output as T,
        usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
      };
    } catch (e) {
      throw providerError(e);
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

/** SDK failures as AiError with a message safe to show (no request content). Aborts pass through. */
function providerError(e: unknown): unknown {
  if (e instanceof AiError || e instanceof Anthropic.APIUserAbortError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return new AiError("no valid credentials (run `ant auth login` or set ANTHROPIC_API_KEY)");
  if (e instanceof Anthropic.RateLimitError) return new AiError("rate limited, retry later");
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new AiError("the provider timed out");
  if (e instanceof Anthropic.APIConnectionError) return new AiError("cannot reach the provider");
  if (e instanceof Anthropic.APIError) return new AiError(`provider error ${e.status ?? ""}`.trim());
  return e;
}
