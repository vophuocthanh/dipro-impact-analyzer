import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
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
      databaseUrl: DB!,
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

  it("answers 404 for unknown or malformed ids", async () => {
    expect((await call("GET", "/projects/not-a-uuid")).statusCode).toBe(404);
    expect((await call("GET", "/analyses/00000000-0000-0000-0000-000000000000")).statusCode).toBe(404);
  });
});
