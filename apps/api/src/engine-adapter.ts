import { readFile, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { GitRepository, loadConfig, scanProject } from "@dipro/analysis-engine";
import type { analyze, loadGraph, reindex } from "@dipro/analysis-engine";
import type { AnalyzerPort, RepositoryPort } from "@dipro/application";
import type { DiproConfig } from "@dipro/domain";

export type WorkerRequest =
  | { op: "analyze"; input: Omit<Parameters<typeof analyze>[0], "signal" | "onProgress"> }
  | { op: "graph"; input: Parameters<typeof loadGraph>[0] }
  | { op: "reindex"; input: Parameters<typeof reindex>[0] };

// Source when run by tests (tsx/vitest), compiled JS from dist.
const WORKER = new URL(
  import.meta.url.endsWith(".ts") ? "./analysis-worker.ts" : "./analysis-worker.js",
  import.meta.url,
);

/**
 * One engine operation in a worker thread. Cancel sets a shared flag the pipeline checks between files, so the
 * worker stops and removes its temporary tree; it is terminated only if it does not stop within KILL_AFTER_MS.
 */
const KILL_AFTER_MS = 30_000;
function inWorker<T>(req: WorkerRequest, signal?: AbortSignal, onProgress?: (stage: string) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const abortError = () => Object.assign(new Error("Analysis cancelled"), { name: "AbortError" });
    if (signal?.aborted) return reject(abortError());
    const cancelFlag = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(WORKER, { workerData: { req, cancelFlag } });
    let killTimer: NodeJS.Timeout | undefined;
    const onAbort = () => {
      Atomics.store(cancelFlag, 0, 1);
      killTimer = setTimeout(() => void worker.terminate().then(() => reject(abortError())), KILL_AFTER_MS);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const settle = () => {
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", onAbort);
      void worker.terminate();
    };
    worker.on("message", (m: { type: string; stage?: string; value?: T; name?: string; message?: string }) => {
      if (m.type === "progress") return onProgress?.(m.stage!);
      settle();
      if (m.type === "done") resolve(m.value!);
      else reject(Object.assign(new Error(m.message), { name: m.name }));
    });
    worker.on("error", (e) => (settle(), reject(e)));
  });
}

/** Repo `.dipro/config.json` with the project's stored overrides on top. */
const merged = (projectPath: string, overrides?: Partial<DiproConfig>) =>
  overrides ? { ...loadConfig(projectPath), ...overrides } : undefined;

export const engineAnalyzer: AnalyzerPort = {
  analyze: (req) =>
    inWorker(
      {
        op: "analyze",
        input: {
          projectPath: req.projectPath,
          base: req.base,
          head: req.head,
          maxDepth: req.maxDepth,
          config: merged(req.projectPath, req.config),
        },
      },
      req.signal,
      req.onProgress,
    ),
  scan: async (p) => scanProject(p),
  checkConfig: async (p) => void loadConfig(p),
  graph: (projectPath, ref, config) =>
    inWorker({ op: "graph", input: { projectPath, ref, config: merged(projectPath, config) } }),
  reindex: (projectPath, ref, full) => inWorker({ op: "reindex", input: { projectPath, ref, full } }),
};

export const gitRepository: RepositoryPort = {
  async realDir(path) {
    try {
      const real = await realpath(path);
      return (await stat(real)).isDirectory() ? real : null;
    } catch {
      return null;
    }
  },
  isGitRepo: (path) =>
    new GitRepository(path)
      .assertRepo()
      .then(() => true)
      .catch(() => false),
  branches: (path) => new GitRepository(path).branches(),
  commits: (path, ref, limit) => new GitRepository(path).commits(ref, limit),
  async readFile(projectPath, commit, file) {
    const git = new GitRepository(projectPath);
    // `rev:./path` is relative to the project dir; git itself refuses paths that leave the repository.
    if (commit) return git.show(commit, `./${file}`);
    const top = (await git.run(["rev-parse", "--show-toplevel"])).trim();
    const real = await realpath(join(projectPath, file)).catch(() => null);
    if (!real || !real.startsWith(top + sep)) return null; // working tree: stay inside the repository
    return readFile(real, "utf8");
  },
  fileDiff: (projectPath, base, head, file) => new GitRepository(projectPath).fileDiff(base, head, file),
  async diff(path, base, head) {
    const git = new GitRepository(path);
    const h = head ? await git.resolve(head) : null;
    return git.diff(h ? await git.mergeBase(await git.resolve(base), h) : await git.resolve(base), h);
  },
};
