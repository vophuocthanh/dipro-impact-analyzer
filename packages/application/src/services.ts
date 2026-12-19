import type { AnalysisRecord, AnalysisResult, DependencyKind, DiproConfig } from "@dipro/domain";
import { AppError, notFound } from "./errors.ts";
import type { AnalysisEvents } from "./events.ts";
import { findPath, queryGraph } from "./graph-query.ts";
import type { AnalyzerPort, JobRunnerPort, RepositoryPort, StoragePort } from "./ports.ts";
import { redactSource } from "./save-analysis.ts";

export interface ServiceDeps {
  storage: StoragePort;
  analyzer: AnalyzerPort;
  repo: RepositoryPort;
  jobs: JobRunnerPort;
  events: AnalysisEvents;
  /** Real paths of directories projects may live in (P3.8). */
  allowedRoots: string[];
  /** Waiting analyses beyond this are refused (503) instead of piling up. */
  maxQueue?: number;
}

export const GRAPH_MAX_NODES = 500;
export const GRAPH_MAX_DEPTH = 5;
const UNFINISHED = new Set<AnalysisRecord["status"]>(["pending", "running"]);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Use cases of the HTTP API (P3.1). Framework-free: adapters validate input and map AppError codes. */
export function createServices(d: ServiceDeps) {
  const { storage, analyzer, repo, jobs, events } = d;
  const maxQueue = d.maxQueue ?? 20;
  /** Unfinished run per identical request: a second user asking the same thing joins the first run. */
  const inFlight = new Map<string, Promise<AnalysisRecord>>();

  const project = async (id: string) => (await storage.getProject(id)) ?? Promise.reject(notFound("project"));
  const run = async (id: string) => (await storage.getRun(id)) ?? Promise.reject(notFound("analysis"));
  const result = async (id: string): Promise<AnalysisResult> => {
    const r = await run(id);
    const res = r.status === "completed" ? await storage.getRunResult(id) : null;
    if (!res) throw new AppError("conflict", `analysis is ${r.status}, no result`);
    return res;
  };

  /** Real path inside an allowed root; symlinks are resolved first, so a link cannot escape the roots. */
  async function allowedPath(path: string): Promise<string> {
    const real = await repo.realDir(path);
    if (!real) throw new AppError("invalid", `not a directory: ${path}`);
    const inside = d.allowedRoots.some((r) => real === r || real.startsWith(r.endsWith("/") ? r : `${r}/`));
    if (!inside) throw new AppError("forbidden", `path is outside the allowed roots (${d.allowedRoots.join(", ")})`);
    return real;
  }

  async function finish(id: string, status: AnalysisRecord["status"], error: string | null = null) {
    await storage.updateRun(id, { status, error, stage: null, finishedAt: new Date().toISOString() });
    events.publish(id, { type: "status", status, error });
  }

  return {
    async registerProject(path: string) {
      const real = await allowedPath(path);
      if (!(await repo.isGitRepo(real))) throw new AppError("invalid", `not a git repository: ${real}`);
      await analyzer.checkConfig(real).catch((e) => Promise.reject(new AppError("invalid", message(e))));
      const id = await storage.saveProject(await analyzer.scan(real));
      return project(id);
    },
    listProjects: () => storage.listProjects(),
    getProject: project,
    async updateProject(id: string, patch: { name?: string; config?: Partial<DiproConfig> | null }) {
      return (await storage.updateProject(id, patch)) ?? Promise.reject(notFound("project"));
    },
    async deleteProject(id: string) {
      if (!(await storage.deleteProject(id))) throw notFound("project");
    },
    async rescan(id: string) {
      const p = await project(id);
      await storage.saveProject(await analyzer.scan(p.path));
      return project(id);
    },
    async reindex(id: string, ref: string, full: boolean) {
      return analyzer.reindex((await project(id)).path, ref, full);
    },
    async branches(id: string) {
      return repo.branches((await project(id)).path);
    },
    async commits(id: string, ref: string, limit: number) {
      return repo.commits((await project(id)).path, ref, limit);
    },
    async diff(id: string, base: string, head?: string) {
      return repo.diff((await project(id)).path, base, head);
    },

    async startAnalysis(projectId: string, req: { base: string; head?: string; maxDepth?: number }) {
      const p = await project(projectId);
      // The working tree can change between two clicks, so only ref-to-ref requests are shared.
      const key = req.head ? JSON.stringify([projectId, req.base, req.head, req.maxDepth ?? null]) : null;
      // Checked and reserved with no await in between, so simultaneous identical requests cannot both create a run.
      const joined = key ? inFlight.get(key) : undefined;
      if (joined) {
        const existing = await storage.getRun((await joined).id);
        if (existing && UNFINISHED.has(existing.status)) return { ...existing, reused: true };
      }
      // Cap check and enqueue are synchronous (the id is ours, the row is written after), so simultaneous
      // requests cannot all see room in the queue.
      if (jobs.queued() >= maxQueue)
        throw new AppError("unavailable", `analysis queue is full (${maxQueue} waiting), retry later`);
      const id = globalThis.crypto.randomUUID();
      const created = storage.createRun({
        id,
        projectId,
        baseRef: req.base,
        headRef: req.head ?? "WORKING_TREE",
      });
      if (key) inFlight.set(key, created);
      const release = () => key && inFlight.get(key) === created && inFlight.delete(key);
      jobs.enqueue(id, async (signal) => {
        try {
          await execute(await created, signal);
        } finally {
          release();
        }
      });
      return { ...(await created), reused: false };

      async function execute(rec: AnalysisRecord, signal: AbortSignal) {
        if (signal.aborted) return finish(rec.id, "cancelled");
        await storage.updateRun(rec.id, { status: "running" });
        events.publish(rec.id, { type: "status", status: "running" });
        try {
          const res = await analyzer.analyze({
            projectPath: p.path,
            base: req.base,
            head: req.head,
            maxDepth: req.maxDepth,
            config: p.config ?? undefined,
            signal,
            onProgress: (stage) => {
              events.publish(rec.id, { type: "stage", stage });
              void storage.updateRun(rec.id, { stage }).catch(() => undefined);
            },
          });
          // ADR-004: redact unless the project explicitly opted out.
          await storage.completeRun(rec.id, p.config?.redactSource === false ? res : redactSource(res));
          events.publish(rec.id, { type: "status", status: "completed" });
        } catch (e) {
          await finish(rec.id, signal.aborted ? "cancelled" : "failed", signal.aborted ? null : message(e));
        }
      }
    },
    async analysisStatus(id: string) {
      const { status, stage, error } = await run(id);
      return { status, stage, error, queuePosition: status === "pending" ? jobs.position(id) : null };
    },
    listAnalyses: async (projectId: string, limit = 50) => (
      await project(projectId),
      storage.listRuns(projectId, limit)
    ),
    getAnalysis: run,
    async cancelAnalysis(id: string) {
      const r = await run(id);
      if (!UNFINISHED.has(r.status)) throw new AppError("conflict", `analysis is already ${r.status}`);
      // Not known to this process (left over from a crash): record the cancel directly.
      if (!jobs.cancel(id)) await finish(id, "cancelled");
    },
    getResult: result,
    async getChanges(id: string) {
      const r = await result(id);
      return { changedFiles: r.changedFiles, changedSymbols: r.changedSymbols };
    },
    async getImpacts(id: string, page: { offset: number; limit: number; kind?: string }) {
      const r = await result(id);
      const all = page.kind ? r.impactFindings.filter((f) => f.affectedKind === page.kind) : r.impactFindings;
      return {
        total: all.length,
        items: all.slice(page.offset, page.offset + page.limit),
        affectedRoutes: r.affectedRoutes,
        apiCalls: r.apiCalls,
      };
    },
    async getTests(id: string) {
      const r = await result(id);
      return { relatedTests: r.relatedTests, untestedSymbols: r.untestedSymbols };
    },

    async graph(
      projectId: string,
      q: {
        ref: string;
        center?: string;
        depth: number;
        kinds?: DependencyKind[];
        limit: number;
        direction?: "both" | "dependencies" | "consumers";
      },
    ) {
      const p = await project(projectId);
      const g = await analyzer.graph(p.path, q.ref, p.config ?? undefined);
      const slice = queryGraph(g, {
        ...q,
        depth: Math.min(q.depth, GRAPH_MAX_DEPTH),
        limit: Math.min(q.limit, GRAPH_MAX_NODES),
      });
      return { commit: g.commit, ...slice };
    },
    async files(projectId: string, ref: string) {
      const p = await project(projectId);
      const g = await analyzer.graph(p.path, ref, p.config ?? undefined);
      return { commit: g.commit, files: [...new Set(g.symbols.map((s) => s.filePath))].sort() };
    },
    async node(projectId: string, nodeId: string, ref: string) {
      const p = await project(projectId);
      const g = await analyzer.graph(p.path, ref, p.config ?? undefined);
      const node = g.symbols.find((s) => s.id === nodeId);
      if (!node) throw notFound("node");
      return {
        commit: g.commit,
        node,
        dependencies: g.edges.filter((e) => e.from === nodeId).length,
        consumers: g.edges.filter((e) => e.to === nodeId).length,
      };
    },
    async path(projectId: string, from: string, to: string, ref: string) {
      const p = await project(projectId);
      const g = await analyzer.graph(p.path, ref, p.config ?? undefined);
      return { commit: g.commit, path: findPath(g, from, to) };
    },
    /** Startup: runs a previous process left unfinished can never complete. */
    interruptUnfinished: () => storage.interruptUnfinished(),
  };
}

export type Services = ReturnType<typeof createServices>;
