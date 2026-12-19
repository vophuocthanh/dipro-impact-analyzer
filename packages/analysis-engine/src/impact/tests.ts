import type { ChangedSymbol, ImpactFinding, RelatedTest, TestInventory, TestKind } from "@dipro/domain";
import { isTestFile } from "../classify/classify.ts";

/** M09.1 kind by path convention: folder or infix first, then `.tsx`/`.jsx` (renders) = component. */
export const testKind = (p: string): TestKind =>
  /(^|\/)(e2e|cypress|playwright)\/|\.(e2e|cy)\./.test(p)
    ? "e2e"
    : /(^|\/)integration\/|\.integration\./.test(p)
      ? "integration"
      : /(^|\/)api\/|\.api\.(test|spec)\./.test(p)
        ? "api"
        : /\.[jt]sx$/.test(p)
          ? "component"
          : "unit";

export function testInventory(files: string[], testDirs: string[] = []): TestInventory {
  const byKind: TestInventory["byKind"] = {};
  let n = 0;
  for (const f of files)
    if (isTestFile(f, testDirs)) {
      n++;
      const k = testKind(f);
      byKind[k] = (byKind[k] ?? 0) + 1;
    }
  return { files: n, byKind };
}

const stem = (p: string) => p.slice(p.lastIndexOf("/") + 1).replace(/\.[cm]?[jt]sx?$/, "");

/**
 * M04.7 tests related to the change: test files the impact traversal reached (import), else test files named
 * after a changed file (`auth.service.ts` ↔ `auth.service.test.ts`). Lists only; nothing is run.
 */
export function relatedTests(
  changed: ChangedSymbol[],
  findings: ImpactFinding[],
  files: string[],
  testDirs: string[] = [],
): { relatedTests: RelatedTest[]; untestedSymbols: string[] } {
  const byFile = new Map<string, RelatedTest>();
  const covered = new Set<string>();
  const cover = (file: string, via: RelatedTest["via"], symbolId: string) => {
    const t = byFile.get(file) ?? { filePath: file, kind: testKind(file), via, covers: [] };
    if (!t.covers.includes(symbolId)) t.covers.push(symbolId);
    byFile.set(file, t);
    covered.add(symbolId);
  };
  for (const f of findings) if (isTestFile(f.affectedFile, testDirs)) cover(f.affectedFile, "import", f.sourceSymbolId);

  const tests = files.filter((f) => isTestFile(f, testDirs));
  for (const c of changed) {
    if (covered.has(c.symbolId) || isTestFile(c.filePath, testDirs)) continue;
    if (c.kind === "module" || c.changes.includes("removed")) continue; // nothing left to test / file plumbing
    const s = stem(c.filePath);
    for (const t of tests)
      if (stem(t).replace(/\.(test|spec|e2e|integration)$/, "") === s) cover(t, "naming", c.symbolId);
  }

  const untestedSymbols = changed
    .filter(
      (c) =>
        !covered.has(c.symbolId) &&
        !isTestFile(c.filePath, testDirs) &&
        !c.changes.includes("removed") &&
        !["interface", "type", "module"].includes(c.kind),
    )
    .map((c) => c.symbolId);
  return { relatedTests: [...byFile.values()].sort((a, b) => a.filePath.localeCompare(b.filePath)), untestedSymbols };
}
