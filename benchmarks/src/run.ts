import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { analyze } from "@dipro/analysis-engine";
import type { AnalysisResult } from "@dipro/domain";
import { CASES, type BenchCase } from "./cases.ts";

/** Plan §5.3, synthetic fixtures. */
const THRESHOLDS = {
  changed: { p: 0.98, r: 0.98 },
  impact: { p: 0.95, r: 0.95 },
  routes: { p: 0.95, r: 0.95 },
  // Phase 2: scored only in cases that label them.
  categories: { p: 0.9, r: 0.9 },
  api: { p: 0.95, r: 0.95 },
  tests: { p: 0.95, r: 0.95 },
};
type Metric = keyof typeof THRESHOLDS;
const METRICS = Object.keys(THRESHOLDS) as Metric[];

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
  for (const [p, target] of Object.entries(c.symlinks ?? {})) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    symlinkSync(target, join(repo, p));
  }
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

type Scored = ReturnType<typeof score>;
type CaseResult = { name: string; ms: number; checks: string[]; error?: string } & Record<Metric, Scored>;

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
    if (c.expect.state) {
      const got = (r.affectedState ?? []).map(
        (s) =>
          `${s.store.kind} ${s.store.name} -> ${s.readers
            .map((x) => x.symbolId)
            .sort()
            .join(",")}`,
      );
      for (const w of c.expect.state) if (!got.includes(w)) checks.push(`missing state ${w}`);
      for (const g of got) if (!c.expect.state.includes(g)) checks.push(`extra state ${g}`);
    }
    for (const [id, want] of Object.entries(c.expect.risks ?? {})) {
      const risk = r.risks?.find((x) => x.symbolId === id);
      const rules = risk?.factors
        .map((f) => f.rule)
        .sort()
        .join(",");
      if (!risk || risk.level !== want.level || rules !== [...want.rules].sort().join(","))
        checks.push(`risk ${id}: want ${want.level} [${want.rules.join(",")}], got ${risk?.level} [${rules ?? ""}]`);
      if (risk?.factors.some((f) => !f.evidence.length)) checks.push(`risk ${id}: factor without evidence`);
    }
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
      categories: c.expect.categories
        ? score(
            Object.entries(c.expect.categories).flatMap(([k, cs]) => cs.map((x) => `${k}: ${x}`)),
            [
              ...r.changedSymbols.flatMap((s) => (s.categories ?? []).map((x) => `${s.symbolId}: ${x.category}`)),
              ...r.changedFiles.flatMap((f) => (f.categories ?? []).map((x) => `${f.path}: ${x.category}`)),
            ],
          )
        : score([], []),
      api: c.expect.api
        ? score(
            c.expect.api,
            r.apiCalls.map(
              (a) => `${a.method} ${a.url} @ ${a.symbolId}${a.handlerSymbolId ? ` -> ${a.handlerSymbolId}` : ""}`,
            ),
          )
        : score([], []),
      tests: c.expect.tests
        ? score(
            [...c.expect.tests, ...(c.expect.untested ?? []).map((u) => `untested ${u}`)],
            [...r.relatedTests.map((t) => `${t.filePath} ${t.via}`), ...r.untestedSymbols.map((u) => `untested ${u}`)],
          )
        : score([], []),
      checks,
    };
  } catch (e) {
    const empty = score([], []);
    const metrics = Object.fromEntries(METRICS.map((m) => [m, empty])) as Record<Metric, Scored>;
    return { name: c.name, ms: Date.now() - started, ...metrics, checks: [], error: String(e) };
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

const only = process.argv[2];
const results: CaseResult[] = [];
for (const c of CASES.filter((x) => !only || x.name.includes(only))) results.push(await runCase(c));

const total = (k: Metric) =>
  results.reduce((acc, r) => ({ tp: acc.tp + r[k].tp, fp: acc.fp + r[k].fp, fn: acc.fn + r[k].fn }), {
    tp: 0,
    fp: 0,
    fn: 0,
  });
const f = (n: number) => n.toFixed(3);
const cell = (c: { p: number; r: number }) => `${f(c.p)} / ${f(c.r)}`;

const lines: string[] = [
  `| Case | ms | ${METRICS.map((m) => `${m} P/R`).join(" | ")} | notes |`,
  `|---|---|${METRICS.map(() => "---").join("|")}|---|`,
];
for (const r of results) {
  const notes = [
    r.error && `ERROR ${r.error}`,
    ...METRICS.flatMap((k) => [
      r[k].missing.length ? `${k} missing: ${r[k].missing.join(", ")}` : "",
      r[k].extra.length ? `${k} extra: ${r[k].extra.join(", ")}` : "",
    ]),
    ...r.checks,
  ].filter(Boolean);
  lines.push(`| ${r.name} | ${r.ms} | ${METRICS.map((m) => cell(pr(r[m]))).join(" | ")} | ${notes.join("<br>")} |`);
}
const totals = Object.fromEntries(METRICS.map((m) => [m, pr(total(m))])) as Record<Metric, { p: number; r: number }>;
lines.push(
  `| **TOTAL** | ${results.reduce((a, r) => a + r.ms, 0)} | ${METRICS.map((m) => cell(totals[m])).join(" | ")} | |`,
);

const failures = [
  ...results.filter((r) => r.error || r.checks.length).map((r) => `${r.name}: ${r.error ?? r.checks.join("; ")}`),
  ...METRICS.flatMap((k) =>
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
