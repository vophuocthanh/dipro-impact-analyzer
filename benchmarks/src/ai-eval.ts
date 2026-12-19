/**
 * P6.7 AI eval: insights on 20 benchmark changes, measuring how many claims the validator drops (§5.3: kept claims
 * 100% backed by evidence, dropped < 5%) and listing every test scenario for a QA reviewer to grade.
 *
 *   pnpm --filter @dipro/benchmarks ai-eval -- --fake   # harness check, no API call
 *   pnpm --filter @dipro/benchmarks ai-eval             # real calls (costs tokens); cached per input afterwards
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AIProvider,
  ClaudeProvider,
  generateInsights,
  type InsightsOutput,
  validateInsights,
} from "@dipro/ai-engine";
import { analyze } from "@dipro/analysis-engine";
import type { AiInsights } from "@dipro/domain";
import { CASES } from "./cases.ts";
import { buildRepo } from "./repo.ts";

const N = 20;
const fake = process.argv.includes("--fake");

/** Cites one real id and one invented one, so the harness shows a drop. */
const fakeProvider: AIProvider = {
  name: "fake",
  model: "fake",
  async generateStructured<T>(req: { input: string }) {
    const first = /"evidenceId":"(E\d+)"/.exec(req.input)?.[1] ?? "E1";
    const out: InsightsOutput = {
      summary: "fake",
      summaryEvidence: [first],
      behaviorChanges: [],
      testScenarios: [
        {
          title: "ok",
          objective: "",
          preconditions: [],
          steps: ["x"],
          expected: "",
          priority: "low",
          evidence: [first],
        },
        {
          title: "bad",
          objective: "",
          preconditions: [],
          steps: ["x"],
          expected: "",
          priority: "low",
          evidence: ["E999"],
        },
      ],
      checklist: [],
      commentDrafts: [],
    };
    return { output: out as T, usage: { inputTokens: 0, outputTokens: 0 } };
  },
};

const provider: AIProvider = fake ? fakeProvider : new ClaudeProvider({ effort: "medium" });
const rows: { name: string; insights: AiInsights; cached: boolean }[] = [];
let cases = 0;
for (const c of CASES) {
  if (rows.length >= N) break;
  if (c.local) continue;
  const repo = buildRepo(c);
  try {
    const projectPath = join(repo, c.projectDir ?? "");
    const result = await analyze({ projectPath, base: "base", head: "head", cacheDir: false });
    if (!result.changedSymbols.some((s) => !s.symbolId.endsWith("#*"))) continue;
    cases++;
    const prefix = c.projectDir ? `${c.projectDir}/` : "";
    const { insights, cached } = await generateInsights({
      result,
      provider,
      sendSource: true, // synthetic fixtures, no client code
      language: "English",
      cacheDir: fake ? join(repo, ".ai-cache") : undefined,
      readFile: async (commit, file) => {
        try {
          return execFileSync("git", ["show", `${commit ?? "head"}:${prefix}${file}`], { cwd: repo, encoding: "utf8" });
        } catch {
          return null;
        }
      },
    });
    rows.push({ name: c.name, insights, cached });
    process.stdout.write(
      `${c.name}: ${insights.claims.total - insights.claims.rejected}/${insights.claims.total} kept\n`,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

const total = rows.reduce((s, r) => s + r.insights.claims.total, 0);
const rejected = rows.reduce((s, r) => s + r.insights.claims.rejected, 0);
const rate = total ? rejected / total : 0;
// Kept claims must pass the validator again against their own evidence (100%).
const keptInvalid = rows.reduce((s, r) => {
  const i = r.insights;
  const ev = new Map(i.evidence.map((e) => [e.id, e]));
  const again = validateInsights(
    { ...i, testScenarios: i.testScenarios.map(({ id: _id, ...t }) => t) },
    ev,
    new Set(i.behaviorChanges.map((b) => b.symbolId)),
  );
  return s + again.claims.rejected - (i.summary ? 0 : 1);
}, 0);
const tokens = rows.reduce(
  (s, r) =>
    r.cached
      ? s
      : { in: s.in + (r.insights.usage?.inputTokens ?? 0), out: s.out + (r.insights.usage?.outputTokens ?? 0) },
  { in: 0, out: 0 },
);
const pass = keptInvalid === 0 && rate < 0.05 && cases === N;

const md = [
  "# AI eval (P6.7)",
  "",
  `${rows.length} benchmark changes, provider ${provider.name} / ${provider.model}${fake ? " (fake: harness check only)" : ""}.`,
  "",
  "| Metric (§5.3) | Threshold | Result | |",
  "| --- | --- | --- | --- |",
  `| Kept claims with valid evidence | 100% | ${keptInvalid === 0 ? "100%" : `${keptInvalid} invalid`} | ${keptInvalid === 0 ? "pass" : "FAIL"} |`,
  `| Claims dropped by the validator | < 5% | ${(rate * 100).toFixed(1)}% (${rejected}/${total}) | ${rate < 0.05 ? "pass" : "FAIL"} |`,
  `| Cases | ${N} | ${cases} | ${cases === N ? "pass" : "FAIL"} |`,
  "",
  `Tokens this run (cache misses only): ${tokens.in} in / ${tokens.out} out.`,
  "",
  "## Test scenarios for QA review",
  "",
  "Grade each scenario: **useful** / **needs edit** / **wrong**.",
  "",
  ...rows.flatMap((r) => [
    `### ${r.name}`,
    "",
    r.insights.summary || "_(summary dropped)_",
    "",
    "| ID | Scenario | Priority | QA grade |",
    "| --- | --- | --- | --- |",
    ...r.insights.testScenarios.map((t) => `| ${t.id} | ${t.title.replace(/\|/g, "\\|")} | ${t.priority} | |`),
    "",
  ]),
  `**AI eval: ${pass ? "PASS" : "FAIL"}**`,
  "",
].join("\n");
if (!fake) {
  mkdirSync("reports", { recursive: true });
  writeFileSync("reports/ai-eval.md", md);
}
console.log(md.split("## Test scenarios")[0]);
console.log(`AI eval: ${pass ? "PASS" : "FAIL"}`);
process.exitCode = pass ? 0 : 1;
