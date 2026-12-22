/**
 * Phase 7 CI integration: the same analysis inside GitHub Actions or GitLab CI. Base and head come from the CI
 * environment; the report is written to a file; a PR/MR comment is posted only when asked (`--comment`).
 */
import type { AnalysisResult, RiskFinding, RiskLevel } from "@dipro/domain";

export type CiTarget =
  | { kind: "github"; apiUrl: string; repo: string; number: number }
  | { kind: "gitlab"; apiUrl: string; projectId: string; iid: number };

export interface CiContext {
  provider: "github" | "gitlab" | "local";
  base: string;
  head: string;
  /** Where a comment would go; absent outside a PR/MR pipeline. */
  target?: CiTarget;
}

type Env = Record<string, string | undefined>;

/** Base/head and the PR/MR from the CI environment; explicit options win. */
export function detectCi(env: Env, o: { base?: string; head?: string; event?: unknown } = {}): CiContext {
  if (env.GITHUB_ACTIONS === "true") {
    const pr = (o.event as { pull_request?: { number?: number } } | undefined)?.pull_request?.number;
    const fromRef = /^refs\/pull\/(\d+)\//.exec(env.GITHUB_REF ?? "")?.[1];
    const number = pr ?? (fromRef ? Number(fromRef) : undefined);
    const base = o.base ?? (env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : undefined);
    if (!base) throw new Error("not a pull_request event: pass --base (GITHUB_BASE_REF is empty)");
    return {
      provider: "github",
      base,
      head: o.head ?? "HEAD",
      target:
        number && env.GITHUB_REPOSITORY
          ? {
              kind: "github",
              apiUrl: env.GITHUB_API_URL ?? "https://api.github.com",
              repo: env.GITHUB_REPOSITORY,
              number,
            }
          : undefined,
    };
  }
  if (env.GITLAB_CI === "true") {
    // The diff base GitLab itself uses for the MR's "Changes" tab.
    const base = o.base ?? env.CI_MERGE_REQUEST_DIFF_BASE_SHA ?? env.CI_MERGE_REQUEST_TARGET_BRANCH_SHA;
    if (!base) throw new Error("not a merge request pipeline: pass --base (CI_MERGE_REQUEST_DIFF_BASE_SHA is empty)");
    const iid = env.CI_MERGE_REQUEST_IID ? Number(env.CI_MERGE_REQUEST_IID) : undefined;
    return {
      provider: "gitlab",
      base,
      head: o.head ?? env.CI_COMMIT_SHA ?? "HEAD",
      target:
        iid && env.CI_PROJECT_ID && env.CI_API_V4_URL
          ? { kind: "gitlab", apiUrl: env.CI_API_V4_URL, projectId: env.CI_PROJECT_ID, iid }
          : undefined,
    };
  }
  if (!o.base) throw new Error("not in GitHub Actions or GitLab CI: pass --base");
  return { provider: "local", base: o.base, head: o.head ?? "HEAD" };
}

const ORDER: Record<RiskLevel, number> = { info: 0, low: 1, medium: 2, high: 3 };

/** Risks at or above `level`: the job fails on them with `--fail-on`. */
export const risksAtLeast = (r: AnalysisResult, level: RiskLevel): RiskFinding[] =>
  (r.risks ?? []).filter((x) => ORDER[x.level] >= ORDER[level]);

/** Hidden marker: the comment is found again and updated instead of piling up one per push. */
export const MARKER = "<!-- dipro-impact-analyzer -->";
const LEVEL: Record<RiskLevel, string> = { high: "High", medium: "Medium", low: "Low", info: "Info" };
const name = (id: string) => id.slice(id.lastIndexOf("#") + 1);
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Short Markdown for a PR/MR comment or the job summary: counts, what to review first, routes, tests. */
export function ciSummary(r: AnalysisResult, o: { maxItems?: number; foldedItems?: number } = {}): string {
  const max = o.maxItems ?? 10;
  const folded = o.foldedItems ?? 100; // keeps three folded lists well under GitHub's comment size limit
  const risks = (r.risks ?? []).filter((x) => x.level !== "info");
  const head = r.headCommit === "WORKING_TREE" ? "working tree" : r.headCommit.slice(0, 8);
  // First `max` lines in view, the next `folded` behind a click (<details> renders on GitHub and GitLab).
  const list = (lines: string[], header: string[] = []) => {
    const rest = lines.slice(max, max + folded);
    const left = lines.length - max - rest.length;
    return [
      ...header,
      ...lines.slice(0, max),
      "",
      ...(rest.length
        ? ["<details>", `<summary>Show ${rest.length} more</summary>`, "", ...header, ...rest, "", "</details>", ""]
        : []),
      ...(left > 0 ? [`_…and ${left} more in the full report._`, ""] : []),
    ];
  };
  const out = [
    MARKER,
    "## Impact analysis",
    "",
    `\`${r.baseCommit.slice(0, 8)}\` → \`${head}\`: ${r.changedFiles.length} files and ${r.changedSymbols.length} symbols changed, ` +
      `${new Set(r.impactFindings.map((f) => f.affectedSymbolId)).size} symbols and ${r.affectedRoutes.length} routes affected.`,
    "",
  ];
  if (risks.length) {
    out.push(
      "### Review first",
      "",
      ...list(
        risks.map(
          (x) =>
            `| ${LEVEL[x.level]} (${x.score}) | \`${cell(x.filePath)}:${x.line}\` ${cell(name(x.symbolId))} | ${cell(x.factors.map((f) => f.reason).join("; "))} |`,
        ),
        ["| Level | Where | Why |", "| --- | --- | --- |"],
      ),
      "_Risk score: review priority from fixed rules, not a probability of a bug._",
      "",
    );
  }
  if (r.affectedRoutes.length)
    out.push("### Affected routes", "", ...list(r.affectedRoutes.map((x) => `- \`${x.path}\` (${x.filePath})`)));
  if (r.untestedSymbols.length)
    out.push(
      "### No related test found",
      "",
      ...list(r.untestedSymbols.map((id) => `- \`${id}\``)),
      "_Not proof that no test exists._",
      "",
    );
  if (r.limits.length)
    out.push(`${r.limits.length} analysis limits (unresolved imports, dynamic code): see the full report.`, "");
  out.push("<sub>DIPRO Impact Analyzer. Static analysis only; nothing was sent to an AI.</sub>");
  // GitHub caps a comment at 65,536 characters.
  return out.join("\n").slice(0, 60_000);
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Creates the comment, or updates the one carrying MARKER. Returns its URL when the API gives one. */
export async function upsertComment(t: CiTarget, token: string, body: string, fetchImpl: Fetch = fetch) {
  const json = async (res: Response) => {
    if (!res.ok) throw new Error(`${t.kind} API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<unknown>;
  };
  if (t.kind === "github") {
    const headers = {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    };
    const base = `${t.apiUrl}/repos/${t.repo}/issues`;
    // shortcut: only the first 100 comments are searched for the marker; a PR with more gets a second comment.
    const list = (await json(await fetchImpl(`${base}/${t.number}/comments?per_page=100`, { headers }))) as {
      id: number;
      body?: string;
    }[];
    const mine = list.find((c) => c.body?.includes(MARKER));
    const res = mine
      ? await fetchImpl(`${base}/comments/${mine.id}`, { method: "PATCH", headers, body: JSON.stringify({ body }) })
      : await fetchImpl(`${base}/${t.number}/comments`, { method: "POST", headers, body: JSON.stringify({ body }) });
    return ((await json(res)) as { html_url?: string }).html_url;
  }
  const headers = { "private-token": token, "content-type": "application/json" };
  const base = `${t.apiUrl}/projects/${encodeURIComponent(t.projectId)}/merge_requests/${t.iid}/notes`;
  const list = (await json(await fetchImpl(`${base}?per_page=100&sort=asc`, { headers }))) as {
    id: number;
    body?: string;
  }[];
  const mine = list.find((c) => c.body?.includes(MARKER));
  const res = mine
    ? await fetchImpl(`${base}/${mine.id}`, { method: "PUT", headers, body: JSON.stringify({ body }) })
    : await fetchImpl(base, { method: "POST", headers, body: JSON.stringify({ body }) });
  await json(res);
  return undefined;
}
