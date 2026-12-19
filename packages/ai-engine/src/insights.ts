import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { AiEvidence, AiInsights } from "@dipro/domain";
import { buildContext, type ContextOptions } from "./context.ts";
import type { AIProvider } from "./provider.ts";

/** Bump when the prompt or the schema changes: cached outputs of older versions are not reused. */
export const PROMPT_VERSION = "insights-v1";

const ids = z.array(z.string()).describe('Evidence ids from the input that support this claim, e.g. ["E1", "A3"].');
export const InsightsSchema = z.object({
  summary: z.string().describe("3-6 sentences: what changed and why it matters, for a reviewer."),
  summaryEvidence: ids,
  behaviorChanges: z.array(
    z.object({
      symbolId: z.string().describe("symbolId of a changed symbol from the input."),
      previous: z.string(),
      current: z.string(),
      impact: z.string(),
      evidence: ids,
    }),
  ),
  testScenarios: z.array(
    z.object({
      title: z.string(),
      objective: z.string(),
      preconditions: z.array(z.string()),
      steps: z.array(z.string()),
      expected: z.string(),
      priority: z.enum(["high", "medium", "low"]),
      evidence: ids,
    }),
  ),
  checklist: z.array(z.object({ text: z.string(), evidence: ids })),
  commentDrafts: z.array(
    z.object({
      filePath: z.string(),
      line: z.number().int(),
      body: z.string(),
      evidence: ids,
    }),
  ),
});
export type InsightsOutput = z.infer<typeof InsightsSchema>;

export const SYSTEM_PROMPT = `You help a code reviewer and a QA engineer understand a code change in a TypeScript/JavaScript frontend.

The input is JSON produced by a deterministic static analyzer: the changed symbols (with risk factors computed by rules, and the code before/after when "sourceIncluded" is true), the symbols and routes the change reaches through the dependency graph, related tests, and symbols for which no related test was found. Every item has an "evidenceId".

Rules:
- Every claim cites the evidenceIds it rests on, and only ids that appear in the input. A claim you cannot tie to an id is not made.
- Do not invent files, symbols, routes or behavior that the input does not show. When the code is not included, reason from names, change kinds, categories and risk factors, and say less rather than guess.
- Risk levels and scores come from the rules in the input; explain them, do not re-score.
- "noRelatedTestFound" means none was found by the analyzer, not that none exists.
- behaviorChanges: only for changed symbols whose behavior visibly changes (conditions, return values, arguments, state updates, error handling, async flow). previous / current / impact are one sentence each.
- testScenarios: regression scenarios a QA engineer can run, highest risk first, at most 10. Steps are concrete user or API actions.
- checklist: at most 8 things a reviewer should verify.
- commentDrafts: at most 5 review comments a person may choose to post, each on a line inside a cited changed symbol (filePath and line from that evidence). Phrase them as questions or suggestions.
- Write every text field in the language given by "outputLanguage".`;

export interface InsightsOptions extends ContextOptions {
  provider: AIProvider;
  /** Output language for the text fields. */
  language?: string;
  /** Where outputs are cached; default `~/.dipro/ai-cache`. */
  cacheDir?: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

const valid = (cited: string[], evidence: Map<string, AiEvidence>) =>
  cited.length > 0 && cited.every((id) => evidence.has(id));

/** P6.3: keep only claims whose evidence exists in the input; comment lines must fall inside a cited range. */
export function validateInsights(out: InsightsOutput, evidence: Map<string, AiEvidence>, changedIds: Set<string>) {
  let total = 0;
  let rejected = 0;
  const keep = <T extends { evidence: string[] }>(list: T[], extra: (x: T) => boolean = () => true) =>
    list.filter((x) => {
      total++;
      const ok = valid(x.evidence, evidence) && extra(x);
      if (!ok) rejected++;
      return ok;
    });
  total++;
  const summaryOk = out.summary.trim() !== "" && valid(out.summaryEvidence, evidence);
  if (!summaryOk) rejected++;
  const behaviorChanges = keep(out.behaviorChanges, (b) => changedIds.has(b.symbolId));
  const testScenarios = keep(out.testScenarios).map((t, i) => ({ id: `TC${String(i + 1).padStart(2, "0")}`, ...t }));
  const checklist = keep(out.checklist);
  const commentDrafts = keep(out.commentDrafts, (c) =>
    c.evidence.some((id) => {
      const e = evidence.get(id)!;
      return e.filePath === c.filePath && c.line >= e.startLine && c.line <= e.endLine;
    }),
  );
  const used = new Set(
    [
      ...(summaryOk ? out.summaryEvidence : []),
      ...[behaviorChanges, testScenarios, checklist, commentDrafts].flatMap((l) => l.flatMap((x) => x.evidence)),
    ].filter((id) => evidence.has(id)),
  );
  return {
    summary: summaryOk ? out.summary : "",
    summaryEvidence: summaryOk ? out.summaryEvidence : [],
    behaviorChanges,
    testScenarios,
    checklist,
    commentDrafts,
    evidence: [...used].map((id) => evidence.get(id)!),
    claims: { total, rejected },
  };
}

/** P6.4/P6.5: summary, behavior changes, test scenarios, checklist and comment drafts in one validated call. */
export async function generateInsights(o: InsightsOptions): Promise<{ insights: AiInsights; cached: boolean }> {
  const ctx = await buildContext(o);
  const language = o.language ?? "Vietnamese";
  const input = JSON.stringify({ outputLanguage: language, analysis: JSON.parse(ctx.input) });
  const key = createHash("sha256")
    .update(JSON.stringify([o.provider.name, o.provider.model, PROMPT_VERSION, input]))
    .digest("hex");
  const dir = o.cacheDir ?? join(homedir(), ".dipro", "ai-cache");
  const file = join(dir, `${key}.json`);
  try {
    return { insights: JSON.parse(await readFile(file, "utf8")) as AiInsights, cached: true };
  } catch {
    // not cached
  }

  const res = await o.provider.generateStructured({
    system: SYSTEM_PROMPT,
    input,
    schema: InsightsSchema,
    maxTokens: o.maxOutputTokens ?? 16_000,
    signal: o.signal,
  });
  const v = validateInsights(res.output, ctx.evidence, new Set(o.result.changedSymbols.map((c) => c.symbolId)));
  const insights: AiInsights = {
    label: "AI-inferred",
    provider: o.provider.name,
    model: o.provider.model,
    promptVersion: PROMPT_VERSION,
    generatedAt: new Date().toISOString(),
    sourceSent: ctx.sourceSent,
    ...v,
    omitted: ctx.omitted,
    usage: res.usage,
  };
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(insights));
  await rename(tmp, file);
  return { insights, cached: false };
}
