import { describe, expect, it } from "vitest";
import type { AnalysisResult, CodeSymbol, DependencyEdge } from "@dipro/domain";
import {
  AnalysisEvents,
  type AnalysisEvent,
  type AnalyzerPort,
  createServices,
  InProcessJobRunner,
} from "../src/index.ts";
import { memoryStorage } from "./fakes.ts";

const sym = (id: string): CodeSymbol => ({
  id,
  name: id,
  kind: "function",
  filePath: "a.ts",
  startLine: 1,
  endLine: 1,
  exported: true,
  contentHash: "",
});
const edge = (from: string, to: string): DependencyEdge => ({
  from,
  to,
  kind: "calls",
  confidence: 1,
  evidence: { filePath: "a.ts", line: 1, extractionMethod: "typechecker" },
});

const RESULT = {
  baseCommit: "b",
  headCommit: "h",
  changedFiles: [],
  changedSymbols: [
    {
      symbolId: "a.ts#x",
      name: "x",
      kind: "function",
      filePath: "a.ts",
      changes: ["signature_changed"],
      after: { startLine: 1, endLine: 2, signature: "function x(secret)" },
    },
  ],
  impactFindings: [],
  affectedRoutes: [],
  apiCalls: [],
  relatedTests: [],
  untestedSymbols: [],
} as unknown as AnalysisResult;

function setup(analyze: AnalyzerPort["analyze"] = async () => RESULT) {
  const mem = memoryStorage();
  const jobs = new InProcessJobRunner(1);
  const events = new AnalysisEvents();
  // A star graph: hub <- n0..n599.
  const symbols = [sym("hub"), ...Array.from({ length: 600 }, (_, i) => sym(`n${i}`))];
  const analyzer: AnalyzerPort = {
    analyze,
    scan: async (path) => ({ name: "demo", path }) as never,
    checkConfig: async () => undefined,
    graph: async () => ({ commit: "h", symbols, edges: symbols.slice(1).map((s) => edge(s.id, "hub")) }),
    reindex: async () => ({ commit: "h", files: 1, symbols: 1, edges: 0, durationMs: 1, cacheHit: false }),
  };
  const real = new Map([
    ["/home/me/repo", "/home/me/repo"],
    ["/home/me/link-to-etc", "/etc"],
    ["/home/me/repo/../../../etc", "/etc"],
  ]);
  const svc = createServices({
    storage: mem.storage,
    analyzer,
    jobs,
    events,
    allowedRoots: ["/home/me"],
    repo: {
      realDir: async (p) => real.get(p) ?? null,
      isGitRepo: async () => true,
      branches: async () => [],
      commits: async () => [],
      diff: async () => [],
    },
  });
  return { svc, mem, jobs, events };
}

describe("project registration (P3.8 path security)", () => {
  it("accepts a repo inside the allowed roots", async () => {
    const { svc } = setup();
    expect((await svc.registerProject("/home/me/repo")).path).toBe("/home/me/repo");
  });
  it("rejects traversal and symlinks that resolve outside the roots", async () => {
    const { svc } = setup();
    await expect(svc.registerProject("/home/me/repo/../../../etc")).rejects.toMatchObject({ code: "forbidden" });
    await expect(svc.registerProject("/home/me/link-to-etc")).rejects.toMatchObject({ code: "forbidden" });
    await expect(svc.registerProject("/nope")).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("analysis lifecycle (P3.4)", () => {
  it("runs, reports stages and stores a redacted result", async () => {
    const { svc, mem, jobs, events } = setup(async (req) => {
      await new Promise((r) => setTimeout(r, 5)); // let the subscriber attach, as an SSE client would
      req.onProgress("index");
      return RESULT;
    });
    const p = await svc.registerProject("/home/me/repo");
    const seen: AnalysisEvent[] = [];
    const run = await svc.startAnalysis(p.id, { base: "main", head: "feature" });
    events.subscribe(run.id, (e) => seen.push(e));
    await jobs.idle();
    expect((await svc.getAnalysis(run.id)).status).toBe("completed");
    expect(seen.slice(-2)).toEqual([
      { type: "stage", stage: "index" },
      { type: "status", status: "completed" },
    ]);
    expect(mem.results.get(run.id)!.changedSymbols[0]!.after).toEqual({ startLine: 1, endLine: 2 });
  });

  it("cancels a running analysis through its AbortSignal", async () => {
    const { svc, jobs } = setup(
      (req) =>
        new Promise((_, reject) =>
          req.signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          ),
        ),
    );
    const p = await svc.registerProject("/home/me/repo");
    const run = await svc.startAnalysis(p.id, { base: "main" });
    const queued = await svc.startAnalysis(p.id, { base: "main" });
    await svc.cancelAnalysis(queued.id); // still queued behind the first
    await svc.cancelAnalysis(run.id);
    await jobs.idle();
    expect((await svc.getAnalysis(run.id)).status).toBe("cancelled");
    expect((await svc.getAnalysis(queued.id)).status).toBe("cancelled");
    await expect(svc.cancelAnalysis(run.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("records failures and marks unfinished runs interrupted at startup", async () => {
    const { svc, jobs, mem } = setup(async () => {
      throw new Error("boom");
    });
    const p = await svc.registerProject("/home/me/repo");
    const run = await svc.startAnalysis(p.id, { base: "main" });
    await jobs.idle();
    expect(await svc.getAnalysis(run.id)).toMatchObject({ status: "failed", error: "boom" });
    await expect(svc.getChanges(run.id)).rejects.toMatchObject({ code: "conflict" });
    const stale = await mem.storage.createRun({ projectId: p.id, baseRef: "a", headRef: "b" });
    expect(await svc.interruptUnfinished()).toBe(1);
    expect((await svc.getAnalysis(stale.id)).status).toBe("interrupted");
  });
});

describe("graph query (P3.7)", () => {
  it("never returns more than the limit", async () => {
    const { svc } = setup();
    const p = await svc.registerProject("/home/me/repo");
    const g = await svc.graph(p.id, { ref: "HEAD", center: "hub", depth: 2, limit: 10_000 });
    expect(g.nodes.length).toBe(500);
    expect(g.truncated).toBe(true);
    const small = await svc.graph(p.id, { ref: "HEAD", center: "hub", depth: 1, limit: 5 });
    expect(small.nodes.length).toBe(5);
    expect(small.edges.every((e) => small.nodes.some((n) => n.id === e.from))).toBe(true);
    expect((await svc.path(p.id, "n3", "hub", "HEAD")).path).toEqual(["n3", "hub"]);
  });
});
