import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { parseNameStatus as parseNameStatusForTest } from "../src/git/git.ts";

let repo: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString();
const write = (files: Record<string, string>) => {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), c);
  }
};

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "dipro-fixture-"));
  git("init", "-q", "-b", "develop");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  write({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "preserve", baseUrl: ".", paths: { "@/*": ["src/*"] } },
    }),
    "src/lib/axios.ts": `export function request(url: string) { return fetch(url); }\nexport const legacy = () => 1;\n`,
    "src/services/auth.service.ts": `import { request, legacy } from "@/lib/axios";\nexport function login() { return request("/login"); }\nexport function old() { return legacy(); }\n`,
    "src/hooks/useAuth.ts": `import { login } from "../services/auth.service";\nexport function useAuth() { return { login }; }\n`,
    "src/hooks/index.ts": `export * from "./useAuth";\n`,
    "src/components/LoginForm.tsx": `import { useAuth } from "@/hooks";\nexport function LoginForm() { const a = useAuth(); return <form onSubmit={a.login} />; }\n`,
    "src/components/Unrelated.tsx": `export const Unrelated = () => <div />;\n`,
    "src/app/layout.tsx": `export default function RootLayout({ children }: { children: unknown }) { return <html>{children as any}</html>; }\n`,
    "src/app/(auth)/login/page.tsx": `import { LoginForm } from "@/components/LoginForm";\nexport default function Page() { return <LoginForm />; }\n`,
    "src/app/dashboard/page.tsx": `import { Unrelated } from "@/components/Unrelated";\nexport default function Page() { return <Unrelated />; }\n`,
  });
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "feature");
  write({
    "src/lib/axios.ts": `export function request(url: string) { return fetch(url, { credentials: "include" }); }\nexport const added = 2;\n`,
  });
  git("add", "-A");
  git("commit", "-qm", "change axios");
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe("analyze (branch comparison)", () => {
  it("detects symbol changes and traces impact through alias, barrel and routes", async () => {
    const r = await analyze({ projectPath: repo, base: "develop", head: "feature", cacheDir: false });

    expect(r.changedFiles).toEqual([{ path: "src/lib/axios.ts", status: "modified" }]);
    const changes = Object.fromEntries(r.changedSymbols.map((c) => [c.name, c.changes]));
    expect(changes).toMatchObject({ request: ["body_changed"], added: ["added"], legacy: ["removed"] });

    const affected = new Map(r.impactFindings.map((f) => [f.affectedSymbolId, f]));
    expect(affected.get("src/services/auth.service.ts#login")?.impactType).toBe("direct");
    // Removed export: consumer still references it, found via module fallback.
    expect(affected.get("src/services/auth.service.ts#old")?.confidence).toBe(0.7);
    // Through `export *` barrel and `@/` alias.
    expect(affected.get("src/components/LoginForm.tsx#LoginForm")).toMatchObject({
      impactType: "indirect",
      affectedKind: "component",
    });
    expect(affected.get("src/hooks/useAuth.ts#useAuth")?.affectedKind).toBe("hook");
    expect(affected.get("src/app/(auth)/login/page.tsx#Page")?.dependencyPath).toEqual([
      "src/lib/axios.ts#request",
      "src/services/auth.service.ts#login",
      "src/hooks/useAuth.ts#useAuth",
      "src/components/LoginForm.tsx#LoginForm",
      "src/app/(auth)/login/page.tsx#Page",
    ]);
    expect(affected.has("src/components/Unrelated.tsx#Unrelated")).toBe(false);

    expect(r.affectedRoutes.map((x) => x.path)).toEqual(["/login"]);
    expect(git("status", "--porcelain")).toBe(""); // analysis is read-only
  });

  it("analyzes local uncommitted changes, and a layout change reaches every route", async () => {
    write({
      "src/app/layout.tsx": `export default function RootLayout({ children }: { children: unknown }) { return <body>{children as any}</body>; }\n`,
    });
    write({ "src/new.ts": `export const x = 1;\n` });
    try {
      const r = await analyze({ projectPath: repo, base: "HEAD", cacheDir: false });
      expect(r.changedFiles.map((f) => f.path).sort()).toEqual(["src/app/layout.tsx", "src/new.ts"]);
      expect(r.affectedRoutes.map((x) => x.path)).toEqual(["/", "/dashboard", "/login"]);
    } finally {
      git("checkout", "--", "src/app/layout.tsx");
      rmSync(join(repo, "src/new.ts"));
    }
  });
});

describe("parseNameStatus", () => {
  it("handles renames and names with spaces", () => {
    expect(parseNameStatusForTest("R100\0a b.ts\0c d.ts\0D\0x.ts\0")).toEqual([
      { path: "c d.ts", oldPath: "a b.ts", status: "renamed" },
      { path: "x.ts", status: "deleted" },
    ]);
  });
});
