import "reflect-metadata";
import { Controller, Get, type DynamicModule, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { AnalysisEvents, createServices, InProcessJobRunner } from "@dipro/application";
import { API_PREFIX } from "@dipro/contracts";
import { connect, migrate, postgresStorage } from "@dipro/db";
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
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["authorization", "content-type"],
  });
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
