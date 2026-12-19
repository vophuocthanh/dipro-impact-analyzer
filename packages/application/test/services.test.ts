import { describe, expect, it } from "vitest";
import type { AnalysisResult, CodeSymbol, DependencyEdge } from "@dipro/domain";
import {
  AnalysisEvents,
  type AnalysisEvent,
  type AiPort,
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

function setup(analyze: AnalyzerPort["analyze"] = async () => RESULT, maxQueue?: number, ai?: AiPort) {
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
    maxQueue,
    ai,
    repo: {
      realDir: async (p) => real.get(p) ?? null,
      isGitRepo: async () => true,
      branches: async () => [],
      commits: async () => [],
      diff: async () => [],
      readFile: async (_p, _c, file) =>
        file === "a.ts" ? Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join("\n") : null,
      fileDiff: async (_p, base, head, file) => `diff ${base}..${head ?? "WT"} ${file}`,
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

  it("serves risks, state and tests of a run saved before V2 as empty, with the score note", async () => {
    const { svc, jobs } = setup(async () => RESULT); // RESULT has no risks / affectedState / testInventory
    const p = await svc.registerProject("/home/me/repo");
    const run = await svc.startAnalysis(p.id, { base: "main", head: "feature" });
    await jobs.idle();
    const risks = await svc.getRisks(run.id);
    expect(risks).toMatchObject({ risks: [], hotspots: [] });
    expect(risks.scoreNote).toMatch(/not a probability/);
    expect(await svc.getState(run.id)).toEqual({ affectedState: [] });
    expect((await svc.getTests(run.id)).testInventory).toBeNull();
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
    const stale = await mem.storage.createRun({ id: "stale", projectId: p.id, baseRef: "a", headRef: "b" });
    expect(await svc.interruptUnfinished()).toBe(1);
    expect((await svc.getAnalysis(stale.id)).status).toBe("interrupted");
  });
});

describe("several users at once", () => {
  // Resolves when released, so runs stay unfinished while the test looks at them.
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { open, analyze: async () => (await opened, RESULT) };
  };

  it("joins identical simultaneous requests to one run", async () => {
    const g = gate();
    const { svc, jobs } = setup(g.analyze);
    const p = await svc.registerProject("/home/me/repo");
    const same = await Promise.all([1, 2, 3].map(() => svc.startAnalysis(p.id, { base: "main", head: "feat" })));
    expect(new Set(same.map((r) => r.id)).size).toBe(1);
    expect(same.filter((r) => r.reused)).toHaveLength(2);
    // Different refs, or the working tree (it can change between clicks), get their own run.
    const other = await svc.startAnalysis(p.id, { base: "main", head: "other" });
    const wt1 = await svc.startAnalysis(p.id, { base: "main" });
    const wt2 = await svc.startAnalysis(p.id, { base: "main" });
    expect(new Set([same[0]!.id, other.id, wt1.id, wt2.id]).size).toBe(4);
    expect(await svc.analysisStatus(wt2.id)).toMatchObject({ status: "pending", queuePosition: 3 });
    g.open();
    await jobs.idle();
    // Once finished, the same request starts a fresh run.
    const again = await svc.startAnalysis(p.id, { base: "main", head: "feat" });
    expect(again.id).not.toBe(same[0]!.id);
    await jobs.idle();
  });

  it("refuses new work when the queue is full", async () => {
    const g = gate();
    const { svc, jobs } = setup(g.analyze, 2);
    const p = await svc.registerProject("/home/me/repo");
    await svc.startAnalysis(p.id, { base: "a", head: "1" }); // running
    await svc.startAnalysis(p.id, { base: "a", head: "2" }); // queued 1
    await svc.startAnalysis(p.id, { base: "a", head: "3" }); // queued 2
    await expect(svc.startAnalysis(p.id, { base: "a", head: "4" })).rejects.toMatchObject({ code: "unavailable" });
    // Joining an existing run is still allowed: it adds no work.
    expect((await svc.startAnalysis(p.id, { base: "a", head: "3" })).reused).toBe(true);
    g.open();
    await jobs.idle();
  });

  it("keeps the queue cap when distinct requests arrive at the same moment", async () => {
    const g = gate();
    const { svc, jobs } = setup(g.analyze, 2);
    const p = await svc.registerProject("/home/me/repo");
    const res = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => svc.startAnalysis(p.id, { base: "a", head: `r${i}` })),
    );
    // 1 running + 2 waiting; the other 5 refused, even though all 8 checked the queue before any was queued.
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(jobs.queued()).toBe(2);
    g.open();
    await jobs.idle();
  });
});

describe("findings in the dashboard (P4.5, P4.8)", () => {
  const FINDING = {
    sourceSymbolId: "a.ts#x",
    affectedSymbolId: "b.tsx#Page",
    affectedKind: "component",
    affectedFile: "b.tsx",
    impactType: "direct",
    depth: 1,
    confidence: 1,
    dependencyPath: ["a.ts#x", "b.tsx#Page"],
    evidence: [{ filePath: "b.tsx", line: 3, extractionMethod: "typechecker" }],
    reason: "",
  };
  const withFinding = (path: string[]) =>
    ({
      ...RESULT,
      changedFiles: [
        { path: "a.ts", status: "modified" },
        { path: ".env.local", status: "modified" },
      ],
      impactFindings: [{ ...FINDING, dependencyPath: path }],
    }) as unknown as AnalysisResult;

  it("keeps feedback across runs, even when the path in between changes", async () => {
    let next = withFinding(["a.ts#x", "b.tsx#Page"]);
    const { svc, jobs } = setup(async () => next);
    const p = await svc.registerProject("/home/me/repo");
    const first = await svc.startAnalysis(p.id, { base: "main", head: "f1" });
    await jobs.idle();
    const [f] = (await svc.getImpacts(first.id, { offset: 0, limit: 10 })).items;
    expect(f!.feedback).toBeNull();
    await svc.setFeedback(p.id, f!.fingerprint, "false_positive");

    next = withFinding(["a.ts#x", "c.ts#helper", "b.tsx#Page"]); // refactor added a hop
    const second = await svc.startAnalysis(p.id, { base: "main", head: "f2" });
    await jobs.idle();
    expect((await svc.getImpacts(second.id, { offset: 0, limit: 10 })).items[0]).toMatchObject({
      fingerprint: f!.fingerprint,
      feedback: "false_positive",
    });
    await svc.setFeedback(p.id, f!.fingerprint, null);
    expect((await svc.getImpacts(second.id, { offset: 0, limit: 10 })).items[0]!.feedback).toBeNull();
  });

  it("serves source and diffs only for files the run names, never secrets", async () => {
    const { svc, jobs } = setup(async () => withFinding(["a.ts#x", "b.tsx#Page"]));
    const p = await svc.registerProject("/home/me/repo");
    const r = await svc.startAnalysis(p.id, { base: "main", head: "f" });
    await jobs.idle();
    const src = await svc.getSource(r.id, { path: "a.ts", from: 990, to: 2000 });
    expect([src.from, src.to, src.lines.length, src.totalLines]).toEqual([990, 1000, 11, 1000]);
    const big = await svc.getSource(r.id, { path: "a.ts", from: 1, to: 5000 });
    expect(big.lines.length).toBe(400);
    expect((await svc.getFileDiff(r.id, "a.ts")).diff).toBe("diff b..h a.ts");
    await expect(svc.getSource(r.id, { path: "../../etc/passwd", from: 1, to: 2 })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(svc.getFileDiff(r.id, ".env.local")).rejects.toMatchObject({ code: "forbidden" });
    await expect(svc.getFileDiff(r.id, "b.tsx")).rejects.toMatchObject({ code: "not_found" }); // named, unchanged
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

describe("AI insights (P6.1, P6.2)", () => {
  function fakeAi() {
    const seen: { sendSource: boolean; reads: (string | null)[] }[] = [];
    const ai: AiPort = {
      provider: "fake",
      model: "fake-1",
      async insights(req) {
        const reads = [await req.readFile("h", "a.ts"), await req.readFile("h", ".env")];
        seen.push({ sendSource: req.sendSource, reads });
        return {
          cached: false,
          insights: { label: "AI-inferred", summary: "s", testScenarios: [] } as never,
        };
      },
    };
    return { ai, seen };
  }

  it("keeps working with AI off, and says so", async () => {
    const { svc, jobs } = setup(async () => RESULT);
    const p = await svc.registerProject("/home/me/repo");
    const run = await svc.startAnalysis(p.id, { base: "main", head: "feature" });
    await jobs.idle();
    expect(await svc.getInsights(run.id)).toEqual({ enabled: false, provider: null, model: null, insights: null });
    await expect(svc.generateInsights(run.id)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("sends no source unless the project opted out of redaction, never reads secrets, stores the result", async () => {
    const { ai, seen } = fakeAi();
    const { svc, jobs } = setup(async () => RESULT, undefined, ai);
    const p = await svc.registerProject("/home/me/repo");
    const run = await svc.startAnalysis(p.id, { base: "main", head: "feature" });
    await jobs.idle();
    await svc.generateInsights(run.id);
    expect(seen[0]!.sendSource).toBe(false);
    expect(seen[0]!.reads[1]).toBeNull();
    expect((await svc.getInsights(run.id)).insights).toMatchObject({ label: "AI-inferred", summary: "s" });

    await svc.updateProject(p.id, { config: { redactSource: false } });
    await svc.generateInsights(run.id);
    expect(seen[1]!.sendSource).toBe(true);
  });
});
