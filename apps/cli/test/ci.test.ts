import { describe, expect, it } from "vitest";
import type { AnalysisResult, RiskFinding } from "@dipro/domain";
import { type CiTarget, ciSummary, detectCi, MARKER, risksAtLeast, upsertComment } from "../src/ci.ts";

describe("detectCi", () => {
  it("reads a GitHub pull_request event", () => {
    const ctx = detectCi(
      {
        GITHUB_ACTIONS: "true",
        GITHUB_BASE_REF: "dev",
        GITHUB_REPOSITORY: "acme/web",
        GITHUB_REF: "refs/pull/7/merge",
      },
      { event: { pull_request: { number: 7 } } },
    );
    expect(ctx).toEqual({
      provider: "github",
      base: "origin/dev",
      head: "HEAD",
      target: { kind: "github", apiUrl: "https://api.github.com", repo: "acme/web", number: 7 },
    });
  });

  it("reads a GitLab merge request pipeline", () => {
    const ctx = detectCi({
      GITLAB_CI: "true",
      CI_MERGE_REQUEST_DIFF_BASE_SHA: "abc",
      CI_COMMIT_SHA: "def",
      CI_MERGE_REQUEST_IID: "12",
      CI_PROJECT_ID: "99",
      CI_API_V4_URL: "https://gitlab.example/api/v4",
    });
    expect(ctx).toMatchObject({ provider: "gitlab", base: "abc", head: "def", target: { iid: 12, projectId: "99" } });
  });

  it("needs a base outside a PR/MR, and options win over the environment", () => {
    expect(() => detectCi({ GITHUB_ACTIONS: "true" })).toThrow(/--base/);
    expect(() => detectCi({})).toThrow(/--base/);
    expect(detectCi({ GITHUB_ACTIONS: "true", GITHUB_BASE_REF: "dev" }, { base: "main", head: "x" })).toMatchObject({
      base: "main",
      head: "x",
      target: undefined,
    });
  });
});

const risk = (level: RiskFinding["level"], score: number): RiskFinding =>
  ({
    symbolId: "src/auth.ts#login",
    filePath: "src/auth.ts",
    line: 3,
    level,
    score,
    factors: [{ reason: "touches auth | tokens" }],
  }) as RiskFinding;
const RESULT = {
  baseCommit: "aaaaaaaaaa",
  headCommit: "bbbbbbbbbb",
  changedFiles: [{ path: "src/auth.ts" }],
  changedSymbols: [{ symbolId: "src/auth.ts#login" }],
  impactFindings: [{ affectedSymbolId: "x" }, { affectedSymbolId: "x" }],
  affectedRoutes: [{ path: "/login", filePath: "app/login/page.tsx" }],
  untestedSymbols: ["src/auth.ts#login"],
  limits: [],
  risks: [risk("high", 70), risk("info", 5)],
} as unknown as AnalysisResult;

describe("summary and gate", () => {
  it("summarizes counts, review-first risks, routes and missing tests, with the marker", () => {
    const md = ciSummary(RESULT);
    expect(md.startsWith(MARKER)).toBe(true);
    expect(md).toContain("1 files and 1 symbols changed, 1 symbols and 1 routes affected");
    expect(md).toContain("| High (70) | `src/auth.ts:3` login | touches auth \\| tokens |");
    expect(md).not.toContain("Info");
    expect(md).toContain("- `/login` (app/login/page.tsx)");
    expect(md).toContain("Not proof that no test exists.");
  });

  it("folds the rest of a long list behind a click, and counts what is still left out", () => {
    const routes = Array.from({ length: 8 }, (_, i) => ({ ...RESULT.affectedRoutes[0]!, path: `/r${i}` }));
    const md = ciSummary({ ...RESULT, affectedRoutes: routes }, { maxItems: 3, foldedItems: 4 });
    const [shown, hidden] = md.split("<summary>Show 4 more</summary>");
    expect(shown).toContain("- `/r2`");
    expect(shown).not.toContain("- `/r3`");
    expect(hidden).toContain("- `/r3`");
    expect(hidden).toContain("- `/r6`");
    expect(md).not.toContain("- `/r7`");
    expect(md).toContain("_…and 1 more in the full report._");
  });

  it("fails only on risks at or above the level", () => {
    expect(risksAtLeast(RESULT, "high")).toHaveLength(1);
    expect(risksAtLeast(RESULT, "low")).toHaveLength(1);
    expect(risksAtLeast({ ...RESULT, risks: undefined }, "low")).toHaveLength(0);
  });
});

function fakeApi(existing: { id: number; body: string }[]) {
  const calls: { method: string; url: string; body?: string; auth?: string }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const h = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      method: init?.method ?? "GET",
      url,
      body: init?.body as string,
      auth: h.authorization ?? h["private-token"],
    });
    return Response.json((init?.method ?? "GET") === "GET" ? existing : { html_url: "https://gh/c/1" });
  };
  return { calls, fetchImpl };
}

describe("upsertComment", () => {
  const gh: CiTarget = { kind: "github", apiUrl: "https://api.github.com", repo: "acme/web", number: 7 };
  it("creates the comment once, then updates it", async () => {
    const first = fakeApi([{ id: 1, body: "unrelated" }]);
    await upsertComment(gh, "t0k", "hello", first.fetchImpl);
    expect(first.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://api.github.com/repos/acme/web/issues/7/comments?per_page=100",
      "POST https://api.github.com/repos/acme/web/issues/7/comments",
    ]);
    expect(first.calls[1]!.auth).toBe("Bearer t0k");

    const second = fakeApi([{ id: 5, body: `${MARKER}\nold` }]);
    await upsertComment(gh, "t0k", "hello", second.fetchImpl);
    expect(second.calls[1]).toMatchObject({
      method: "PATCH",
      url: "https://api.github.com/repos/acme/web/issues/comments/5",
    });
  });

  it("updates a GitLab MR note with the project token", async () => {
    const gl: CiTarget = { kind: "gitlab", apiUrl: "https://gl/api/v4", projectId: "group/web", iid: 3 };
    const api = fakeApi([{ id: 9, body: MARKER }]);
    await upsertComment(gl, "glpat", "hi", api.fetchImpl);
    expect(api.calls[1]).toMatchObject({
      method: "PUT",
      url: "https://gl/api/v4/projects/group%2Fweb/merge_requests/3/notes/9",
      auth: "glpat",
    });
  });

  it("reports an API error without the token", async () => {
    const fetchImpl = async () => new Response("Bad credentials", { status: 401 });
    await expect(upsertComment(gh, "secret-token", "x", fetchImpl)).rejects.toThrow(/github API 401: Bad credentials/);
    await expect(upsertComment(gh, "secret-token", "x", fetchImpl)).rejects.not.toThrow(/secret-token/);
  });
});
