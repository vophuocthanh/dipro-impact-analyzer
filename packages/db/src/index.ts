import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate as runMigrations } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import type { StoragePort } from "@dipro/application";
import {
  type AnalysisRecord,
  type AnalysisResult,
  findingFingerprint,
  type ProjectProfile,
  type ProjectRecord,
} from "@dipro/domain";
import { analysisRuns, findingFeedback, impactFindings, projects } from "./schema.ts";

export * from "./schema.ts";

export function connect(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
  const client = postgres(url, { max: 4, onnotice: () => undefined });
  return { db: drizzle(client), close: () => client.end() };
}

export type Db = ReturnType<typeof connect>["db"];

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/** Applies pending migrations (drizzle-kit generate output). Never `push` once a DB holds data (P3.6). */
export const migrate = (db: Db) => runMigrations(db, { migrationsFolder: MIGRATIONS_DIR });

/** Ids come from URLs: a malformed one is simply not found (Postgres would reject the uuid cast). */
const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toProject = (r: typeof projects.$inferSelect): ProjectRecord => ({
  id: r.id,
  name: r.name,
  path: r.path,
  profile: r.profile ?? null,
  config: r.config ?? null,
  createdAt: r.createdAt.toISOString(),
});
const toRun = (r: RunRow): AnalysisRecord => ({
  id: r.id,
  projectId: r.projectId,
  baseRef: r.baseRef,
  headRef: r.headRef,
  baseCommit: r.baseCommit,
  headCommit: r.headCommit,
  status: r.status,
  stage: r.stage,
  error: r.error,
  createdAt: r.createdAt.toISOString(),
  finishedAt: iso(r.finishedAt),
});
/** Run columns without the (large) result document. */
const runColumns = {
  id: analysisRuns.id,
  projectId: analysisRuns.projectId,
  baseRef: analysisRuns.baseRef,
  headRef: analysisRuns.headRef,
  baseCommit: analysisRuns.baseCommit,
  headCommit: analysisRuns.headCommit,
  status: analysisRuns.status,
  stage: analysisRuns.stage,
  error: analysisRuns.error,
  createdAt: analysisRuns.createdAt,
  finishedAt: analysisRuns.finishedAt,
};
type RunRow = { [K in keyof typeof runColumns]: (typeof analysisRuns.$inferSelect)[K] };

const counts = (r: AnalysisResult) => ({
  baseCommit: r.baseCommit,
  headCommit: r.headCommit,
  changedFiles: r.changedFiles.length,
  changedSymbols: r.changedSymbols.length,
  affectedSymbols: r.impactFindings.length,
  affectedRoutes: r.affectedRoutes.length,
  durationMs: r.stats.durationMs,
  result: r,
});

async function insertFindings(tx: Pick<Db, "insert">, runId: string, r: AnalysisResult) {
  const rows = r.impactFindings.map((f) => ({
    runId,
    fingerprint: findingFingerprint(f),
    sourceSymbolId: f.sourceSymbolId,
    affectedSymbolId: f.affectedSymbolId,
    affectedKind: f.affectedKind,
    impactType: f.impactType,
    depth: f.depth,
    confidence: f.confidence,
    path: f.dependencyPath,
    evidence: f.evidence,
  }));
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(impactFindings).values(rows.slice(i, i + 1000));
}

/** Postgres implementation of StoragePort. Which server (local Docker or Neon) is decided by DATABASE_URL. */
export function postgresStorage(db: Db): StoragePort {
  const getProject = async (id: string) => {
    if (!isUuid(id)) return null;
    const [r] = await db.select().from(projects).where(eq(projects.id, id));
    return r ? toProject(r) : null;
  };
  return {
    // CLI `analyze --save`: one completed run, project upserted by path.
    saveAnalysis: (r) =>
      db.transaction(async (tx) => {
        const [project] = await tx
          .insert(projects)
          .values({ name: basename(r.projectPath), path: r.projectPath })
          .onConflictDoUpdate({ target: projects.path, set: { path: r.projectPath } })
          .returning({ id: projects.id });
        const [run] = await tx
          .insert(analysisRuns)
          .values({
            projectId: project!.id,
            baseRef: r.baseRef,
            headRef: r.headRef,
            status: "completed",
            finishedAt: new Date(),
            ...counts(r),
          })
          .returning({ id: analysisRuns.id });
        await insertFindings(tx, run!.id, r);
        return run!.id;
      }),
    async saveProject(p: ProjectProfile) {
      const [row] = await db
        .insert(projects)
        .values({ name: p.name, path: p.path, profile: p })
        .onConflictDoUpdate({ target: projects.path, set: { name: p.name, profile: p } })
        .returning({ id: projects.id });
      return row!.id;
    },
    listProjects: async () => (await db.select().from(projects).orderBy(desc(projects.createdAt))).map(toProject),
    getProject,
    async updateProject(id, patch) {
      if (!isUuid(id)) return null;
      const set = {
        ...(patch.name ? { name: patch.name } : {}),
        ...("config" in patch ? { config: patch.config ?? null } : {}),
      };
      if (Object.keys(set).length) await db.update(projects).set(set).where(eq(projects.id, id));
      return getProject(id);
    },
    deleteProject: async (id) =>
      isUuid(id) && (await db.delete(projects).where(eq(projects.id, id)).returning({ id: projects.id })).length > 0,

    async createRun(r) {
      const [row] = await db
        .insert(analysisRuns)
        .values({ ...r, status: "pending" })
        .returning(runColumns);
      return toRun(row!);
    },
    async updateRun(id, patch) {
      const { finishedAt, ...rest } = patch;
      await db
        .update(analysisRuns)
        .set({ ...rest, ...(finishedAt !== undefined ? { finishedAt: finishedAt ? new Date(finishedAt) : null } : {}) })
        .where(eq(analysisRuns.id, id));
    },
    completeRun: (id, r) =>
      db.transaction(async (tx) => {
        await tx
          .update(analysisRuns)
          .set({ ...counts(r), status: "completed", stage: null, error: null, finishedAt: new Date() })
          .where(eq(analysisRuns.id, id));
        await insertFindings(tx, id, r);
      }),
    async getRun(id) {
      if (!isUuid(id)) return null;
      const [r] = await db.select(runColumns).from(analysisRuns).where(eq(analysisRuns.id, id));
      return r ? toRun(r) : null;
    },
    async setRunInsights(id, ai) {
      await db
        .update(analysisRuns)
        .set({ result: sql`jsonb_set(${analysisRuns.result}, '{ai}', ${JSON.stringify(ai)}::jsonb)` })
        .where(eq(analysisRuns.id, id));
    },
    async getRunResult(id) {
      if (!isUuid(id)) return null;
      const [r] = await db.select({ result: analysisRuns.result }).from(analysisRuns).where(eq(analysisRuns.id, id));
      return r?.result ?? null;
    },
    listRuns: async (projectId, limit) =>
      (
        await db
          .select(runColumns)
          .from(analysisRuns)
          .where(eq(analysisRuns.projectId, projectId))
          .orderBy(desc(analysisRuns.createdAt))
          .limit(limit)
      ).map(toRun),
    async getFeedback(projectId, fps) {
      if (!isUuid(projectId) || !fps.length) return {};
      const rows = await db
        .select({ fingerprint: findingFeedback.fingerprint, verdict: findingFeedback.verdict })
        .from(findingFeedback)
        .where(and(eq(findingFeedback.projectId, projectId), inArray(findingFeedback.fingerprint, fps)));
      return Object.fromEntries(rows.map((r) => [r.fingerprint, r.verdict]));
    },
    async setFeedback(projectId, fingerprint, verdict) {
      if (!verdict) {
        await db
          .delete(findingFeedback)
          .where(and(eq(findingFeedback.projectId, projectId), eq(findingFeedback.fingerprint, fingerprint)));
        return;
      }
      await db
        .insert(findingFeedback)
        .values({ projectId, fingerprint, verdict })
        .onConflictDoUpdate({
          target: [findingFeedback.projectId, findingFeedback.fingerprint],
          set: { verdict, updatedAt: new Date() },
        });
    },
    async interruptUnfinished() {
      const rows = await db
        .update(analysisRuns)
        .set({ status: "interrupted", stage: null, finishedAt: new Date() })
        .where(inArray(analysisRuns.status, ["pending", "running"]))
        .returning({ id: analysisRuns.id });
      return rows.length;
    },
  };
}
