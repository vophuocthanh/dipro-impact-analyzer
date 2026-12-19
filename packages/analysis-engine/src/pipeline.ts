import { existsSync } from "node:fs";
import { readFile, realpath, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, relative, sep } from "node:path";
import type {
  AnalysisLimit,
  AnalysisResult,
  ChangedFile,
  ChangedSymbol,
  CodeSymbol,
  DependencyEdge,
  DiproConfig,
} from "@dipro/domain";
import { GitRepository } from "./git/git.ts";
import {
  buildIndex,
  extractSymbolsFromText,
  IGNORED_DIRS,
  moduleId,
  type CodeIndex,
} from "./code-intelligence/indexer.ts";
import { diffSymbols } from "./code-intelligence/symbol-diff.ts";
import { detectRoutes } from "./code-intelligence/routes.ts";
import { affectedRoutes, findCycles, traceImpact } from "./impact/traverse.ts";
import { cacheKey, loadIndex, saveIndex } from "./cache/index-cache.ts";
import { CACHE_WRITE_RULE, classifyFile, classifySymbol } from "./classify/classify.ts";
import { linkApiCalls } from "./impact/api.ts";
import { relatedTests, testInventory } from "./impact/tests.ts";
import { affectedStateOf, assessRisk } from "./risk/risk.ts";
import { loadConfig, matchesAny } from "./project/config.ts";
import { usedWorkspacePackages } from "./project/workspace.ts";

export interface AnalyzeInput {
  projectPath: string;
  base: string;
  /** Omit to analyze local changes (working tree vs base). */
  head?: string;
  maxDepth?: number;
  /** Index cache directory; `false` disables. Default `~/.dipro/cache`. Only commit snapshots are cached. */
  cacheDir?: string | false;
  maxFileBytes?: number;
  /** Whole-analysis budget. Default 10 minutes. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /**
   * Cancel flag shared with another thread (`Int32Array` over a SharedArrayBuffer, non-zero = cancel). A worker
   * busy building the index cannot receive abort events, but it reads this at every checkpoint and still cleans up.
   */
  cancelFlag?: Int32Array;
  onProgress?: (stage: string) => void;
  /** Defaults to the project's `.dipro/config.json` (working tree). */
  config?: DiproConfig;
}

interface Repo {
  projectPath: string;
  gitRoot: string;
  git: GitRepository;
  /** Project folder relative to the repo root ("" at the root). */
  prefix: string;
}

async function openRepo(path: string): Promise<Repo> {
  const projectPath = await realpath(path);
  const probe = new GitRepository(projectPath);
  await probe.assertRepo();
  const gitRoot = await realpath((await probe.run(["rev-parse", "--show-toplevel"])).trim());
  // Run git from the repo root: from a subfolder, `git archive` would only export that subfolder.
  return {
    projectPath,
    gitRoot,
    git: new GitRepository(gitRoot),
    prefix: relative(gitRoot, projectPath).split(sep).join("/"),
  };
}

interface SnapshotOptions {
  maxFileBytes: number;
  config: DiproConfig;
  cacheDir: string | null;
  /** Ignore a cached snapshot and overwrite it. */
  rebuild?: boolean;
  checkpoint?: () => void;
}

/** Index of a commit (exported with `git archive`, cached) or, with `commit` null, of the working tree. */
async function indexSnapshot(
  repo: Repo,
  commit: string | null,
  o: SnapshotOptions,
): Promise<{ index: CodeIndex; cacheHit: boolean }> {
  const { gitRoot, prefix, git } = repo;
  // Risk weights do not change the index: keep them out of the key so tuning them reuses the snapshot.
  const key = commit
    ? cacheKey(commit, prefix, o.maxFileBytes, JSON.stringify({ ...o.config, risk: undefined }))
    : null;
  if (o.cacheDir && key && !o.rebuild) {
    const cached = await loadIndex(o.cacheDir, key);
    if (cached) return { index: cached, cacheHit: true };
  }
  const opts = { maxFileBytes: o.maxFileBytes, checkpoint: o.checkpoint, config: o.config };
  if (!commit)
    return {
      index: buildIndex(repo.projectPath, { ...opts, workspace: usedWorkspacePackages(repo.projectPath, gitRoot) }),
      cacheHit: false,
    };
  const tree = await git.exportTree(commit);
  try {
    // Real path: TypeScript reports resolved files by real path (macOS tmp is behind the /var symlink).
    const treeDir = await realpath(tree.dir);
    const root = join(treeDir, prefix);
    // Reuse installed deps so tsconfig `extends` and package types resolve; monorepos keep them at the root too.
    for (const level of new Set([prefix, ""])) {
      const src = join(gitRoot, level, "node_modules");
      const dst = join(tree.dir, level, "node_modules");
      if (existsSync(src) && existsSync(join(tree.dir, level)) && !existsSync(dst)) await symlink(src, dst, "dir");
    }
    const index = buildIndex(root, { ...opts, workspace: usedWorkspacePackages(root, treeDir) });
    if (o.cacheDir && key) await saveIndex(o.cacheDir, key, index);
    return { index, cacheHit: false };
  } finally {
    await tree.cleanup();
  }
}

const defaultCacheDir = (dir: string | false | undefined) =>
  dir === false ? null : (dir ?? join(homedir(), ".dipro", "cache"));

/** Symbol graph of a commit (cached snapshot when available), for graph queries. */
export async function loadGraph(input: {
  projectPath: string;
  ref?: string;
  cacheDir?: string | false;
  config?: DiproConfig;
}): Promise<{ commit: string; symbols: CodeSymbol[]; edges: DependencyEdge[] }> {
  const repo = await openRepo(input.projectPath);
  const commit = await repo.git.resolve(input.ref ?? "HEAD");
  const { index } = await indexSnapshot(repo, commit, {
    maxFileBytes: 1_000_000,
    config: input.config ?? loadConfig(repo.projectPath),
    cacheDir: defaultCacheDir(input.cacheDir),
  });
  return { commit, symbols: [...index.symbols.values()], edges: index.edges };
}

/** M01.5 rebuild the index snapshot of a commit (V1: full rebuild; `full` also ignores an existing snapshot). */
export async function reindex(input: {
  projectPath: string;
  ref?: string;
  full?: boolean;
  cacheDir?: string | false;
  maxFileBytes?: number;
}): Promise<{ commit: string; files: number; symbols: number; edges: number; durationMs: number; cacheHit: boolean }> {
  const started = Date.now();
  const repo = await openRepo(input.projectPath);
  const commit = await repo.git.resolve(input.ref ?? "HEAD");
  const { index, cacheHit } = await indexSnapshot(repo, commit, {
    maxFileBytes: input.maxFileBytes ?? 1_000_000,
    config: loadConfig(repo.projectPath),
    cacheDir: defaultCacheDir(input.cacheDir),
    rebuild: input.full,
  });
  return {
    commit,
    files: index.files.length,
    symbols: index.symbols.size,
    edges: index.edges.length,
    durationMs: Date.now() - started,
    cacheHit,
  };
}

const SOURCE = /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;
const SOURCE_EXT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/;

export async function analyze(input: AnalyzeInput): Promise<AnalysisResult> {
  const started = Date.now();
  const deadline = started + (input.timeoutMs ?? 600_000);
  // Checked between files too: the index build is synchronous, so timers/abort events can't interrupt it.
  const checkpoint = () => {
    input.signal?.throwIfAborted();
    if (input.cancelFlag && Atomics.load(input.cancelFlag, 0))
      throw Object.assign(new Error("Analysis cancelled"), { name: "AbortError" });
    if (Date.now() > deadline)
      throw Object.assign(new Error(`Analysis exceeded ${input.timeoutMs ?? 600_000} ms`), { name: "TimeoutError" });
  };
  const stages: Record<string, number> = {};
  let rssPeak = process.memoryUsage().rss;
  const stage = async <T>(name: string, fn: () => Promise<T> | T): Promise<T> => {
    checkpoint();
    input.onProgress?.(name);
    const t = performance.now();
    try {
      return await fn();
    } finally {
      stages[name] = Math.round(performance.now() - t);
      rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
    }
  };

  const repo = await openRepo(input.projectPath);
  const { projectPath, gitRoot, git, prefix } = repo;
  const config = input.config ?? loadConfig(projectPath);
  // Files of workspace packages are part of the analysis (ids `../../packages/ui/...`).
  // shortcut: package dirs come from the working tree, not the compared commits; fine unless packages move.
  const wsDirs = usedWorkspacePackages(projectPath, gitRoot).map(
    (w) => relative(gitRoot, w.dir).split(sep).join("/") + "/",
  );
  const toProject = (p: string) => {
    if (!prefix) return p;
    if (p.startsWith(prefix + "/")) return p.slice(prefix.length + 1);
    return wsDirs.some((d) => p.startsWith(d)) ? posix.relative(prefix, p) : null;
  };
  const toGit = (p: string) => (prefix ? posix.normalize(posix.join(prefix, p)) : p);

  const { headCommit, baseCommit, changedFiles } = await stage("git_diff", async () => {
    const headCommit = input.head ? await git.resolve(input.head) : null;
    const baseResolved = await git.resolve(input.base);
    const baseCommit = headCommit ? await git.mergeBase(baseResolved, headCommit) : baseResolved;
    const changedFiles: ChangedFile[] = (await git.diff(baseCommit, headCommit)).flatMap((f) => {
      const path = toProject(f.path);
      if (path === null) return [];
      const oldPath = f.oldPath ? (toProject(f.oldPath) ?? undefined) : undefined;
      return [{ ...f, path, oldPath }];
    });
    return { headCommit, baseCommit, changedFiles };
  });

  const { index, cacheHit } = await stage("index", () =>
    indexSnapshot(repo, headCommit, {
      maxFileBytes: input.maxFileBytes ?? 1_000_000,
      config,
      cacheDir: defaultCacheDir(input.cacheDir),
      checkpoint,
    }),
  );

  const headText = (path: string) =>
    headCommit ? git.show(headCommit, toGit(path)) : readFile(join(projectPath, path), "utf8").catch(() => null);

  // Query cache writes per symbol (TanStack `invalidateQueries`, `setQueryData`), to see whether a change touches one.
  const cacheWrites = new Map<string, { line: number; endLine?: number }[]>();
  for (const s of index.state)
    if (s.kind === "query_key")
      for (const w of s.writers) cacheWrites.set(w.symbolId, [...(cacheWrites.get(w.symbolId) ?? []), w]);

  const changedSymbols = await stage("symbol_diff", async () => {
    const out: ChangedSymbol[] = [];
    const byFile = new Map<string, CodeSymbol[]>();
    for (const s of index.symbols.values()) {
      const list = byFile.get(s.filePath);
      if (list) list.push(s);
      else byFile.set(s.filePath, [s]);
    }
    for (const f of changedFiles) {
      checkpoint();
      if (!SOURCE.test(f.path) || f.path.split("/").some((p) => IGNORED_DIRS.includes(p))) {
        f.categories = classifyFile(f.path, config.testDirs);
        continue;
      }
      if (matchesAny(f.path, config.ignore)) continue; // listed as a changed file, not analyzed
      const beforePath = f.oldPath ?? f.path;
      const beforeText = f.status === "added" ? null : await git.show(baseCommit, toGit(beforePath));
      const before = beforeText === null ? [] : extractSymbolsFromText(beforePath, beforeText);
      const afterText = f.status === "deleted" ? null : await headText(f.path);
      let after = f.status === "deleted" ? [] : (byFile.get(f.path) ?? []);
      // File outside the indexed set (e.g. excluded or skipped): still diff it, it just has no graph edges.
      if (afterText !== null && after.length === 0) after = extractSymbolsFromText(f.path, afterText);
      for (const symbol of diffSymbols(before, after, f.path)) {
        const categories = classifySymbol({
          symbol,
          beforeText,
          afterText,
          apiCalls: index.apiCalls,
          testDirs: config.testDirs,
          cacheWrites: cacheWrites.get(symbol.symbolId),
        });
        out.push(categories.length ? { ...symbol, categories } : symbol);
      }
    }
    return out;
  });

  const linked = linkBrokenImports(index, changedFiles, changedSymbols);
  const { limits } = linked;
  const routes = detectRoutes(index.files);
  const api = linkApiCalls(index.apiCalls, routes, index.symbols);
  // A query reader depends on a writer's cache write, not on the rest of the writer: keep the edge only when the
  // change touches the write itself (a new mutation payload does not change which entries get invalidated).
  const writesChanged = new Set(
    changedSymbols.filter((c) => c.categories?.some((k) => k.rule === CACHE_WRITE_RULE)).map((c) => c.symbolId),
  );
  const edges = [...linked.edges, ...api.edges].filter(
    (e) => e.kind !== "state" || !cacheWrites.has(e.to) || writesChanged.has(e.to),
  );

  const { impactFindings, cycles } = await stage("impact", () => ({
    impactFindings: traceImpact(changedSymbols, edges, index.symbols, { maxDepth: input.maxDepth }),
    cycles: findCycles(edges),
  }));
  const zone = new Set([...changedSymbols.map((c) => c.symbolId), ...impactFindings.map((f) => f.affectedSymbolId)]);
  const tests = relatedTests(changedSymbols, impactFindings, index.files, config.testDirs);
  const inventory = testInventory(index.files, config.testDirs);
  const stateWriters = new Set(
    changedSymbols.map((c) => c.symbolId).filter((id) => !cacheWrites.has(id) || writesChanged.has(id)),
  );
  const affectedState = affectedStateOf(index.state, stateWriters, zone);

  const touched = new Map<string, string>();
  for (const c of changedSymbols) if (!touched.has(c.filePath)) touched.set(c.filePath, c.symbolId);
  for (const f of impactFindings) if (!touched.has(f.affectedFile)) touched.set(f.affectedFile, f.affectedSymbolId);

  const routesHit = affectedRoutes(routes, touched, index.middleware);
  const { risks, hotspots } = assessRisk({
    changedFiles,
    changedSymbols,
    impactFindings,
    affectedRoutes: routesHit,
    untestedSymbols: tests.untestedSymbols,
    testFiles: inventory.files,
    affectedState,
    middleware: index.middleware,
    testDirs: config.testDirs,
    weights: config.risk?.weights,
  });

  return {
    projectPath,
    baseRef: input.base,
    headRef: input.head ?? "WORKING_TREE",
    baseCommit,
    headCommit: headCommit ?? "WORKING_TREE",
    changedFiles,
    changedSymbols,
    impactFindings,
    affectedRoutes: routesHit,
    cycles,
    apiCalls: api.calls.filter((c) => zone.has(c.symbolId)),
    relatedTests: tests.relatedTests,
    untestedSymbols: tests.untestedSymbols,
    testInventory: inventory,
    affectedState,
    risks,
    hotspots,
    limits,
    stats: {
      files: index.files.length,
      symbols: index.symbols.size,
      edges: edges.length,
      durationMs: Date.now() - started,
      stages,
      rssPeakMB: Math.round(rssPeak / 1e6),
      cacheHit,
    },
    createdAt: new Date().toISOString(),
  };
}

/**
 * An import that no longer resolves because its target was deleted or renamed away breaks the whole importing
 * module: every symbol in that file gets an edge to the removed module, and the import leaves the limits list.
 */
function linkBrokenImports(
  index: CodeIndex,
  changedFiles: ChangedFile[],
  changedSymbols: ChangedSymbol[],
): { edges: DependencyEdge[]; limits: AnalysisLimit[] } {
  const gone = new Map<string, string>(); // path without extension -> project path
  for (const f of changedFiles) {
    const p = f.status === "deleted" ? f.path : f.status === "renamed" ? f.oldPath : undefined;
    if (p && SOURCE.test(p)) gone.set(p.replace(SOURCE_EXT, ""), p);
  }
  if (!gone.size) return { edges: index.edges, limits: index.limits };

  const edges = [...index.edges];
  const limits: AnalysisLimit[] = [];
  const bySymbolFile = new Map<string, string[]>();
  for (const s of index.symbols.values()) {
    const list = bySymbolFile.get(s.filePath);
    if (list) list.push(s.id);
    else bySymbolFile.set(s.filePath, [s.id]);
  }

  for (const l of index.limits) {
    const target =
      l.kind === "unresolved-import" && l.specifier ? matchGone(l.specifier, l.filePath, index, gone) : undefined;
    if (!target) {
      limits.push(l);
      continue;
    }
    const removed = moduleId(target);
    if (!changedSymbols.some((c) => c.symbolId === removed))
      changedSymbols.push({ symbolId: removed, name: "*", kind: "module", filePath: target, changes: ["removed"] });
    for (const from of bySymbolFile.get(l.filePath) ?? [moduleId(l.filePath)])
      edges.push({
        from,
        to: removed,
        kind: "imports",
        confidence: 1,
        evidence: { filePath: l.filePath, line: l.line ?? 1, extractionMethod: "broken-import" },
      });
  }
  return { edges, limits };
}

function matchGone(spec: string, fromFile: string, index: CodeIndex, gone: Map<string, string>): string | undefined {
  const bare = spec.replace(SOURCE_EXT, "");
  const candidates = bare.startsWith(".")
    ? [posix.join(posix.dirname(fromFile), bare)]
    : index.aliases.flatMap((a) =>
        a.prefix && bare.startsWith(a.prefix) ? a.targets.map((t) => posix.join(t, bare.slice(a.prefix.length))) : [],
      );
  for (const c of candidates) {
    const hit = gone.get(c) ?? gone.get(`${c}/index`);
    if (hit) return hit;
  }
  return undefined;
}
