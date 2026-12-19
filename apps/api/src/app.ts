import "reflect-metadata";
import { Controller, Get, type DynamicModule, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { AnalysisEvents, createServices, InProcessJobRunner } from "@dipro/application";
import { API_PREFIX, API_VERSION, openApiDocument } from "@dipro/contracts";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { connect, migrate, postgresStorage } from "@dipro/db";
import { aiAdapter } from "./ai-adapter.ts";
import { AnalysesController } from "./analyses.controller.ts";
import type { ApiConfig } from "./config.ts";
import { engineAnalyzer, gitRepository } from "./engine-adapter.ts";
import { ErrorFilter, TokenGuard } from "./http.ts";
import { ProjectsController } from "./projects.controller.ts";
import { CONFIG, EVENTS, SERVICES } from "./tokens.ts";

@Controller(API_PREFIX)
class HealthController {
  @Get("health")
  health() {
    return { ok: true };
  }
}

/** Wires ports to adapters. Everything below the controllers is framework-free (ADR-002). */
export async function createApp(config: ApiConfig): Promise<{ app: NestFastifyApplication; jobs: InProcessJobRunner }> {
  const { db, close } = connect(config.databaseUrl);
  await migrate(db);
  const jobs = new InProcessJobRunner(config.concurrency);
  const events = new AnalysisEvents();
  const services = createServices({
    storage: postgresStorage(db),
    analyzer: engineAnalyzer,
    repo: gitRepository,
    jobs,
    events,
    allowedRoots: config.allowedRoots,
    maxQueue: config.maxQueue,
    ai: aiAdapter(config) ?? undefined,
  });
  await services.interruptUnfinished();

  @Module({
    controllers: [HealthController, ProjectsController, AnalysesController],
    providers: [
      { provide: SERVICES, useValue: services },
      { provide: EVENTS, useValue: events },
      { provide: CONFIG, useValue: config },
    ],
  })
  class AppModule {}

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule as unknown as DynamicModule,
    new FastifyAdapter(),
    { logger: ["error", "warn", "log"] },
  );
  app.enableCors({
    origin: [config.webOrigin], // strict: exactly the dashboard
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["authorization", "content-type"],
  });
  // Docs are plain Fastify routes (outside Nest's guard) and contain no data: open without a token.
  // Assets are served from node_modules, so the docs work offline.
  const document = openApiDocument({ version: API_VERSION, serverUrl: `http://${config.host}:${config.port}` });
  // `as never`: the plugin's types stop at OpenAPI 3.0; the document is 3.1 (validated in contracts tests).
  await app.register(swagger, { mode: "static", specification: { document: document as never } });
  await app.register(swaggerUi, { routePrefix: "/api/docs", uiConfig: { persistAuthorization: false } });
  app.useGlobalGuards(new TokenGuard(config.token));
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onClose", async () => {
      await close();
    });
  await app.init();
  return { app, jobs };
}
