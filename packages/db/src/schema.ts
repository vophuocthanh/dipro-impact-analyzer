import { index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { AnalysisResult, DiproConfig, FeedbackVerdict, ProjectProfile, SourceEvidence } from "@dipro/domain";

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  path: text("path").notNull().unique(),
  /** M01.2 scan result; null for projects only seen through `analyze --save`. */
  profile: jsonb("profile").$type<ProjectProfile>(),
  /** Overrides of the repo's `.dipro/config.json`. */
  config: jsonb("config").$type<Partial<DiproConfig>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// shortcut: the full result stays one JSONB document (report source); findings are also rows for cross-run
// queries (fingerprint → feedback, history). Split more out when a query needs it.
export const analysisRuns = pgTable(
  "analysis_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    baseRef: text("base_ref").notNull(),
    headRef: text("head_ref").notNull(),
    baseCommit: text("base_commit"),
    headCommit: text("head_commit"),
    status: text("status", {
      enum: ["pending", "running", "completed", "failed", "cancelled", "interrupted"],
    }).notNull(),
    stage: text("stage"),
    error: text("error"),
    changedFiles: integer("changed_files"),
    changedSymbols: integer("changed_symbols"),
    affectedSymbols: integer("affected_symbols"),
    affectedRoutes: integer("affected_routes"),
    durationMs: integer("duration_ms"),
    result: jsonb("result").$type<AnalysisResult>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("analysis_runs_project_created_idx").on(t.projectId, t.createdAt)],
);

export const impactFindings = pgTable(
  "impact_findings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => analysisRuns.id, { onDelete: "cascade" }),
    /** Stable across runs: hash of source, affected symbol and path. Feedback (M07.5) will key on it. */
    fingerprint: text("fingerprint").notNull(),
    sourceSymbolId: text("source_symbol_id").notNull(),
    affectedSymbolId: text("affected_symbol_id").notNull(),
    affectedKind: text("affected_kind").notNull(),
    impactType: text("impact_type").notNull(),
    depth: integer("depth").notNull(),
    confidence: real("confidence").notNull(),
    path: text("path").array().notNull(),
    evidence: jsonb("evidence").$type<SourceEvidence[]>().notNull(),
  },
  (t) => [index("impact_findings_run_idx").on(t.runId), index("impact_findings_fingerprint_idx").on(t.fingerprint)],
);

/** M07.5 minimal: one verdict per finding fingerprint and project, shown again in later runs (ADR-010). */
export const findingFeedback = pgTable(
  "finding_feedback",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    verdict: text("verdict", { enum: ["correct", "not_relevant", "false_positive"] })
      .$type<FeedbackVerdict>()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.fingerprint] })],
);
