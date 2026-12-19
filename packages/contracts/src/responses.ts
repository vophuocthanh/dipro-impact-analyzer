/**
 * Runtime schemas of the main responses, for the OpenAPI document and for clients that want to validate.
 * The compile-time checks at the bottom fail the build if one drifts from its domain type.
 */
import { z } from "zod";
import type { AnalysisStatusResponse, CreateAnalysisResponse, FileDiffResponse, SourceResponse } from "./requests.ts";
import type {
  AnalysisRecord,
  AnalysisStatus as DomainAnalysisStatus,
  CodeSymbol,
  DependencyEdge,
  FeedbackVerdict,
  ImpactFinding,
  ImpactFindingView,
  SourceEvidence,
} from "@dipro/domain";

export const AnalysisStatus = z.enum(["pending", "running", "completed", "failed", "cancelled", "interrupted"]);
const SymbolKind = z.enum([
  "function",
  "class",
  "method",
  "interface",
  "type",
  "enum",
  "variable",
  "component",
  "hook",
  "property",
  "module",
]);
const DependencyKind = z.enum([
  "imports",
  "calls",
  "renders",
  "uses_hook",
  "type_ref",
  "implements",
  "references",
  "http",
  "state",
]);
const ExtractionMethod = z.enum([
  "typechecker",
  "module-fallback",
  "dynamic-import",
  "broken-import",
  "url-match",
  "member-name",
  "state-key",
]);

export const SourceEvidenceSchema = z.object({
  filePath: z.string(),
  line: z.number(),
  extractionMethod: ExtractionMethod,
});

export const AnalysisRecordSchema = z
  .object({
    id: z.string().meta({ format: "uuid" }),
    projectId: z.string().meta({ format: "uuid" }),
    baseRef: z.string(),
    headRef: z.string().meta({ description: "`WORKING_TREE` for uncommitted changes" }),
    baseCommit: z.string().nullable(),
    headCommit: z.string().nullable(),
    status: AnalysisStatus,
    stage: z.string().nullable().meta({ description: "git_diff | index | symbol_diff | impact, while running" }),
    error: z.string().nullable(),
    createdAt: z.string().meta({ format: "date-time" }),
    finishedAt: z.string().nullable().meta({ format: "date-time" }),
  })
  .meta({ id: "AnalysisRecord" });

export const ProjectRecordSchema = z
  .object({
    id: z.string().meta({ format: "uuid" }),
    name: z.string(),
    path: z.string(),
    profile: z
      .record(z.string(), z.unknown())
      .nullable()
      .meta({ description: "M01.2 scan: framework, router, package manager, libraries, modules" }),
    config: z
      .record(z.string(), z.unknown())
      .nullable()
      .meta({ description: "Overrides of `.dipro/config.json`: ignore, sourceDirs, testDirs, redactSource" }),
    createdAt: z.string().meta({ format: "date-time" }),
  })
  .meta({ id: "ProjectRecord" });

export const CreateAnalysisResponseSchema = z
  .object({
    analysis: AnalysisRecordSchema,
    reused: z.boolean().meta({ description: "True when an identical unfinished run already existed and was joined" }),
    statusUrl: z.string(),
    eventsUrl: z.string(),
  })
  .meta({ id: "CreateAnalysisResponse" });

export const AnalysisStatusResponseSchema = z
  .object({
    status: AnalysisStatus,
    stage: z.string().nullable(),
    error: z.string().nullable(),
    queuePosition: z
      .number()
      .nullable()
      .meta({ description: "While pending: 1 = next to start. Null otherwise, or after an API restart" }),
  })
  .meta({ id: "AnalysisStatusResponse" });

export const CodeSymbolSchema = z
  .object({
    id: z.string().meta({ description: "`file#name`, members `file#obj.member`" }),
    name: z.string(),
    kind: SymbolKind,
    filePath: z.string(),
    startLine: z.number(),
    endLine: z.number(),
    exported: z.boolean(),
    signature: z.string().optional(),
    shape: z.array(z.string()).optional(),
    contentHash: z.string(),
  })
  .meta({ id: "CodeSymbol" });

export const DependencyEdgeSchema = z
  .object({
    from: z.string().meta({ description: "Depends on `to`" }),
    to: z.string(),
    kind: DependencyKind,
    confidence: z.number(),
    evidence: SourceEvidenceSchema,
  })
  .meta({ id: "DependencyEdge" });

export const GraphResponseSchema = z
  .object({
    commit: z.string(),
    nodes: z.array(CodeSymbolSchema),
    edges: z.array(DependencyEdgeSchema),
    truncated: z.boolean().meta({ description: "More nodes matched than `limit` (max 500)" }),
  })
  .meta({ id: "GraphResponse" });

export const ImpactFindingSchema = z
  .object({
    sourceSymbolId: z.string(),
    affectedSymbolId: z.string(),
    affectedKind: SymbolKind,
    affectedFile: z.string(),
    impactType: z.enum(["direct", "indirect"]),
    depth: z.number(),
    confidence: z.number().meta({ description: "Product of edge confidences; not a severity" }),
    dependencyPath: z.array(z.string()),
    evidence: z.array(SourceEvidenceSchema),
    reason: z.string(),
  })
  .meta({ id: "ImpactFinding" });

export const FeedbackVerdictSchema = z.enum(["correct", "not_relevant", "false_positive"]);
export const ImpactFindingViewSchema = ImpactFindingSchema.extend({
  fingerprint: z.string().meta({ description: "Stable across runs: changed symbol + affected symbol" }),
  feedback: FeedbackVerdictSchema.nullable(),
}).meta({ id: "ImpactFindingView" });

export const ImpactsResponseSchema = z
  .object({
    total: z.number(),
    items: z.array(ImpactFindingViewSchema),
    affectedRoutes: z.array(z.record(z.string(), z.unknown())),
    apiCalls: z.array(z.record(z.string(), z.unknown())),
  })
  .meta({ id: "ImpactsResponse" });

export const SourceResponseSchema = z
  .object({
    path: z.string(),
    commit: z.string(),
    from: z.number(),
    to: z.number(),
    totalLines: z.number(),
    lines: z.array(z.string()),
  })
  .meta({ id: "SourceResponse" });
export const FileDiffResponseSchema = z.object({ path: z.string(), diff: z.string() }).meta({ id: "FileDiffResponse" });

export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: z.enum([
        "invalid",
        "unauthorized",
        "forbidden",
        "not_found",
        "conflict",
        "unavailable",
        "internal",
        "http",
      ]),
      message: z.string(),
      issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .meta({ id: "ErrorResponse" });

// Drift guards: each line fails to compile if the schema and the domain type stop matching.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const same = <T extends true>(): T | undefined => undefined;
same<Same<z.infer<typeof AnalysisStatus>, DomainAnalysisStatus>>();
same<Same<z.infer<typeof AnalysisRecordSchema>, AnalysisRecord>>();
same<Same<z.infer<typeof SourceEvidenceSchema>, SourceEvidence>>();
same<Same<z.infer<typeof CodeSymbolSchema>, CodeSymbol>>();
same<Same<z.infer<typeof DependencyEdgeSchema>, DependencyEdge>>();
same<Same<z.infer<typeof ImpactFindingSchema>, ImpactFinding>>();
same<Same<z.infer<typeof ImpactFindingViewSchema>, ImpactFindingView>>();
same<Same<z.infer<typeof FeedbackVerdictSchema>, FeedbackVerdict>>();
same<Same<z.infer<typeof SourceResponseSchema>, SourceResponse>>();
same<Same<z.infer<typeof FileDiffResponseSchema>, FileDiffResponse>>();
same<Same<z.infer<typeof CreateAnalysisResponseSchema>, CreateAnalysisResponse>>();
same<Same<z.infer<typeof AnalysisStatusResponseSchema>, AnalysisStatusResponse>>();
