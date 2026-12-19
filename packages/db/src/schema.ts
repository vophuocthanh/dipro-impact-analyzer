import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { AnalysisResult, ProjectProfile } from "@dipro/domain";

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  path: text("path").notNull().unique(),
  /** M01.2 scan result; null for projects only seen through `analyze --save`. */
  profile: jsonb("profile").$type<ProjectProfile>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// shortcut: full result stored as JSONB; split into findings/evidence tables when we need cross-run queries (V2 history/compare).
export const analysisRuns = pgTable(
  "analysis_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    baseRef: text("base_ref").notNull(),
    headRef: text("head_ref").notNull(),
    baseCommit: text("base_commit").notNull(),
    headCommit: text("head_commit").notNull(),
    status: text("status", { enum: ["completed", "failed"] }).notNull(),
    changedFiles: integer("changed_files").notNull(),
    changedSymbols: integer("changed_symbols").notNull(),
    affectedSymbols: integer("affected_symbols").notNull(),
    affectedRoutes: integer("affected_routes").notNull(),
    durationMs: integer("duration_ms").notNull(),
    result: jsonb("result").$type<AnalysisResult>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("analysis_runs_project_created_idx").on(t.projectId, t.createdAt)],
);
