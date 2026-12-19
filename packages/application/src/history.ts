import type {
  AnalysisResult,
  ComparedSymbol,
  ProjectTrends,
  RecurringSymbol,
  Route,
  RunComparison,
} from "@dipro/domain";

const fileOf = (id: string) => id.slice(0, id.indexOf("#"));

function diff<T>(earlier: Map<string, T>, later: Map<string, T>) {
  return {
    added: [...later].filter(([k]) => !earlier.has(k)).map(([, v]) => v),
    removed: [...earlier].filter(([k]) => !later.has(k)).map(([, v]) => v),
    unchanged: [...later.keys()].filter((k) => earlier.has(k)).length,
  };
}

const affected = (r: AnalysisResult) =>
  new Map<string, ComparedSymbol>(
    r.impactFindings.map((f) => [
      f.affectedSymbolId,
      { symbolId: f.affectedSymbolId, kind: f.affectedKind, filePath: f.affectedFile },
    ]),
  );
const routes = (r: AnalysisResult) =>
  new Map<string, Route>(
    r.affectedRoutes.map((x) => [`${x.path} ${x.filePath}`, { path: x.path, kind: x.kind, filePath: x.filePath }]),
  );

/** M06.8: impact found newly, impact gone, and risks that appeared, went away or changed level. */
export function compareResults(earlier: AnalysisResult, later: AnalysisResult): RunComparison {
  const changed = (r: AnalysisResult) => new Map(r.changedSymbols.map((c) => [c.symbolId, c.symbolId]));
  const risk = (r: AnalysisResult) =>
    new Map((r.risks ?? []).map((x) => [x.symbolId, { symbolId: x.symbolId, level: x.level, score: x.score }]));
  const re = risk(earlier);
  const rl = risk(later);
  const { added, removed } = diff(re, rl);
  return {
    affected: diff(affected(earlier), affected(later)),
    routes: diff(routes(earlier), routes(later)),
    changedSymbols: diff(changed(earlier), changed(later)),
    risks: {
      added,
      removed,
      levelChanged: [...rl.values()]
        .filter((x) => re.has(x.symbolId) && re.get(x.symbolId)!.level !== x.level)
        .map((x) => ({ symbolId: x.symbolId, from: re.get(x.symbolId)!.level, to: x.level })),
    },
  };
}

/** M06.8 across runs: what keeps being affected, keeps changing, or keeps carrying changes to other code. */
export function projectTrends(results: AnalysisResult[], top = 15): ProjectTrends {
  const count = new Map<string, Map<string, ComparedSymbol & { runs: number }>>([
    ["affected", new Map()],
    ["changed", new Map()],
    ["shared", new Map()],
  ]);
  const bump = (bucket: string, items: Map<string, ComparedSymbol>) => {
    const m = count.get(bucket)!;
    for (const [id, s] of items) m.set(id, { ...s, runs: (m.get(id)?.runs ?? 0) + 1 });
  };
  for (const r of results) {
    const kinds = new Map(r.impactFindings.map((f) => [f.affectedSymbolId, f.affectedKind]));
    bump("affected", affected(r));
    bump(
      "changed",
      new Map(r.changedSymbols.map((c) => [c.symbolId, { symbolId: c.symbolId, kind: c.kind, filePath: c.filePath }])),
    );
    // Symbols strictly inside a path (not the change, not the end): each run counts once.
    const middle = new Map<string, ComparedSymbol>();
    for (const f of r.impactFindings)
      for (const id of f.dependencyPath.slice(1, -1))
        middle.set(id, { symbolId: id, kind: kinds.get(id) ?? "variable", filePath: fileOf(id) });
    bump("shared", middle);
  }
  const ranked = (bucket: string): RecurringSymbol[] =>
    [...count.get(bucket)!.values()]
      .filter((x) => x.runs >= 2)
      .sort((a, b) => b.runs - a.runs || a.symbolId.localeCompare(b.symbolId))
      .slice(0, top);
  return {
    runs: results.length,
    recurringAffected: ranked("affected"),
    recurringChanged: ranked("changed"),
    sharedDependencies: ranked("shared"),
  };
}
