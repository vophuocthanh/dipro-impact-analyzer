/**
 * HTTP contract of `/api/v1` (P3.2), shared by apps/api and the dashboard. Requests are Zod schemas (validated
 * at the API boundary); responses are domain types, so nothing is declared twice.
 */
import { z } from "zod";
import type {
  AffectedRoute,
  AnalysisRecord,
  AnalysisResult,
  ApiCall,
  ChangedFile,
  ChangedSymbol,
  CodeSymbol,
  DependencyEdge,
  ImpactFinding,
  ProjectRecord,
  RelatedTest,
} from "@dipro/domain";

export const API_PREFIX = "/api/v1";
export const API_VERSION = "1.0.0";

/** A git ref as typed by a user. Leading `-` would be read as an option by git (P3.8). */
export const Ref = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((r) => !r.startsWith("-"), "must not start with '-'")
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  .refine((r) => !/[\s\x00-\x1f\x7f]/.test(r), "must not contain whitespace or control characters")
  .meta({ description: "Git ref: branch, tag, commit or `HEAD~n`. Must not start with `-`; no whitespace." });

const Globs = z.array(z.string().min(1).max(500)).max(200);
export const ConfigPatch = z
  .object({ ignore: Globs, sourceDirs: Globs, testDirs: Globs, redactSource: z.boolean() })
  .partial()
  .strict();

export const CreateProjectBody = z.object({ path: z.string().min(1).max(4096) }).strict();
export const UpdateProjectBody = z
  .object({ name: z.string().trim().min(1).max(200).optional(), config: ConfigPatch.nullable().optional() })
  .strict();
export const ReindexBody = z.object({ ref: Ref.default("HEAD"), full: z.boolean().default(false) }).strict();
export const DiffBody = z.object({ base: Ref, head: Ref.optional() }).strict();
export const CreateAnalysisBody = z
  .object({ base: Ref, head: Ref.optional(), maxDepth: z.number().int().min(1).max(30).optional() })
  .strict();

const int = (min: number, max: number, def: number) => z.coerce.number().int().min(min).max(max).default(def);
const KIND = z.enum(["imports", "calls", "renders", "uses_hook", "type_ref", "implements", "references", "http"]);

export const CommitsQuery = z.object({ ref: Ref.default("HEAD"), limit: int(1, 200, 50) });
export const ListAnalysesQuery = z.object({ limit: int(1, 200, 50) });
export const ImpactsQuery = z.object({
  offset: int(0, 1_000_000, 0),
  limit: int(1, 500, 100),
  kind: z.string().max(30).optional(),
});
export const GraphQuery = z.object({
  ref: Ref.default("HEAD"),
  center: z.string().min(1).max(2000).optional(),
  depth: int(1, 5, 2),
  limit: int(1, 500, 100),
  direction: z.enum(["both", "dependencies", "consumers"]).default("both"),
  /** Comma-separated edge kinds. */
  kinds: z
    .string()
    .meta({
      description: "Comma-separated edge kinds: imports,calls,renders,uses_hook,type_ref,implements,references,http",
    })
    .optional()
    .transform((s) => (s ? s.split(",").filter(Boolean) : undefined))
    .pipe(z.array(KIND).optional()),
});
export const NodeQuery = z.object({ ref: Ref.default("HEAD") });
export const PathQuery = z.object({ ref: Ref.default("HEAD"), to: z.string().min(1).max(2000) });

export type CreateProjectBody = z.infer<typeof CreateProjectBody>;
export type UpdateProjectBody = z.infer<typeof UpdateProjectBody>;
export type ReindexBody = z.infer<typeof ReindexBody>;
export type DiffBody = z.infer<typeof DiffBody>;
export type CreateAnalysisBody = z.infer<typeof CreateAnalysisBody>;
export type GraphQuery = z.infer<typeof GraphQuery>;

// Responses
export type ProjectResponse = ProjectRecord;
export type AnalysisResponse = AnalysisRecord;
export interface CreateAnalysisResponse {
  analysis: AnalysisRecord;
  /** An identical unfinished run existed and was joined. */
  reused: boolean;
  statusUrl: string;
  eventsUrl: string;
}
export interface AnalysisStatusResponse {
  status: AnalysisRecord["status"];
  stage: string | null;
  error: string | null;
  /** While pending: 1 = next to start. */
  queuePosition: number | null;
}
export type AnalysisResultResponse = AnalysisResult;
export interface ChangesResponse {
  changedFiles: ChangedFile[];
  changedSymbols: ChangedSymbol[];
}
export interface ImpactsResponse {
  total: number;
  items: ImpactFinding[];
  affectedRoutes: AffectedRoute[];
  apiCalls: ApiCall[];
}
export interface TestsResponse {
  relatedTests: RelatedTest[];
  untestedSymbols: string[];
}
export interface GraphResponse {
  commit: string;
  nodes: CodeSymbol[];
  edges: DependencyEdge[];
  truncated: boolean;
}
export interface ErrorResponse {
  error: { code: string; message: string; issues?: { path: string; message: string }[] };
}
export type { AnalysisEvent } from "@dipro/domain";
