import { basename } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { StoragePort } from "@dipro/application";
import type { AnalysisResult, ProjectProfile } from "@dipro/domain";
import { analysisRuns, projects } from "./schema.ts";

export * from "./schema.ts";

export function connect(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
  const client = postgres(url, { max: 1 });
  return { db: drizzle(client), close: () => client.end() };
}

export type Db = ReturnType<typeof connect>["db"];

/** Postgres implementation of StoragePort. Which server (local Docker or Neon) is decided by DATABASE_URL. */
export function postgresStorage(db: Db): StoragePort {
  return { saveAnalysis: (r) => insertRun(db, r), saveProject: (p) => upsertProject(db, p) };
}

async function upsertProject(db: Db, p: ProjectProfile): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ name: p.name, path: p.path, profile: p })
    .onConflictDoUpdate({ target: projects.path, set: { name: p.name, profile: p } })
    .returning({ id: projects.id });
  return row!.id;
}

/** Upserts the project by path and records one completed run. Returns the run id. */
async function insertRun(db: Db, r: AnalysisResult): Promise<string> {
  return db.transaction(async (tx) => {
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
        baseCommit: r.baseCommit,
        headCommit: r.headCommit,
        status: "completed",
        changedFiles: r.changedFiles.length,
        changedSymbols: r.changedSymbols.length,
        affectedSymbols: r.impactFindings.length,
        affectedRoutes: r.affectedRoutes.length,
        durationMs: r.stats.durationMs,
        result: r,
      })
      .returning({ id: analysisRuns.id });
    return run!.id;
  });
}
