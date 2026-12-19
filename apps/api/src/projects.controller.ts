import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from "@nestjs/common";
import type { Services } from "@dipro/application";
import {
  API_PREFIX,
  CommitsQuery,
  CreateAnalysisBody,
  type CreateAnalysisResponse,
  CreateProjectBody,
  DiffBody,
  FeedbackBody,
  type FeedbackResponse,
  GraphQuery,
  ListAnalysesQuery,
  TrendsQuery,
  NodeQuery,
  PathQuery,
  ReindexBody,
  UpdateProjectBody,
} from "@dipro/contracts";
import { parse } from "./http.ts";
import { SERVICES } from "./tokens.ts";

/** M01 / M02 / M05 routes. Thin: validate → use case → response. */
@Controller(`${API_PREFIX}/projects`)
export class ProjectsController {
  constructor(@Inject(SERVICES) private readonly svc: Services) {}

  @Post()
  create(@Body() body: unknown) {
    return this.svc.registerProject(parse(CreateProjectBody, body).path);
  }

  @Get()
  list() {
    return this.svc.listProjects();
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.svc.getProject(id);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.updateProject(id, parse(UpdateProjectBody, body));
  }

  @Delete(":id")
  @HttpCode(204)
  remove(@Param("id") id: string) {
    return this.svc.deleteProject(id);
  }

  @Post(":id/scan")
  @HttpCode(200)
  scan(@Param("id") id: string) {
    return this.svc.rescan(id);
  }

  @Post(":id/index")
  @HttpCode(200)
  index(@Param("id") id: string, @Body() body: unknown) {
    const { ref, full } = parse(ReindexBody, body);
    return this.svc.reindex(id, ref, full);
  }

  @Get(":id/branches")
  branches(@Param("id") id: string) {
    return this.svc.branches(id);
  }

  @Get(":id/commits")
  commits(@Param("id") id: string, @Query() q: unknown) {
    const { ref, limit } = parse(CommitsQuery, q);
    return this.svc.commits(id, ref, limit);
  }

  @Post(":id/diff")
  @HttpCode(200)
  diff(@Param("id") id: string, @Body() body: unknown) {
    const { base, head } = parse(DiffBody, body);
    return this.svc.diff(id, base, head);
  }

  @Get(":id/files")
  files(@Param("id") id: string, @Query() q: unknown) {
    return this.svc.files(id, parse(NodeQuery, q).ref);
  }

  @Post(":id/analyses")
  @HttpCode(202)
  async analyze(@Param("id") id: string, @Body() body: unknown): Promise<CreateAnalysisResponse> {
    const { reused, ...analysis } = await this.svc.startAnalysis(id, parse(CreateAnalysisBody, body));
    return {
      analysis,
      reused,
      statusUrl: `${API_PREFIX}/analyses/${analysis.id}/status`,
      eventsUrl: `${API_PREFIX}/analyses/${analysis.id}/events`,
    };
  }

  @Get(":id/analyses")
  analyses(@Param("id") id: string, @Query() q: unknown) {
    return this.svc.listAnalyses(id, parse(ListAnalysesQuery, q).limit);
  }

  @Get(":id/trends")
  trends(@Param("id") id: string, @Query() q: unknown) {
    return this.svc.getTrends(id, parse(TrendsQuery, q).runs);
  }

  @Put(":id/feedback/:fingerprint")
  feedback(
    @Param("id") id: string,
    @Param("fingerprint") fingerprint: string,
    @Body() body: unknown,
  ): Promise<FeedbackResponse> {
    return this.svc.setFeedback(id, fingerprint.slice(0, 64), parse(FeedbackBody, body).verdict);
  }

  @Get(":id/graph")
  graph(@Param("id") id: string, @Query() q: unknown) {
    return this.svc.graph(id, parse(GraphQuery, q));
  }

  // Node ids contain `/` and `#`: clients send them URL-encoded.
  @Get(":id/nodes/:nodeId")
  node(@Param("id") id: string, @Param("nodeId") nodeId: string, @Query() q: unknown) {
    return this.svc.node(id, nodeId, parse(NodeQuery, q).ref);
  }

  @Get(":id/nodes/:nodeId/dependencies")
  dependencies(@Param("id") id: string, @Param("nodeId") nodeId: string, @Query() q: unknown) {
    const g = parse(GraphQuery, q);
    return this.svc.graph(id, { ...g, center: nodeId, direction: "dependencies" });
  }

  @Get(":id/nodes/:nodeId/consumers")
  consumers(@Param("id") id: string, @Param("nodeId") nodeId: string, @Query() q: unknown) {
    const g = parse(GraphQuery, q);
    return this.svc.graph(id, { ...g, center: nodeId, direction: "consumers" });
  }

  @Get(":id/nodes/:nodeId/paths")
  paths(@Param("id") id: string, @Param("nodeId") nodeId: string, @Query() q: unknown) {
    const { ref, to } = parse(PathQuery, q);
    return this.svc.path(id, nodeId, to, ref);
  }
}
