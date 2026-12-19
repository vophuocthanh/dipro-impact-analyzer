CREATE TABLE "analysis_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"base_ref" text NOT NULL,
	"head_ref" text NOT NULL,
	"base_commit" text,
	"head_commit" text,
	"status" text NOT NULL,
	"stage" text,
	"error" text,
	"changed_files" integer,
	"changed_symbols" integer,
	"affected_symbols" integer,
	"affected_routes" integer,
	"duration_ms" integer,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "impact_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"source_symbol_id" text NOT NULL,
	"affected_symbol_id" text NOT NULL,
	"affected_kind" text NOT NULL,
	"impact_type" text NOT NULL,
	"depth" integer NOT NULL,
	"confidence" real NOT NULL,
	"path" text[] NOT NULL,
	"evidence" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"path" text NOT NULL,
	"profile" jsonb,
	"config" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_path_unique" UNIQUE("path")
);
--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD CONSTRAINT "analysis_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_findings" ADD CONSTRAINT "impact_findings_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analysis_runs_project_created_idx" ON "analysis_runs" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "impact_findings_run_idx" ON "impact_findings" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "impact_findings_fingerprint_idx" ON "impact_findings" USING btree ("fingerprint");