import type {
  AnalysisStatusResponse,
  ChangesResponse,
  CompareResponse,
  CreateAnalysisBody,
  CreateAnalysisResponse,
  ErrorResponse,
  FeedbackBody,
  FeedbackResponse,
  FileDiffResponse,
  GenerateInsightsResponse,
  GraphResponse,
  ImpactsResponse,
  InsightsResponse,
  RisksResponse,
  SourceResponse,
  TestsResponse,
  TrendsResponse,
} from "@dipro/contracts";
import type { AnalysisRecord, AnalysisResult, CodeSymbol, ProjectRecord } from "@dipro/domain";

/** Error with the API's message, shown to the user as is. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as T | ErrorResponse | null;
  if (!res.ok) {
    const e = (data as ErrorResponse | null)?.error;
    const detail = e?.issues?.map((i) => `${i.path}: ${i.message}`).join("; ");
    throw new ApiError(
      res.status,
      e?.code ?? "http",
      [e?.message ?? `HTTP ${res.status}`, detail].filter(Boolean).join(" ("),
    );
  }
  return data as T;
}

const q = (o: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
};
const enc = encodeURIComponent;

export const api = {
  projects: () => call<ProjectRecord[]>("GET", "/projects"),
  project: (id: string) => call<ProjectRecord>("GET", `/projects/${id}`),
  addProject: (path: string) => call<ProjectRecord>("POST", "/projects", { path }),
  deleteProject: (id: string) => call<void>("DELETE", `/projects/${id}`),
  branches: (id: string) => call<{ name: string; commit: string; date: string }[]>("GET", `/projects/${id}/branches`),
  analyses: (id: string) => call<AnalysisRecord[]>("GET", `/projects/${id}/analyses${q({ limit: 50 })}`),
  startAnalysis: (id: string, body: CreateAnalysisBody) =>
    call<CreateAnalysisResponse>("POST", `/projects/${id}/analyses`, body),
  analysis: (id: string) => call<AnalysisRecord>("GET", `/analyses/${id}`),
  status: (id: string) => call<AnalysisStatusResponse>("GET", `/analyses/${id}/status`),
  cancel: (id: string) => call<{ cancelled: true }>("POST", `/analyses/${id}/cancel`),
  result: (id: string) => call<AnalysisResult>("GET", `/analyses/${id}/result`),
  changes: (id: string) => call<ChangesResponse>("GET", `/analyses/${id}/changes`),
  impacts: (id: string) => call<ImpactsResponse>("GET", `/analyses/${id}/impacts${q({ limit: 500 })}`),
  tests: (id: string) => call<TestsResponse>("GET", `/analyses/${id}/tests`),
  risks: (id: string) => call<RisksResponse>("GET", `/analyses/${id}/risks`),
  compare: (id: string, other: string) => call<CompareResponse>("GET", `/analyses/${id}/compare${q({ with: other })}`),
  trends: (projectId: string) => call<TrendsResponse>("GET", `/projects/${projectId}/trends`),
  insights: (id: string) => call<InsightsResponse>("GET", `/analyses/${id}/insights`),
  generateInsights: (id: string) => call<GenerateInsightsResponse>("POST", `/analyses/${id}/insights`),
  /** Same-origin download link (the proxy adds the token). */
  testPlanUrl: (id: string, format: "md" | "csv") => `/api/v1/analyses/${id}/test-plan${q({ format })}`,
  source: (id: string, path: string, from: number, to: number) =>
    call<SourceResponse>("GET", `/analyses/${id}/source${q({ path, from, to })}`),
  fileDiff: (id: string, path: string) => call<FileDiffResponse>("GET", `/analyses/${id}/diff${q({ path })}`),
  feedback: (projectId: string, fingerprint: string, verdict: FeedbackBody["verdict"]) =>
    call<FeedbackResponse>("PUT", `/projects/${projectId}/feedback/${enc(fingerprint)}`, { verdict }),
  graph: (projectId: string, o: { ref: string; center?: string; depth: number; limit: number }) =>
    call<GraphResponse>("GET", `/projects/${projectId}/graph${q(o)}`),
  path: (projectId: string, from: string, to: string, ref: string) =>
    call<{ commit: string; path: string[] | null }>(
      "GET",
      `/projects/${projectId}/nodes/${enc(from)}/paths${q({ to, ref })}`,
    ),
  node: (projectId: string, id: string, ref: string) =>
    call<{ commit: string; node: CodeSymbol; dependencies: number; consumers: number }>(
      "GET",
      `/projects/${projectId}/nodes/${enc(id)}${q({ ref })}`,
    ),
  eventsUrl: (id: string) => `/api/v1/analyses/${id}/events`,
};
