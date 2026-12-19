import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { analyze } from "@dipro/analysis-engine";
import type { AnalysisResult } from "@dipro/domain";
import { CASES, type BenchCase } from "./cases.ts";

/** Plan §5.3, synthetic fixtures. */
const THRESHOLDS = { changed: { p: 0.98, r: 0.98 }, impact: { p: 0.95, r: 0.95 }, routes: { p: 0.95, r: 0.95 } };

type Counts = { tp: number; fp: number; fn: number };
const score = (expected: string[], actual: string[]): Counts & { missing: string[]; extra: string[] } => {
  const e = new Set(expected);
  const a = new Set(actual);
  const missing = [...e].filter((x) => !a.has(x));
  const extra = [...a].filter((x) => !e.has(x));
  return { tp: e.size - missing.length, fp: extra.length, fn: missing.length, missing, extra };
};
const ratio = (num: number, den: number) => (den === 0 ? 1 : num / den);
const pr = (c: Counts) => ({ p: ratio(c.tp, c.tp + c.fp), r: ratio(c.tp, c.tp + c.fn) });

function buildRepo(c: BenchCase): string {
  const repo = mkdtempSync(join(tmpdir(), `dipro-bench-${c.name}-`));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  const write = (files: Record<string, string | null>) => {
    for (const [p, content] of Object.entries(files)) {
      const abs = join(repo, p);
      if (content === null) rmSync(abs);
      else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    }
  };
  git("init", "-q", "-b", "base");
  git("config", "user.email", "bench@dipro");
  git("config", "user.name", "bench");
  write(c.files);
  git("add", "-A");
  git("commit", "-qm", "base");
  if (!c.local) git("checkout", "-qb", "head");
  for (const [from, to] of c.renames ?? []) git("mv", from, to);
  write(c.change);
  if (!c.local) {
    git("add", "-A");
    git("commit", "-qm", "head", "--allow-empty");
  }
  return repo;
}

interface CaseResult {
  name: string;
  ms: number;
  changed: ReturnType<typeof score>;
  impact: ReturnType<typeof score>;
  routes: ReturnType<typeof score>;
  checks: string[];
  error?: string;
}

async function runCase(c: BenchCase): Promise<CaseResult> {
  const repo = buildRepo(c);
  const started = Date.now();
  try {
    const r: AnalysisResult = await analyze({
      projectPath: join(repo, c.projectDir ?? ""),
      base: c.local ? "HEAD" : "base",
      head: c.local ? undefined : "head",
      cacheDir: false,
    });
    const keep = (id: string) => c.includeModules || !id.endsWith("#*");
    const checks: string[] = [];
    for (const want of c.expect.limits ?? [])
      if (!r.limits.some((l) => l.kind === want.kind && l.filePath === want.filePath))
        checks.push(`missing limit ${want.kind} @ ${want.filePath}`);
    for (const cyc of c.expect.cycles ?? [])
      if (!r.cycles.some((x) => x.join() === [...cyc].sort().join())) checks.push(`missing cycle ${cyc.join(" <-> ")}`);
    if (c.expect.cycles && r.cycles.length !== c.expect.cycles.length)
      checks.push(`expected ${c.expect.cycles.length} cycles, got ${r.cycles.length}`);
    return {
      name: c.name,
      ms: Date.now() - started,
      changed: score(
        Object.entries(c.expect.changed).map(([id, ch]) => `${id} [${ch.join(",")}]`),
        r.changedSymbols.filter((s) => keep(s.symbolId)).map((s) => `${s.symbolId} [${s.changes.join(",")}]`),
      ),
      impact: score(c.expect.affected, r.impactFindings.map((f) => f.affectedSymbolId).filter(keep)),
      routes: score(
        c.expect.routes ?? [],
        r.affectedRoutes.map((x) => x.filePath),
      ),
      checks,
    };
  } catch (e) {
    const empty = score([], []);
    return {
      name: c.name,
      ms: Date.now() - started,
      changed: empty,
      impact: empty,
      routes: empty,
      checks: [],
      error: String(e),
    };
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

const only = process.argv[2];
const results: CaseResult[] = [];
for (const c of CASES.filter((x) => !only || x.name.includes(only))) results.push(await runCase(c));

const total = (k: "changed" | "impact" | "routes") =>
  results.reduce((acc, r) => ({ tp: acc.tp + r[k].tp, fp: acc.fp + r[k].fp, fn: acc.fn + r[k].fn }), {
    tp: 0,
    fp: 0,
    fn: 0,
  });
const f = (n: number) => n.toFixed(3);

const lines: string[] = ["| Case | ms | changed P/R | impact P/R | routes P/R | notes |", "|---|---|---|---|---|---|"];
for (const r of results) {
  const notes = [
    r.error && `ERROR ${r.error}`,
    ...(["changed", "impact", "routes"] as const).flatMap((k) => [
      r[k].missing.length ? `${k} missing: ${r[k].missing.join(", ")}` : "",
      r[k].extra.length ? `${k} extra: ${r[k].extra.join(", ")}` : "",
    ]),
    ...r.checks,
  ].filter(Boolean);
  const cell = (k: "changed" | "impact" | "routes") => `${f(pr(r[k]).p)} / ${f(pr(r[k]).r)}`;
  lines.push(
    `| ${r.name} | ${r.ms} | ${cell("changed")} | ${cell("impact")} | ${cell("routes")} | ${notes.join("<br>")} |`,
  );
}
const totals = { changed: pr(total("changed")), impact: pr(total("impact")), routes: pr(total("routes")) };
lines.push(
  `| **TOTAL** | ${results.reduce((a, r) => a + r.ms, 0)} | ${f(totals.changed.p)} / ${f(totals.changed.r)} | ${f(totals.impact.p)} / ${f(totals.impact.r)} | ${f(totals.routes.p)} / ${f(totals.routes.r)} | |`,
);

const failures = [
  ...results.filter((r) => r.error || r.checks.length).map((r) => `${r.name}: ${r.error ?? r.checks.join("; ")}`),
  ...(Object.keys(THRESHOLDS) as (keyof typeof THRESHOLDS)[]).flatMap((k) =>
    totals[k].p < THRESHOLDS[k].p || totals[k].r < THRESHOLDS[k].r
      ? [`${k}: P ${f(totals[k].p)} / R ${f(totals[k].r)} below ${THRESHOLDS[k].p} / ${THRESHOLDS[k].r}`]
      : [],
  ),
];

const report = [
  `# Benchmark — ${new Date().toISOString()}`,
  "",
  ...lines,
  "",
  failures.length ? `## FAIL\n\n- ${failures.join("\n- ")}` : "## PASS",
  "",
].join("\n");
mkdirSync(new URL("../reports/", import.meta.url), { recursive: true });
writeFileSync(new URL("../reports/latest.md", import.meta.url), report);
console.log(report);
process.exit(failures.length ? 1 : 0);
