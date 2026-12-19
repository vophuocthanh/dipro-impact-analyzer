import { describe, expect, it } from "vitest";
import type { AnalysisResult, ImpactFinding, RiskFinding } from "@dipro/domain";
import { compareResults, projectTrends } from "../src/index.ts";

const finding = (path: string[]): ImpactFinding => ({
  sourceSymbolId: path[0]!,
  affectedSymbolId: path.at(-1)!,
  affectedKind: "component",
  affectedFile: path.at(-1)!.split("#")[0]!,
  impactType: path.length > 2 ? "indirect" : "direct",
  depth: path.length - 1,
  confidence: 1,
  dependencyPath: path,
  evidence: [],
  reason: "",
});
const risk = (symbolId: string, level: RiskFinding["level"]) => ({ symbolId, level, score: 1 }) as RiskFinding;
const run = (o: { changed: string[]; paths: string[][]; routes?: string[]; risks?: RiskFinding[] }): AnalysisResult =>
  ({
    changedSymbols: o.changed.map((id) => ({ symbolId: id, kind: "function", filePath: id.split("#")[0] })),
    impactFindings: o.paths.map(finding),
    affectedRoutes: (o.routes ?? []).map((p) => ({
      path: p,
      kind: "page",
      filePath: `app${p}/page.tsx`,
      viaSymbolId: "",
    })),
    risks: o.risks,
  }) as unknown as AnalysisResult;

describe("run comparison (M06.8)", () => {
  it("lists impact found newly and impact gone, and risk level changes", () => {
    const earlier = run({
      changed: ["a.ts#x"],
      paths: [
        ["a.ts#x", "B.tsx#B"],
        ["a.ts#x", "C.tsx#C"],
      ],
      routes: ["/b"],
      risks: [risk("a.ts#x", "medium"), risk("old.ts#o", "low")],
    });
    const later = run({
      changed: ["a.ts#x", "d.ts#d"],
      paths: [
        ["a.ts#x", "B.tsx#B"],
        ["d.ts#d", "E.tsx#E"],
      ],
      routes: ["/b", "/e"],
      risks: [risk("a.ts#x", "high"), risk("d.ts#d", "low")],
    });
    const c = compareResults(earlier, later);
    expect(c.affected.added.map((s) => s.symbolId)).toEqual(["E.tsx#E"]);
    expect(c.affected.removed.map((s) => s.symbolId)).toEqual(["C.tsx#C"]);
    expect(c.affected.unchanged).toBe(1);
    expect(c.routes.added.map((r) => r.path)).toEqual(["/e"]);
    expect(c.changedSymbols).toMatchObject({ added: ["d.ts#d"], removed: [], unchanged: 1 });
    expect(c.risks.added.map((r) => r.symbolId)).toEqual(["d.ts#d"]);
    expect(c.risks.removed.map((r) => r.symbolId)).toEqual(["old.ts#o"]);
    expect(c.risks.levelChanged).toEqual([{ symbolId: "a.ts#x", from: "medium", to: "high" }]);
  });
});

describe("project trends (M06.8)", () => {
  it("counts each symbol once per run and keeps only those seen in two runs or more", () => {
    const t = projectTrends([
      run({
        changed: ["a.ts#x"],
        paths: [
          ["a.ts#x", "hub.ts#h", "B.tsx#B"],
          ["a.ts#x", "hub.ts#h", "C.tsx#C"],
        ],
      }),
      run({ changed: ["a.ts#x"], paths: [["d.ts#d", "hub.ts#h", "B.tsx#B"]] }),
      run({ changed: ["e.ts#e"], paths: [["e.ts#e", "F.tsx#F"]] }),
    ]);
    expect(t.runs).toBe(3);
    expect(t.recurringAffected.map((s) => [s.symbolId, s.runs])).toEqual([["B.tsx#B", 2]]);
    expect(t.recurringChanged.map((s) => [s.symbolId, s.runs])).toEqual([["a.ts#x", 2]]);
    expect(t.sharedDependencies.map((s) => [s.symbolId, s.runs, s.filePath])).toEqual([["hub.ts#h", 2, "hub.ts"]]);
  });
});
