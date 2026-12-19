import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangedSymbol } from "@dipro/domain";
import { classifySymbol, ConfigError, linkApiCalls, loadConfig, scanProject } from "../src/index.ts";

let dir: string;
const fixture = (files: Record<string, string>) => {
  dir = mkdtempSync(join(tmpdir(), "dipro-p2-"));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  return dir;
};
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

describe("loadConfig", () => {
  it("defaults when absent, redacting source", () => {
    expect(loadConfig(fixture({}))).toEqual({ ignore: [], sourceDirs: [], testDirs: [], redactSource: true });
  });
  it("lists every problem of an invalid config", () => {
    const root = fixture({ ".dipro/config.json": `{ "ignore": "src", "redact": true }` });
    expect(() => loadConfig(root)).toThrow(ConfigError);
    expect(() => loadConfig(root)).toThrow(/ignore[\s\S]*redact/);
  });
});

describe("scanProject", () => {
  it("reads framework, router, package manager, libraries and modules", () => {
    const p = scanProject(
      fixture({
        "package.json": JSON.stringify({
          name: "shop",
          dependencies: { next: "16.0.0", react: "19.0.0", zod: "4", "@tanstack/react-query": "5" },
          devDependencies: { vitest: "3", typescript: "5.9.0" },
        }),
        "pnpm-lock.yaml": "",
        "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
        "src/app/page.tsx": "",
        "src/features/auth/index.ts": "",
        "src/features/billing/index.ts": "",
      }),
    );
    expect(p).toMatchObject({
      name: "shop",
      language: "typescript",
      packageManager: "pnpm",
      router: "next-app",
      aliases: ["@/*"],
      testFrameworks: ["vitest"],
      stateLibraries: ["tanstack-query"],
      validationLibraries: ["zod"],
      modules: ["auth", "billing"],
    });
    expect(p.frameworks.map((f) => f.name)).toEqual(["Next.js", "React", "TypeScript"]);
  });
});

describe("classifySymbol", () => {
  const sym = (kind: ChangedSymbol["kind"], lines: number): ChangedSymbol => ({
    symbolId: "src/a.tsx#X",
    name: "X",
    kind,
    filePath: "src/a.tsx",
    changes: ["body_changed"],
    before: { startLine: 1, endLine: lines },
    after: { startLine: 1, endLine: lines },
  });
  const run = (kind: ChangedSymbol["kind"], before: string, after: string) =>
    classifySymbol({
      symbol: sym(kind, after.split("\n").length),
      beforeText: before,
      afterText: after,
      apiCalls: [],
    }).map((c) => c.category);

  it("ignores words inside strings and comments", () => {
    expect(run("variable", `const s = ["a"];`, `const s = ["Can you give him the password?"];`)).toEqual([]);
    expect(run("function", `function f() {}`, `function f() {\n  // log in first\n}`)).toEqual([]);
  });
  it("tells JSX from generics", () => {
    expect(run("function", `async function m() {}`, `async function m(): Promise<Metadata> {}`)).toEqual([]);
    expect(run("component", `function X() { return null; }`, `function X() { return <Card />; }`)).toEqual(["ui"]);
  });
  it("401 handling is auth and API", () => {
    expect(
      run("function", `function f(res) {\n}`, `function f(res) {\n  if (res.status === 401) logout();\n}`).sort(),
    ).toEqual(["api", "auth"]);
  });
});

describe("linkApiCalls", () => {
  it("prefers the most specific route handler", () => {
    const call = (url: string) => ({
      symbolId: "src/s.ts#f",
      filePath: "src/s.ts",
      line: 1,
      method: "GET",
      url,
      baseDropped: false,
      client: "fetch" as const,
    });
    const routes = ["[id]", "me"].map((s) => ({
      path: `/api/users/${s}`,
      kind: "route",
      filePath: `src/app/api/users/${s}/route.ts`,
    }));
    const symbols = new Map(routes.map((r) => [`${r.filePath}#GET`, {} as never]));
    const { calls } = linkApiCalls([call("/api/users/:id"), call("/api/users/me")], routes, symbols);
    expect(calls.map((c) => c.handlerSymbolId)).toEqual([
      "src/app/api/users/[id]/route.ts#GET",
      "src/app/api/users/me/route.ts#GET",
    ]);
  });
});
