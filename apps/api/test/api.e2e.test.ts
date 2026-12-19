import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { RequestMethod } from "@nestjs/common";
import { API_PREFIX, ROUTES } from "@dipro/contracts";
import { AnalysesController } from "../src/analyses.controller.ts";
import { ProjectsController } from "../src/projects.controller.ts";
import { createApp } from "../src/app.ts";

// Needs a disposable Postgres; CI provides one. Locally: DIPRO_TEST_DATABASE_URL=postgres://...
const DB = process.env.DIPRO_TEST_DATABASE_URL;
const TOKEN = "test-token";

describe.skipIf(!DB)("API e2e (P3.3–P3.8)", () => {
  let app: NestFastifyApplication;
  let root: string;
  let repo: string;
  const call = (method: string, url: string, payload?: unknown, token: string | null = TOKEN) =>
    app.inject({
      method: method as "GET",
      url: `/api/v1${url}`,
      payload: payload as object,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "dipro-api-")));
    repo = join(root, "shop");
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "shop", dependencies: { next: "15.0.0", react: "19.0.0" } }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: { jsx: "preserve", baseUrl: ".", paths: { "@/*": ["src/*"] } },
      }),
      "src/lib/price.ts": `export function total(a: number) { return a; }\n`,
      "src/app/page.tsx": `import { total } from "@/lib/price";\nexport default function Home() { return <p>{total(1)}</p>; }\n`,
    };
    const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, p)), { recursive: true });
      writeFileSync(join(repo, p), c);
    }
    git("init", "-q", "-b", "main");
    git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    writeFileSync(join(repo, "src/lib/price.ts"), `export function total(a: number) { return a * 2; }\n`);
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "double");
    symlinkSync("/etc", join(root, "escape"));

    ({ app } = await createApp({
      host: "127.0.0.1",
      port: 0,
      token: TOKEN,
      allowedRoots: [root],
      webOrigin: "http://localhost:3000",
      concurrency: 1,
      maxQueue: 20,
      databaseUrl: DB!,
      ai: null,
    }));
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("requires the local token except for health", async () => {
    expect((await call("GET", "/health", undefined, null)).statusCode).toBe(200);
    expect((await call("GET", "/projects", undefined, null)).statusCode).toBe(401);
    expect((await call("GET", "/projects", undefined, "wrong")).statusCode).toBe(401);
  });

  it("refuses paths outside the allowed roots, including through symlinks (P3.8)", async () => {
    expect((await call("POST", "/projects", { path: "/etc" })).statusCode).toBe(403);
    expect((await call("POST", "/projects", { path: join(root, "escape") })).statusCode).toBe(403);
    expect((await call("POST", "/projects", { path: `${repo}${"/..".repeat(30)}/etc` })).statusCode).toBe(403);
    expect((await call("POST", "/projects", { path: 42 })).json().error.code).toBe("invalid");
  });

  it("registers, analyzes, streams progress and serves results", async () => {
    const created = await call("POST", "/projects", { path: repo });
    expect(created.statusCode).toBe(201);
    const project = created.json();
    expect(project.profile.router).toBe("next-app");

    expect((await call("POST", `/projects/${project.id}/analyses`, { base: "--upload-pack=x" })).statusCode).toBe(400);
    const started = await call("POST", `/projects/${project.id}/analyses`, { base: "HEAD~1", head: "HEAD" });
    expect(started.statusCode).toBe(202);
    const { analysis, eventsUrl } = started.json();

    // SSE: inject buffers the stream until the server ends it, which happens on the final status.
    const sse = await app.inject({ method: "GET", url: `${eventsUrl}?token=${TOKEN}` });
    expect(sse.headers["content-type"]).toContain("text/event-stream");
    expect(sse.body).toContain('"status":"completed"');

    expect((await call("GET", `/analyses/${analysis.id}/status`)).json().status).toBe("completed");
    const changes = (await call("GET", `/analyses/${analysis.id}/changes`)).json();
    expect(changes.changedSymbols.map((s: { symbolId: string }) => s.symbolId)).toEqual(["src/lib/price.ts#total"]);
    const impacts = (await call("GET", `/analyses/${analysis.id}/impacts?limit=1`)).json();
    expect(impacts.total).toBe(1);
    expect(impacts.items[0].affectedSymbolId).toBe("src/app/page.tsx#Home");
    expect(impacts.affectedRoutes[0].path).toBe("/");
    expect((await call("GET", `/analyses/${analysis.id}/report`)).body).toContain("# DIPRO Impact Report");

    // P4.5 / P4.7 / P4.8: snippet, diff, feedback kept by fingerprint.
    const src = (await call("GET", `/analyses/${analysis.id}/source?path=src/app/page.tsx&from=2&to=2`)).json();
    expect(src.lines).toEqual(["export default function Home() { return <p>{total(1)}</p>; }"]);
    const diff = (await call("GET", `/analyses/${analysis.id}/diff?path=src/lib/price.ts`)).json();
    expect(diff.diff).toContain("+export function total(a: number) { return a * 2; }");
    expect((await call("GET", `/analyses/${analysis.id}/source?path=tsconfig.json`)).statusCode).toBe(404); // not named
    expect((await call("GET", `/analyses/${analysis.id}/source?path=../../../etc/passwd`)).statusCode).toBe(404);
    const fp = impacts.items[0].fingerprint;
    const put = await call("PUT", `/projects/${project.id}/feedback/${fp}`, { verdict: "correct" });
    expect(put.json()).toEqual({ fingerprint: fp, feedback: "correct" });
    expect((await call("PUT", `/projects/${project.id}/feedback/${fp}`, { verdict: "maybe" })).statusCode).toBe(400);
    expect((await call("GET", `/analyses/${analysis.id}/impacts`)).json().items[0].feedback).toBe("correct");
    expect((await call("POST", `/analyses/${analysis.id}/cancel`)).statusCode).toBe(409);

    const graph = (
      await call("GET", `/projects/${project.id}/graph?center=${encodeURIComponent("src/lib/price.ts#total")}&limit=2`)
    ).json();
    expect(graph.nodes.length).toBeLessThanOrEqual(2);
    expect((await call("GET", `/projects/${project.id}/graph?limit=501`)).statusCode).toBe(400);
    expect((await call("GET", `/projects/${project.id}/branches`)).json().map((b: { name: string }) => b.name)).toEqual(
      ["main"],
    );
  });

  it("joins identical simultaneous requests over HTTP", async () => {
    const project = (await call("POST", "/projects", { path: repo })).json();
    const body = { base: "HEAD~1", head: "HEAD", maxDepth: 7 };
    const res = await Promise.all([1, 2, 3].map(() => call("POST", `/projects/${project.id}/analyses`, body)));
    const ids = res.map((r) => r.json().analysis.id);
    expect(new Set(ids).size).toBe(1);
    expect(res.map((r) => r.json().reused).sort()).toEqual([false, true, true]);
    await app.inject({ method: "GET", url: `/api/v1/analyses/${ids[0]}/events?token=${TOKEN}` }); // wait for the end
  });

  it("documents exactly the routes it serves (OpenAPI)", async () => {
    const docs = await app.inject({ method: "GET", url: "/api/docs/json" }); // public: no token
    expect(docs.statusCode).toBe(200);
    const doc = docs.json();
    expect(doc.openapi).toBe("3.1.0");
    const ui = await app.inject({ method: "GET", url: "/api/docs" });
    expect(ui.headers["content-type"]).toContain("text/html");
    // Assets come from node_modules, not a CDN: the docs work offline.
    expect((await app.inject({ method: "GET", url: "/api/docs/static/swagger-ui-bundle.js" })).statusCode).toBe(200);

    // What Nest registered, read from the controllers' decorator metadata.
    const served = new Set<string>();
    for (const c of [ProjectsController, AnalysesController]) {
      const base = Reflect.getMetadata(PATH_METADATA, c) as string;
      for (const name of Object.getOwnPropertyNames(c.prototype)) {
        const fn = (c.prototype as unknown as Record<string, object>)[name]!;
        const path = Reflect.getMetadata(PATH_METADATA, fn) as string | undefined;
        if (path === undefined || name === "constructor") continue;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn) as number]!.toLowerCase();
        served.add(`${method} ${`${base}/${path}`.replace(/\/+$/, "")}`);
      }
    }
    served.add(`get ${API_PREFIX}/health`);
    const documented = new Set(ROUTES.map((r) => `${r.method} ${API_PREFIX}${r.path}`));
    expect([...documented].sort()).toEqual([...served].sort());
    expect(Object.values(doc.paths).flatMap((p) => Object.keys(p as object)).length).toBe(ROUTES.length);
  });

  it("answers 404 for unknown or malformed ids", async () => {
    expect((await call("GET", "/projects/not-a-uuid")).statusCode).toBe(404);
    expect((await call("GET", "/analyses/00000000-0000-0000-0000-000000000000")).statusCode).toBe(404);
  });
});
