import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "@dipro/domain";
import {
  type AIProvider,
  buildContext,
  generateInsights,
  type InsightsOutput,
  scrubSecrets,
  testPlanCsv,
  testPlanMarkdown,
} from "../src/index.ts";

const FILES: Record<string, string> = {
  "src/auth.ts": [
    "export function canLogin(user) {",
    '  const apiKey = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345";',
    "  if (!user || !user.isActive) return false;",
    "  return true;",
    "}",
  ].join("\n"),
  ".env": "DATABASE_URL=postgres://u:hunter2@db/x\n",
};

function result(): AnalysisResult {
  return {
    projectPath: "/p",
    baseRef: "main",
    headRef: "feat",
    baseCommit: "b",
    headCommit: "h",
    changedFiles: [
      { path: "src/auth.ts", status: "modified" },
      { path: ".env", status: "modified" },
    ],
    changedSymbols: [
      {
        symbolId: "src/auth.ts#canLogin",
        name: "canLogin",
        kind: "function",
        filePath: "src/auth.ts",
        changes: ["body_changed"],
        before: { startLine: 1, endLine: 5 },
        after: { startLine: 1, endLine: 5 },
      },
      {
        symbolId: ".env#*",
        name: "*",
        kind: "module",
        filePath: ".env",
        changes: ["body_changed"],
        after: { startLine: 1, endLine: 1 },
      },
    ],
    impactFindings: [
      {
        sourceSymbolId: "src/auth.ts#canLogin",
        affectedSymbolId: "src/LoginPage.tsx#LoginPage",
        affectedKind: "component",
        affectedFile: "src/LoginPage.tsx",
        impactType: "direct",
        depth: 1,
        confidence: 1,
        dependencyPath: ["src/auth.ts#canLogin", "src/LoginPage.tsx#LoginPage"],
        evidence: [{ filePath: "src/LoginPage.tsx", line: 7, extractionMethod: "typechecker" }],
        reason: "calls",
      },
    ],
    affectedRoutes: [],
    cycles: [],
    apiCalls: [],
    relatedTests: [],
    untestedSymbols: ["src/auth.ts#canLogin"],
    limits: [],
    stats: {} as AnalysisResult["stats"],
    createdAt: "2026-12-19T00:00:00Z",
  } as AnalysisResult;
}

const readFile = async (_c: string | null, f: string) => FILES[f] ?? null;

function fake(output: InsightsOutput) {
  const calls: string[] = [];
  const provider: AIProvider = {
    name: "fake",
    model: "fake-1",
    async generateStructured<T>(req: { input: string }) {
      calls.push(req.input);
      return { output: output as T, usage: { inputTokens: 10, outputTokens: 5 } };
    },
  };
  return { provider, calls };
}

const OUTPUT: InsightsOutput = {
  summary: "canLogin now also rejects inactive users.",
  summaryEvidence: ["E1"],
  behaviorChanges: [
    { symbolId: "src/auth.ts#canLogin", previous: "a", current: "b", impact: "c", evidence: ["E1"] },
    { symbolId: "src/ghost.ts#nope", previous: "a", current: "b", impact: "c", evidence: ["E1"] },
  ],
  testScenarios: [
    {
      title: "Inactive user",
      objective: "o",
      preconditions: [],
      steps: ["log in"],
      expected: "refused",
      priority: "high",
      evidence: ["E1", "A1"],
    },
    {
      title: "Invented",
      objective: "o",
      preconditions: [],
      steps: ["x"],
      expected: "y",
      priority: "low",
      evidence: ["E99"],
    },
    {
      title: "No evidence",
      objective: "o",
      preconditions: [],
      steps: ["x"],
      expected: "y",
      priority: "low",
      evidence: [],
    },
  ],
  checklist: [{ text: "Check inactive flag source", evidence: ["E1"] }],
  commentDrafts: [
    { filePath: "src/auth.ts", line: 3, body: "Should inactive users see a message?", evidence: ["E1"] },
    { filePath: "src/auth.ts", line: 40, body: "Outside the cited range", evidence: ["E1"] },
  ],
};

describe("context (P6.2)", () => {
  it("never puts .env or a secret into the prompt", async () => {
    const ctx = await buildContext({ result: result(), sendSource: true, readFile });
    expect(ctx.input).not.toContain(".env");
    expect(ctx.input).not.toContain("hunter2");
    expect(ctx.input).not.toContain("sk-ant-api03");
    expect(ctx.input).toContain("user.isActive");
    expect(ctx.omitted.secrets).toBeGreaterThanOrEqual(2);
  });

  it("sends no source when the project keeps source redacted", async () => {
    let reads = 0;
    const ctx = await buildContext({
      result: result(),
      sendSource: false,
      readFile: async () => (reads++, "SHOULD NOT APPEAR"),
    });
    expect(reads).toBe(0);
    expect(ctx.input).not.toContain("SHOULD NOT APPEAR");
    expect(ctx.input).toContain("src/auth.ts#canLogin");
  });

  it("drops items beyond the budget instead of truncating them", async () => {
    const ctx = await buildContext({ result: result(), sendSource: true, readFile, maxChars: 200 });
    expect(ctx.omitted.budget).toBeGreaterThan(0);
    expect(ctx.input.length).toBeLessThan(1000);
  });

  it("scrubs high-entropy literals and credentials in URLs", () => {
    expect(scrubSecrets('const k = "Zx8Qp2Lm9Vt4Rw7Ns1Bc5Hd3";').redacted).toBe(1);
    expect(scrubSecrets("const u = 'https://bob:pa55word@host/x';").redacted).toBe(1);
    expect(scrubSecrets('const label = "Save changes";').redacted).toBe(0);
  });
});

describe("validation and cache (P6.3, P6.5)", () => {
  it("drops claims with invented or missing evidence and keeps the rest", async () => {
    const { provider } = fake(OUTPUT);
    const cacheDir = mkdtempSync(join(tmpdir(), "dipro-ai-"));
    const { insights } = await generateInsights({ result: result(), sendSource: true, readFile, provider, cacheDir });
    expect(insights.label).toBe("AI-inferred");
    expect(insights.summary).toContain("inactive");
    expect(insights.behaviorChanges.map((b) => b.symbolId)).toEqual(["src/auth.ts#canLogin"]);
    expect(insights.testScenarios.map((t) => [t.id, t.title])).toEqual([["TC01", "Inactive user"]]);
    expect(insights.commentDrafts.map((c) => c.line)).toEqual([3]);
    expect(insights.claims).toEqual({ total: 9, rejected: 4 });
    expect(insights.evidence.map((e) => e.id).sort()).toEqual(["A1", "E1"]);
  });

  it("does not call the provider again for the same input", async () => {
    const { provider, calls } = fake(OUTPUT);
    const cacheDir = mkdtempSync(join(tmpdir(), "dipro-ai-"));
    const opts = { result: result(), sendSource: true, readFile, provider, cacheDir };
    expect((await generateInsights(opts)).cached).toBe(false);
    expect((await generateInsights(opts)).cached).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("exports the test plan (P6.6)", async () => {
    const { provider } = fake(OUTPUT);
    const cacheDir = mkdtempSync(join(tmpdir(), "dipro-ai-"));
    const { insights } = await generateInsights({ result: result(), sendSource: true, readFile, provider, cacheDir });
    const md = testPlanMarkdown(insights);
    expect(md).toContain("AI-inferred");
    expect(md).toContain("| TC01 | Inactive user | high | src/auth.ts:1, src/LoginPage.tsx:7 |");
    expect(testPlanCsv(insights).split("\n")[1]).toContain('"TC01","Inactive user"');
  });
});
