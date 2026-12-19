import {
  type AnalysisRecord,
  type AnalysisResult,
  type DependencyKind,
  type DiproConfig,
  type FeedbackVerdict,
  findingFingerprint,
  type ImpactFindingView,
  isSecretPath,
} from "@dipro/domain";
import { AppError, notFound } from "./errors.ts";
import type { AnalysisEvents } from "./events.ts";
import { findPath, queryGraph } from "./graph-query.ts";
import { compareResults, projectTrends } from "./history.ts";
import type { AiPort, AnalyzerPort, JobRunnerPort, RepositoryPort, StoragePort } from "./ports.ts";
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
  /** Unset = AI off. */
  ai?: AiPort;
}

export const GRAPH_MAX_NODES = 500;
/** Longest source excerpt one request may read. */
export const SOURCE_MAX_LINES = 400;
export const GRAPH_MAX_DEPTH = 5;
export const RISK_SCORE_NOTE =
  "Risk score: an internal review priority from deterministic rules (sum of weight × value, capped at 100). It is not a probability of a bug.";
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

  /**
   * Files of a completed run that may be read through the API: those the result names (changed, affected,
   * evidence, routes, tests), never secrets. Arbitrary repository files are out of reach.
   */
  async function readableFile(analysisId: string, file: string) {
    const r = await run(analysisId);
    const res = await result(analysisId);
    if (isSecretPath(file)) throw new AppError("forbidden", "secret files are never served");
    const named = new Set<string>([
      ...res.changedFiles.flatMap((f) => [f.path, ...(f.oldPath ? [f.oldPath] : [])]),
      ...res.impactFindings.flatMap((f) => [f.affectedFile, ...f.evidence.map((e) => e.filePath)]),
      ...res.changedSymbols.map((s) => s.filePath),
      ...res.affectedRoutes.map((x) => x.filePath),
      ...res.relatedTests.map((t) => t.filePath),
    ]);
    if (!named.has(file)) throw new AppError("not_found", "file is not part of this analysis");
    const p = await project(r.projectId);
    return { p, res, head: res.headCommit === "WORKING_TREE" ? null : res.headCommit };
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
    /** M06.8 / M11.9: two completed runs of one project, ordered earlier → later whatever order they are given in. */
    async compareAnalyses(id: string, otherId: string) {
      const [a, b] = await Promise.all([run(id), run(otherId)]);
      if (a.projectId !== b.projectId) throw new AppError("invalid", "runs belong to different projects");
      const [earlier, later] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
      const [re, rl] = await Promise.all([result(earlier.id), result(later.id)]);
      return { earlier, later, ...compareResults(re, rl) };
    },
    /** M06.8 across the latest completed runs of a project. */
    async getTrends(projectId: string, runs = 20) {
      await project(projectId);
      const done = (await storage.listRuns(projectId, 200)).filter((r) => r.status === "completed").slice(0, runs);
      const results = (await Promise.all(done.map((r) => storage.getRunResult(r.id)))).filter(
        (r): r is AnalysisResult => r !== null,
      );
      return projectTrends(results);
    },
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
      const slice = all.slice(page.offset, page.offset + page.limit);
      const fps = slice.map(findingFingerprint);
      const verdicts = fps.length ? await storage.getFeedback((await run(id)).projectId, fps) : {};
      const items: ImpactFindingView[] = slice.map((f, i) => ({
        ...f,
        fingerprint: fps[i]!,
        feedback: verdicts[fps[i]!] ?? null,
      }));
      return { total: all.length, items, affectedRoutes: r.affectedRoutes, apiCalls: r.apiCalls };
    },
    /** Kept per project and fingerprint, so a later run of the same change shows it again (P4.8). */
    async setFeedback(projectId: string, fingerprint: string, verdict: FeedbackVerdict | null) {
      await project(projectId);
      await storage.setFeedback(projectId, fingerprint, verdict);
      return { fingerprint, feedback: verdict };
    },
    /** Lines `from..to` (1-based, inclusive) of a file as the run saw it: the head commit, or the working tree. */
    async getSource(id: string, q: { path: string; from: number; to: number }) {
      const { p, head } = await readableFile(id, q.path);
      const text = await repo.readFile(p.path, head, q.path);
      if (text === null) throw notFound("file at this revision");
      const lines = text.split("\n");
      const from = Math.max(1, q.from);
      const to = Math.min(lines.length, q.to, from + SOURCE_MAX_LINES - 1);
      return {
        path: q.path,
        commit: head ?? "WORKING_TREE",
        from,
        to,
        totalLines: lines.length,
        lines: lines.slice(from - 1, to),
      };
    },
    async getFileDiff(id: string, path: string) {
      const { p, res, head } = await readableFile(id, path);
      if (!res.changedFiles.some((f) => f.path === path)) throw new AppError("not_found", "file did not change");
      return { path, diff: await repo.fileDiff(p.path, res.baseCommit, head, path) };
    },
    async getTests(id: string) {
      const r = await result(id);
      return {
        relatedTests: r.relatedTests,
        untestedSymbols: r.untestedSymbols,
        testInventory: r.testInventory ?? null,
      };
    },
    /** M07 / M10.2. Empty for runs saved before risk scoring existed. */
    async getRisks(id: string) {
      const r = await result(id);
      return { risks: r.risks ?? [], hotspots: r.hotspots ?? [], scoreNote: RISK_SCORE_NOTE };
    },
    /** Phase 6: stored insights, and whether AI can generate them. */
    async getInsights(id: string) {
      const r = await result(id);
      return {
        enabled: !!d.ai,
        provider: d.ai?.provider ?? null,
        model: d.ai?.model ?? null,
        insights: r.ai ?? null,
      };
    },
    /** P6.4: generates (or reuses the cached) insights and stores them with the run. */
    async generateInsights(id: string, signal?: AbortSignal) {
      if (!d.ai) throw new AppError("unavailable", "AI is turned off (set DIPRO_AI=claude to turn it on)");
      const rec = await run(id);
      const res = await result(id);
      const p = await project(rec.projectId);
      const sendSource = p.config?.redactSource === false;
      const { insights, cached } = await d.ai.insights({
        result: res,
        sendSource,
        readFile: (commit, file) => (isSecretPath(file) ? Promise.resolve(null) : repo.readFile(p.path, commit, file)),
        signal,
      });
      await storage.setRunInsights(id, insights);
      return { insights, cached };
    },
    /** M06.5 */
    async getState(id: string) {
      return { affectedState: (await result(id)).affectedState ?? [] };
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
