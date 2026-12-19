import type { AnalysisRecord, AnalysisResult, FeedbackVerdict, ProjectProfile, ProjectRecord } from "@dipro/domain";
import type { StoragePort } from "../src/index.ts";

/** In-memory StoragePort for use-case tests. */
export function memoryStorage() {
  const projects = new Map<string, ProjectRecord>();
  const runs = new Map<string, AnalysisRecord>();
  const results = new Map<string, AnalysisResult>();
  const saved: AnalysisResult[] = [];
  const feedback = new Map<string, FeedbackVerdict>(); // `${projectId} ${fingerprint}`
  let n = 0;
  const storage: StoragePort = {
    saveAnalysis: async (r) => (saved.push(r), `run-${++n}`),
    async saveProject(profile: ProjectProfile) {
      const existing = [...projects.values()].find((p) => p.path === profile.path);
      const id = existing?.id ?? `p-${++n}`;
      projects.set(id, {
        id,
        name: profile.name,
        path: profile.path,
        profile,
        config: existing?.config ?? null,
        createdAt: new Date().toISOString(),
      });
      return id;
    },
    listProjects: async () => [...projects.values()],
    getProject: async (id) => projects.get(id) ?? null,
    async updateProject(id, patch) {
      const p = projects.get(id);
      if (!p) return null;
      const next = {
        ...p,
        ...(patch.name ? { name: patch.name } : {}),
        ...("config" in patch ? { config: patch.config ?? null } : {}),
      };
      projects.set(id, next);
      return next;
    },
    deleteProject: async (id) => projects.delete(id),
    async createRun(r) {
      const rec: AnalysisRecord = {
        ...r,
        baseCommit: null,
        headCommit: null,
        status: "pending",
        stage: null,
        error: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
      };
      runs.set(rec.id, rec);
      return rec;
    },
    async updateRun(id, patch) {
      const r = runs.get(id);
      if (r) runs.set(id, { ...r, ...patch });
    },
    async completeRun(id, result) {
      results.set(id, result);
      const r = runs.get(id)!;
      runs.set(id, {
        ...r,
        status: "completed",
        stage: null,
        baseCommit: result.baseCommit,
        headCommit: result.headCommit,
        finishedAt: "now",
      });
    },
    getRun: async (id) => runs.get(id) ?? null,
    getRunResult: async (id) => results.get(id) ?? null,
    async setRunInsights(id, ai) {
      const r = results.get(id);
      if (r) results.set(id, { ...r, ai });
    },
    listRuns: async (projectId) => [...runs.values()].filter((r) => r.projectId === projectId),
    async interruptUnfinished() {
      let k = 0;
      for (const r of runs.values())
        if (r.status === "pending" || r.status === "running") {
          runs.set(r.id, { ...r, status: "interrupted" });
          k++;
        }
      return k;
    },
    async getFeedback(projectId, fps) {
      const out: Record<string, FeedbackVerdict> = {};
      for (const fp of fps) {
        const v = feedback.get(`${projectId} ${fp}`);
        if (v) out[fp] = v;
      }
      return out;
    },
    async setFeedback(projectId, fp, verdict) {
      if (verdict) feedback.set(`${projectId} ${fp}`, verdict);
      else feedback.delete(`${projectId} ${fp}`);
    },
  };
  return { storage, saved, runs, results, projects };
}
