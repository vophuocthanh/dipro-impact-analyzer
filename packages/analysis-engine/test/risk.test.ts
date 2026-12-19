import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangedSymbol, ImpactFinding } from "@dipro/domain";
import { assessRisk, ConfigError, keysMatch, loadConfig, riskLevel, testKind } from "../src/index.ts";

const sym = (over: Partial<ChangedSymbol>): ChangedSymbol => ({
  symbolId: "src/auth/session.ts#refresh",
  name: "refresh",
  kind: "function",
  filePath: "src/auth/session.ts",
  changes: ["body_changed"],
  after: { startLine: 10, endLine: 20 },
  ...over,
});
const finding = (
  source: string,
  affected: string,
  depth: number,
  kind: ImpactFinding["affectedKind"],
): ImpactFinding => ({
  sourceSymbolId: source,
  affectedSymbolId: affected,
  affectedKind: kind,
  affectedFile: affected.split("#")[0]!,
  impactType: depth === 1 ? "direct" : "indirect",
  depth,
  confidence: 1,
  dependencyPath: [source, affected],
  evidence: [{ filePath: affected.split("#")[0]!, line: 3, extractionMethod: "typechecker" }],
  reason: "",
});
const base = {
  changedFiles: [],
  impactFindings: [],
  affectedRoutes: [],
  untestedSymbols: [],
  testFiles: 4,
  affectedState: [],
  middleware: [],
};

describe("risk engine (M07)", () => {
  it("scores Σ weight × value with evidence on every factor, and explains the level", () => {
    const c = sym({ categories: [{ category: "auth", confidence: 0.8, rule: "auth:token", line: 12 }] });
    const consumers = ["a", "b", "c"].map((n) => finding(c.symbolId, `src/pages/${n}.tsx#${n}`, 1, "component"));
    const { risks, hotspots } = assessRisk({
      ...base,
      changedSymbols: [c],
      impactFindings: consumers,
      affectedRoutes: consumers.map((f) => ({
        path: `/${f.affectedSymbolId}`,
        kind: "page",
        filePath: f.affectedFile,
        viaSymbolId: f.affectedSymbolId,
      })),
      untestedSymbols: [c.symbolId],
    });
    const r = risks[0]!;
    // auth 30 + reach 25 × min(1, 3/5 + 3/25) = 18 + no test 15
    expect(r.factors.map((f) => [f.rule, f.contribution])).toEqual([
      ["auth-change", 30],
      ["wide-reach", 18],
      ["no-related-test", 15],
    ]);
    expect(r.score).toBe(63);
    expect(r.level).toBe("high");
    expect(r.category).toBe("authentication");
    expect(r.factors.every((f) => f.evidence.length > 0)).toBe(true);
    expect(r.factors.find((f) => f.rule === "no-related-test")!.reason).toMatch(/does not prove none exists/);
    expect(hotspots[0]).toMatchObject({ filePath: "src/auth/session.ts", line: 12, level: "high" });
  });

  it("uses configured weights; 0 turns a rule off", () => {
    const c = sym({ categories: [{ category: "auth", confidence: 1, rule: "auth:token", line: 12 }] });
    const { risks } = assessRisk({
      ...base,
      changedSymbols: [c],
      untestedSymbols: [c.symbolId],
      weights: { "auth-change": 0 },
    });
    expect(risks[0]!.factors.map((f) => f.rule)).toEqual(["no-related-test"]);
    expect(risks[0]!.level).toBe("low");
  });

  it("flags a removed export that is still used, with the caller as evidence", () => {
    const c = sym({ changes: ["removed"], after: undefined, before: { startLine: 4, endLine: 6 } });
    const { risks } = assessRisk({
      ...base,
      changedSymbols: [c],
      impactFindings: [finding(c.symbolId, "src/x.tsx#X", 1, "component")],
    });
    const f = risks[0]!.factors.find((x) => x.rule === "removed-in-use")!;
    expect(f.evidence[0]).toMatchObject({ filePath: "src/x.tsx", line: 3 });
    expect(risks[0]!.category).toBe("api_compatibility");
  });

  it("does not score test files, and maps levels by thresholds", () => {
    const { risks } = assessRisk({
      ...base,
      changedSymbols: [
        sym({
          filePath: "src/a.test.ts",
          symbolId: "src/a.test.ts#t",
          categories: [{ category: "auth", confidence: 1, rule: "r" }],
        }),
      ],
    });
    expect(risks).toEqual([]);
    expect([riskLevel(60), riskLevel(35), riskLevel(15), riskLevel(14)]).toEqual(["high", "medium", "low", "info"]);
  });
});

describe("query key matching (M04.6)", () => {
  const k = (parts: string[], open = false) => ({ parts, open });
  it("matches by prefix like TanStack Query", () => {
    expect(keysMatch(k(["todos"]), k(["todos", "list"], true))).toBe(0.9);
    expect(keysMatch(k(["todos", "detail"], true), k(["todos", "list"], true))).toBe(0);
    expect(keysMatch(k(["todos", "detail"], true), k(["todos", "detail"], true))).toBe(0.7);
    expect(keysMatch(k(["todos", "detail"]), k(["todos"]))).toBe(0);
    expect(keysMatch(k(["stats"]), k(["todos"]))).toBe(0);
  });
});

describe("test kinds (M09.1) and risk config", () => {
  let dir = "";
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  it("classifies test files by convention", () => {
    expect(
      [
        "e2e/login.spec.ts",
        "src/a.integration.test.ts",
        "src/app/api/users/route.test.ts",
        "src/Button.test.tsx",
        "src/a.test.ts",
      ].map(testKind),
    ).toEqual(["e2e", "integration", "api", "component", "unit"]);
  });

  it("rejects an unknown rule id in .dipro/config.json", () => {
    dir = mkdtempSync(join(tmpdir(), "dipro-risk-"));
    mkdirSync(join(dir, ".dipro"));
    writeFileSync(join(dir, ".dipro/config.json"), JSON.stringify({ risk: { weights: { "auth-chnage": 10 } } }));
    expect(() => loadConfig(dir)).toThrow(ConfigError);
    writeFileSync(join(dir, ".dipro/config.json"), JSON.stringify({ risk: { weights: { "auth-change": 10 } } }));
    expect(loadConfig(dir).risk?.weights["auth-change"]).toBe(10);
  });
});
