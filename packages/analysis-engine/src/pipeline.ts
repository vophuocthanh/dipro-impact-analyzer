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
  onProgress?: (stage: string) => void;
}

const SOURCE = /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/;
const SOURCE_EXT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/;

export async function analyze(input: AnalyzeInput): Promise<AnalysisResult> {
  const started = Date.now();
  const deadline = started + (input.timeoutMs ?? 600_000);
  // Checked between files too: the index build is synchronous, so timers/abort events can't interrupt it.
  const checkpoint = () => {
    input.signal?.throwIfAborted();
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

  const projectPath = await realpath(input.projectPath);
  const probe = new GitRepository(projectPath);
  await probe.assertRepo();
  const gitRoot = await realpath((await probe.run(["rev-parse", "--show-toplevel"])).trim());
  // Run git from the repo root: from a subfolder, `git archive` would only export that subfolder.
  const git = new GitRepository(gitRoot);
  const prefix = relative(gitRoot, projectPath).split(sep).join("/");
  const toProject = (p: string) => (prefix ? (p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : null) : p);
  const toGit = (p: string) => (prefix ? `${prefix}/${p}` : p);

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

  const maxFileBytes = input.maxFileBytes ?? 1_000_000;
  const cacheDir = input.cacheDir === false ? null : (input.cacheDir ?? join(homedir(), ".dipro", "cache"));
  const key = headCommit ? cacheKey(headCommit, prefix, maxFileBytes) : null;
  let cacheHit = false;

  const index: CodeIndex = await stage("index", async () => {
    if (cacheDir && key) {
      const cached = await loadIndex(cacheDir, key);
      if (cached) {
        cacheHit = true;
        return cached;
      }
    }
    if (!headCommit) return buildIndex(projectPath, { maxFileBytes, checkpoint });
    const tree = await git.exportTree(headCommit);
    try {
      const root = join(tree.dir, prefix);
      // Reuse installed deps so tsconfig `extends` and package types resolve; monorepos keep them at the root too.
      for (const level of new Set([prefix, ""])) {
        const src = join(gitRoot, level, "node_modules");
        const dst = join(tree.dir, level, "node_modules");
        if (existsSync(src) && existsSync(join(tree.dir, level)) && !existsSync(dst)) await symlink(src, dst, "dir");
      }
      const built = buildIndex(root, { maxFileBytes, checkpoint });
      if (cacheDir && key) await saveIndex(cacheDir, key, built);
      return built;
    } finally {
      await tree.cleanup();
    }
  });

  const headText = (path: string) =>
    headCommit ? git.show(headCommit, toGit(path)) : readFile(join(projectPath, path), "utf8").catch(() => null);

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
      if (!SOURCE.test(f.path) || f.path.split("/").some((p) => IGNORED_DIRS.includes(p))) continue;
      const beforePath = f.oldPath ?? f.path;
      const beforeText = f.status === "added" ? null : await git.show(baseCommit, toGit(beforePath));
      const before = beforeText === null ? [] : extractSymbolsFromText(beforePath, beforeText);
      let after = f.status === "deleted" ? [] : (byFile.get(f.path) ?? []);
      if (f.status !== "deleted" && after.length === 0) {
        // File outside the indexed set (e.g. excluded or skipped): still diff it, it just has no graph edges.
        const text = await headText(f.path);
        if (text !== null) after = extractSymbolsFromText(f.path, text);
      }
      out.push(...diffSymbols(before, after, f.path));
    }
    return out;
  });

  const { edges, limits } = linkBrokenImports(index, changedFiles, changedSymbols);

  const { impactFindings, cycles } = await stage("impact", () => ({
    impactFindings: traceImpact(changedSymbols, edges, index.symbols, { maxDepth: input.maxDepth }),
    cycles: findCycles(edges),
  }));

  const touched = new Map<string, string>();
  for (const c of changedSymbols) if (!touched.has(c.filePath)) touched.set(c.filePath, c.symbolId);
  for (const f of impactFindings) if (!touched.has(f.affectedFile)) touched.set(f.affectedFile, f.affectedSymbolId);

  return {
    projectPath,
    baseRef: input.base,
    headRef: input.head ?? "WORKING_TREE",
    baseCommit,
    headCommit: headCommit ?? "WORKING_TREE",
    changedFiles,
    changedSymbols,
    impactFindings,
    affectedRoutes: affectedRoutes(detectRoutes(index.files), touched, index.middleware),
    cycles,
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
