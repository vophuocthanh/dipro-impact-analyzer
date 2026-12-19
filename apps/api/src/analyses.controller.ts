import { Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { toMarkdown } from "@dipro/analysis-engine";
import { testPlanCsv, testPlanMarkdown } from "@dipro/ai-engine";
import { AppError, type AnalysisEvents, type Services } from "@dipro/application";
import {
  API_PREFIX,
  type AnalysisStatusResponse,
  CompareQuery,
  FileDiffQuery,
  type FileDiffResponse,
  ImpactsQuery,
  SourceQuery,
  type SourceResponse,
  TestPlanQuery,
} from "@dipro/contracts";
import type { AnalysisEvent, AnalysisStatus } from "@dipro/domain";
import type { ApiConfig } from "./config.ts";
import { parse } from "./http.ts";
import { CONFIG, EVENTS, SERVICES } from "./tokens.ts";

const FINAL = new Set<AnalysisStatus>(["completed", "failed", "cancelled", "interrupted"]);

/** M03 / M06 routes and the SSE progress stream (P3.5). */
@Controller(`${API_PREFIX}/analyses`)
export class AnalysesController {
  constructor(
    @Inject(SERVICES) private readonly svc: Services,
    @Inject(EVENTS) private readonly events: AnalysisEvents,
    @Inject(CONFIG) private readonly config: ApiConfig,
  ) {}

  @Get(":id")
  get(@Param("id") id: string) {
    return this.svc.getAnalysis(id);
  }

  @Get(":id/status")
  status(@Param("id") id: string): Promise<AnalysisStatusResponse> {
    return this.svc.analysisStatus(id);
  }

  @Post(":id/cancel")
  @HttpCode(202)
  async cancel(@Param("id") id: string) {
    await this.svc.cancelAnalysis(id);
    return { cancelled: true };
  }

  @Get(":id/result")
  result(@Param("id") id: string) {
    return this.svc.getResult(id);
  }

  @Get(":id/report")
  async report(@Param("id") id: string, @Res() reply: FastifyReply) {
    const md = toMarkdown(await this.svc.getResult(id));
    return reply.type("text/markdown; charset=utf-8").send(md);
  }

  @Get(":id/changes")
  changes(@Param("id") id: string) {
    return this.svc.getChanges(id);
  }

  @Get(":id/impacts")
  impacts(@Param("id") id: string, @Query() q: unknown) {
    return this.svc.getImpacts(id, parse(ImpactsQuery, q));
  }

  @Get(":id/source")
  source(@Param("id") id: string, @Query() q: unknown): Promise<SourceResponse> {
    return this.svc.getSource(id, parse(SourceQuery, q));
  }

  @Get(":id/diff")
  diff(@Param("id") id: string, @Query() q: unknown): Promise<FileDiffResponse> {
    return this.svc.getFileDiff(id, parse(FileDiffQuery, q).path);
  }

  @Get(":id/tests")
  tests(@Param("id") id: string) {
    return this.svc.getTests(id);
  }

  @Get(":id/risks")
  risks(@Param("id") id: string) {
    return this.svc.getRisks(id);
  }

  @Get(":id/compare")
  compare(@Param("id") id: string, @Query() q: unknown) {
    return this.svc.compareAnalyses(id, parse(CompareQuery, q).with);
  }

  @Get(":id/insights")
  insights(@Param("id") id: string) {
    return this.svc.getInsights(id);
  }

  @Post(":id/insights")
  generateInsights(@Param("id") id: string) {
    return this.svc.generateInsights(id);
  }

  @Get(":id/test-plan")
  async testPlan(@Param("id") id: string, @Query() q: unknown, @Res() reply: FastifyReply) {
    const { format } = parse(TestPlanQuery, q);
    const { insights } = await this.svc.getInsights(id);
    if (!insights) throw new AppError("not_found", "no AI insights for this analysis yet (POST /insights first)");
    return format === "csv"
      ? reply
          .type("text/csv; charset=utf-8")
          .header("content-disposition", `attachment; filename="test-plan-${id}.csv"`)
          .send(testPlanCsv(insights))
      : reply.type("text/markdown; charset=utf-8").send(testPlanMarkdown(insights, `Test plan ${id}`));
  }

  @Get(":id/state")
  state(@Param("id") id: string) {
    return this.svc.getState(id);
  }

  /** Server-Sent Events: the current status first, then stage/status events until the run ends. */
  @Get(":id/events")
  async stream(@Param("id") id: string, @Res() reply: FastifyReply) {
    const buffered: AnalysisEvent[] = [];
    let write: ((e: AnalysisEvent) => void) | null = null;
    // Subscribe before reading the status, so nothing between the two is lost.
    const unsubscribe = this.events.subscribe(id, (e) => (write ? write(e) : buffered.push(e)));
    let run;
    try {
      run = await this.svc.getAnalysis(id);
    } catch (e) {
      unsubscribe();
      throw e;
    }
    reply.hijack(); // raw stream: CORS headers set by hooks are bypassed, so add them here
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "access-control-allow-origin": this.config.webOrigin,
    });
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    };
    write = (e) => {
      res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      if (e.type === "status" && FINAL.has(e.status)) close();
    };
    res.on("close", () => (clearInterval(heartbeat), unsubscribe()));
    write({ type: "status", status: run.status, error: run.error });
    if (FINAL.has(run.status)) return;
    if (run.stage) write({ type: "stage", stage: run.stage });
    for (const e of buffered.splice(0)) write(e);
  }
}
