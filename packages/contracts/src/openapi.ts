/**
 * OpenAPI 3.1 document of `/api/v1`, generated from the same Zod schemas the API validates with.
 * `ROUTES` is checked against the routes Nest actually registers (apps/api e2e), so the two cannot drift.
 */
import { z } from "zod";
import {
  API_PREFIX,
  CommitsQuery,
  CreateAnalysisBody,
  CreateProjectBody,
  DiffBody,
  FeedbackBody,
  FileDiffQuery,
  SourceQuery,
  TestPlanQuery,
  GraphQuery,
  ImpactsQuery,
  ListAnalysesQuery,
  CompareQuery,
  TrendsQuery,
  NodeQuery,
  PathQuery,
  ReindexBody,
  UpdateProjectBody,
} from "./requests.ts";
import {
  AnalysisRecordSchema,
  AnalysisStatusResponseSchema,
  CreateAnalysisResponseSchema,
  ErrorResponseSchema,
  FileDiffResponseSchema,
  SourceResponseSchema,
  GraphResponseSchema,
  ImpactsResponseSchema,
  ProjectRecordSchema,
} from "./responses.ts";

type Method = "get" | "post" | "put" | "patch" | "delete";
export interface RouteDoc {
  method: Method;
  /** Fastify style, relative to API_PREFIX: `/projects/:id`. */
  path: string;
  tag: "System" | "Projects" | "Analyses" | "Graph" | "AI";
  summary: string;
  description?: string;
  query?: z.ZodObject;
  body?: z.ZodType;
  status?: number;
  /** A schema, a free-form description of a domain type, or a non-JSON media type. */
  response?: z.ZodType | { describe: string } | { media: string; describe: string };
  public?: boolean;
}

const obj = (describe: string) => ({ describe });
const ProjectId = { id: "Project id (uuid)" };
const AnalysisId = { id: "Analysis id (uuid)" };

export const ROUTES: RouteDoc[] = [
  { method: "get", path: "/health", tag: "System", summary: "Liveness", public: true, response: obj("{ ok: true }") },

  // M01 projects
  {
    method: "post",
    path: "/projects",
    tag: "Projects",
    summary: "Register a local git repository",
    description:
      "The path is resolved with realpath (symlinks followed) and must lie inside `DIPRO_ALLOWED_ROOTS`. Re-registering the same path updates its scan.",
    body: CreateProjectBody,
    status: 201,
    response: ProjectRecordSchema,
  },
  {
    method: "get",
    path: "/projects",
    tag: "Projects",
    summary: "List projects",
    response: z.array(ProjectRecordSchema),
  },
  { method: "get", path: "/projects/:id", tag: "Projects", summary: "Get a project", response: ProjectRecordSchema },
  {
    method: "patch",
    path: "/projects/:id",
    tag: "Projects",
    summary: "Rename or override `.dipro/config.json`",
    description: "`config: null` removes the overrides.",
    body: UpdateProjectBody,
    response: ProjectRecordSchema,
  },
  {
    method: "delete",
    path: "/projects/:id",
    tag: "Projects",
    summary: "Delete a project and its runs",
    status: 204,
  },
  {
    method: "post",
    path: "/projects/:id/scan",
    tag: "Projects",
    summary: "Re-scan framework, router, libraries",
    response: ProjectRecordSchema,
  },
  {
    method: "post",
    path: "/projects/:id/index",
    tag: "Projects",
    summary: "Build or refresh the cached index of a ref",
    body: ReindexBody,
    response: obj("{ commit, files, symbols, edges, durationMs, cacheHit }"),
  },
  {
    method: "get",
    path: "/projects/:id/branches",
    tag: "Projects",
    summary: "Local and remote branches",
    response: obj("[{ name, commit, date }]"),
  },
  {
    method: "get",
    path: "/projects/:id/commits",
    tag: "Projects",
    summary: "First-parent history of a ref",
    query: CommitsQuery,
    response: obj("[{ commit, date, subject }]"),
  },
  {
    method: "post",
    path: "/projects/:id/diff",
    tag: "Projects",
    summary: "Changed files between merge-base(base, head) and head; working tree when head is omitted",
    body: DiffBody,
    response: obj("ChangedFile[] (@dipro/domain)"),
  },
  {
    method: "get",
    path: "/projects/:id/files",
    tag: "Projects",
    summary: "Indexed source files at a ref",
    query: NodeQuery,
    response: obj("{ commit, files: string[] }"),
  },

  // M03 analyses
  {
    method: "post",
    path: "/projects/:id/analyses",
    tag: "Analyses",
    summary: "Start an impact analysis",
    description:
      "Queued and run in the background; follow it with `eventsUrl` (SSE) or `statusUrl`. An identical unfinished request (same project, base, head, maxDepth) is joined instead of run twice (`reused: true`); working-tree analyses are never joined. 503 when the queue is full.",
    body: CreateAnalysisBody,
    status: 202,
    response: CreateAnalysisResponseSchema,
  },
  {
    method: "get",
    path: "/projects/:id/analyses",
    tag: "Analyses",
    summary: "Recent runs of a project, newest first",
    query: ListAnalysesQuery,
    response: z.array(AnalysisRecordSchema),
  },
  {
    method: "get",
    path: "/projects/:id/trends",
    tag: "Analyses",
    summary: "Symbols affected, changed, or carrying impact again and again across the latest runs (M06.8)",
    description: "Counted once per run; only symbols seen in at least two of the latest `runs` completed runs.",
    query: TrendsQuery,
    response: obj("ProjectTrends { runs, recurringAffected[], recurringChanged[], sharedDependencies[] }"),
  },
  { method: "get", path: "/analyses/:id", tag: "Analyses", summary: "Get a run", response: AnalysisRecordSchema },
  {
    method: "get",
    path: "/analyses/:id/compare",
    tag: "Analyses",
    summary: "Compare two runs of one project: impact found newly, impact gone, risk changes (M06.8, M11.9)",
    description: "Ordered earlier → later by creation time, whichever is `:id`. Both runs must be completed.",
    query: CompareQuery,
    response: obj("{ earlier, later, affected, routes, changedSymbols, risks } (RunComparison)"),
  },
  {
    method: "get",
    path: "/analyses/:id/status",
    tag: "Analyses",
    summary: "Status, stage and queue position",
    response: AnalysisStatusResponseSchema,
  },
  {
    method: "get",
    path: "/analyses/:id/events",
    tag: "Analyses",
    summary: "Progress stream (Server-Sent Events)",
    description:
      "EventSource cannot send headers, so this route also accepts `?token=`. Sends the current `status`, then `stage` and `status` events; the stream ends on a final status. Events: `status {status, error?}`, `stage {stage}`.",
    response: { media: "text/event-stream", describe: "event: status|stage, data: AnalysisEvent JSON" },
  },
  {
    method: "post",
    path: "/analyses/:id/cancel",
    tag: "Analyses",
    summary: "Cancel a pending or running run",
    description: "409 if the run already finished. A joined run is cancelled for everyone who joined it.",
    status: 202,
    response: obj("{ cancelled: true }"),
  },
  {
    method: "get",
    path: "/analyses/:id/result",
    tag: "Analyses",
    summary: "Full result document",
    description:
      "AnalysisResult (@dipro/domain). Source fragments are redacted unless the project sets `redactSource: false`.",
    response: obj("AnalysisResult (@dipro/domain)"),
  },
  {
    method: "get",
    path: "/analyses/:id/report",
    tag: "Analyses",
    summary: "Markdown report",
    response: { media: "text/markdown", describe: "Impact report, sections 1–10" },
  },
  {
    method: "get",
    path: "/analyses/:id/changes",
    tag: "Analyses",
    summary: "Changed files and symbols",
    response: obj("{ changedFiles: ChangedFile[], changedSymbols: ChangedSymbol[] }"),
  },
  {
    method: "get",
    path: "/analyses/:id/impacts",
    tag: "Analyses",
    summary: "Impact findings, paged",
    query: ImpactsQuery,
    response: ImpactsResponseSchema,
  },
  {
    method: "get",
    path: "/analyses/:id/source",
    tag: "Analyses",
    summary: "Lines of a file as the run saw it (evidence snippets)",
    description:
      "Read from the run's head commit, or the working tree. Only files the result names; secret files (`.env*`, keys) are refused. At most 400 lines.",
    query: SourceQuery,
    response: SourceResponseSchema,
  },
  {
    method: "get",
    path: "/analyses/:id/diff",
    tag: "Analyses",
    summary: "Unified diff of one changed file",
    query: FileDiffQuery,
    response: FileDiffResponseSchema,
  },
  {
    method: "get",
    path: "/analyses/:id/tests",
    tag: "Analyses",
    summary: "Related tests, changed symbols with no related test found, and the project's test inventory",
    response: obj("{ relatedTests: RelatedTest[], untestedSymbols: string[], testInventory: TestInventory | null }"),
  },
  {
    method: "get",
    path: "/analyses/:id/risks",
    tag: "Analyses",
    summary: "Rule-based risks of the change and review hotspots",
    description:
      "Each risk lists the rules that fired with weight, value, reason and file:line evidence. The score (0-100) is an internal review priority, not a probability of a bug. Weights: `.dipro/config.json` `risk.weights`.",
    response: obj("{ risks: RiskFinding[], hotspots: ReviewHotspot[], scoreNote: string }"),
  },
  {
    method: "get",
    path: "/analyses/:id/insights",
    tag: "AI",
    summary: "AI insights stored with the run (null until generated), and whether AI is on",
    response: obj("{ enabled: boolean, provider: string | null, model: string | null, insights: AiInsights | null }"),
  },
  {
    method: "post",
    path: "/analyses/:id/insights",
    tag: "AI",
    summary: "Generate AI insights: change summary, behavior changes, test scenarios, review checklist, comment drafts",
    description:
      "Labelled AI-inferred. Claims whose evidence ids are not in the input are dropped (counted in `claims.rejected`). Source code is sent only when the project's `redactSource` is false; `.env` and lines that look like secrets never are. Cached by (model, prompt version, input). 503 when AI is off.",
    response: obj("{ insights: AiInsights, cached: boolean }"),
  },
  {
    method: "get",
    path: "/analyses/:id/test-plan",
    tag: "AI",
    summary: "Test plan export (M11.6) from the stored AI insights",
    query: TestPlanQuery,
    response: { media: "text/markdown", describe: "Markdown (`format=md`, default) or CSV (`format=csv`, text/csv)" },
  },
  {
    method: "get",
    path: "/analyses/:id/state",
    tag: "Analyses",
    summary: "Shared state (Redux slice, Zustand store, React context, query key) the change writes, and its readers",
    response: obj("{ affectedState: AffectedState[] }"),
  },

  {
    method: "put",
    path: "/projects/:id/feedback/:fingerprint",
    tag: "Projects",
    summary: "Mark a finding correct, not relevant or false positive",
    description: "Kept per project and fingerprint, so the same finding in a later run shows it again.",
    body: FeedbackBody,
    response: obj("{ fingerprint, feedback }"),
  },

  // M05 graph
  {
    method: "get",
    path: "/projects/:id/graph",
    tag: "Graph",
    summary: "Dependency graph slice",
    description: "Around `center` up to `depth`, or the most connected nodes. Never more than `limit` (≤ 500) nodes.",
    query: GraphQuery,
    response: GraphResponseSchema,
  },
  {
    method: "get",
    path: "/projects/:id/nodes/:nodeId",
    tag: "Graph",
    summary: "One symbol with its dependency and consumer counts",
    description: "`nodeId` is a symbol id such as `src/lib/a.ts#fn`, URL-encoded.",
    query: NodeQuery,
    response: obj("{ commit, node: CodeSymbol, dependencies: number, consumers: number }"),
  },
  {
    method: "get",
    path: "/projects/:id/nodes/:nodeId/dependencies",
    tag: "Graph",
    summary: "What the symbol depends on",
    query: GraphQuery,
    response: GraphResponseSchema,
  },
  {
    method: "get",
    path: "/projects/:id/nodes/:nodeId/consumers",
    tag: "Graph",
    summary: "What depends on the symbol",
    query: GraphQuery,
    response: GraphResponseSchema,
  },
  {
    method: "get",
    path: "/projects/:id/nodes/:nodeId/paths",
    tag: "Graph",
    summary: "Shortest dependency path to another symbol",
    query: PathQuery,
    response: obj("{ commit, path: string[] | null }"),
  },
];

const PARAMS: Record<string, string> = {
  ...ProjectId,
  nodeId: "Symbol id, URL-encoded",
  fingerprint: "Finding fingerprint from GET /analyses/:id/impacts",
};
const ERRORS: Record<number, string> = {
  400: "Invalid input (field-level `issues`) or unknown git ref",
  401: "Missing or wrong bearer token",
  403: "Path outside the allowed roots",
  404: "Not found",
  409: "Conflict with the run's state",
  503: "Analysis queue full; retry after `Retry-After` seconds",
};

/** Builds the document. Component schemas come from the `.meta({ id })` of each Zod schema. */
export function openApiDocument(info: { version: string; serverUrl?: string }) {
  const registry = z.globalRegistry;
  // OpenAPI 3.1 schemas are JSON Schema 2020-12; nested ids land in `$defs`, which become components.
  const json = (s: z.ZodType, io: "input" | "output") => {
    const { $schema: _, ...out } = z.toJSONSchema(s, { io, target: "draft-2020-12", metadata: registry });
    return JSON.parse(JSON.stringify(out).replaceAll('"#/$defs/', '"#/components/schemas/')) as Record<string, unknown>;
  };
  const components: Record<string, unknown> = {};
  const schemaOf = (s: z.ZodType, io: "input" | "output") => {
    const { $defs, ...rest } = json(s, io) as { $defs?: Record<string, unknown> } & Record<string, unknown>;
    Object.assign(components, $defs);
    // A schema with an id comes back as `{ $ref }` plus its body in `$defs`, which was just added above.
    return rest;
  };

  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const oaPath = `${API_PREFIX}${r.path}`.replace(/:(\w+)/g, "{$1}");
    const parameters: unknown[] = [...r.path.matchAll(/:(\w+)/g)].map(([, name]) => ({
      name,
      in: "path",
      required: true,
      description: r.path.startsWith("/analyses") && name === "id" ? AnalysisId.id : PARAMS[name!],
      schema: { type: "string" },
    }));
    if (r.query) {
      const q = json(r.query, "input") as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(q.properties ?? {}))
        parameters.push({ name, in: "query", required: q.required?.includes(name) ?? false, schema });
    }
    if (r.path.endsWith("/events"))
      parameters.push({
        name: "token",
        in: "query",
        required: false,
        description: "Bearer token, for EventSource",
        schema: { type: "string" },
      });

    const status = r.status ?? 200;
    const ok =
      r.response === undefined
        ? { description: "No content" }
        : r.response instanceof z.ZodType
          ? { description: "OK", content: { "application/json": { schema: schemaOf(r.response, "output") } } }
          : "media" in r.response
            ? { description: r.response.describe, content: { [r.response.media]: { schema: { type: "string" } } } }
            : { description: r.response.describe, content: { "application/json": { schema: {} } } };
    const errorCodes = [400, 404, ...(r.public ? [] : [401])];
    if ((r.path === "/projects" && r.method === "post") || r.path.endsWith("/source") || r.path.endsWith("/diff"))
      errorCodes.push(403);
    if (r.method === "post" && r.path.endsWith("/analyses")) errorCodes.push(503);
    if (r.path.endsWith("/cancel") || r.path.endsWith("/result") || r.path.endsWith("/report")) errorCodes.push(409);
    const errorRef = schemaOf(ErrorResponseSchema, "output");

    (paths[oaPath] ??= {})[r.method] = {
      tags: [r.tag],
      summary: r.summary,
      ...(r.description ? { description: r.description } : {}),
      operationId: `${r.method}${r.path.replace(/\/:?(\w)(\w*)/g, (_, a: string, b: string) => a.toUpperCase() + b)}`,
      ...(parameters.length ? { parameters } : {}),
      ...(r.body
        ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(r.body, "input") } } } }
        : {}),
      responses: {
        [status]: ok,
        ...Object.fromEntries(
          [...new Set(errorCodes)]
            .sort()
            .map((c) => [c, { description: ERRORS[c], content: { "application/json": { schema: errorRef } } }]),
        ),
      },
      ...(r.public ? { security: [] } : {}),
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "DIPRO Impact Analyzer API",
      version: info.version,
      description:
        "Local API: binds 127.0.0.1 and requires a bearer token (`DIPRO_TOKEN` or `~/.dipro/api-token`). Every finding carries evidence (file:line), a dependency path and a confidence.",
    },
    ...(info.serverUrl ? { servers: [{ url: info.serverUrl }] } : {}),
    tags: [
      { name: "System" },
      { name: "Projects", description: "M01/M02: repositories, refs, diff" },
      { name: "Analyses", description: "M03/M06: impact analysis runs" },
      { name: "Graph", description: "M05: dependency graph queries" },
      { name: "AI", description: "Phase 6: AI-inferred insights, opt-in (DIPRO_AI), every claim tied to evidence" },
    ],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, schemas: components },
    paths,
  };
}
