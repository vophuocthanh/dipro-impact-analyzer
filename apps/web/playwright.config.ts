import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * Main-flow E2E (P4.3): real API + Postgres + built dashboard against a small git repo made here.
 * Needs DIPRO_TEST_DATABASE_URL (a disposable database); without it the suite is skipped.
 */
const DB = process.env.DIPRO_TEST_DATABASE_URL;

// The config is evaluated by the runner and again by each worker: build the fixture once, pass it on by env.
if (!process.env.DIPRO_E2E_ROOT) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dipro-e2e-")));
  const repo = join(root, "shop");
  const git = (...a: string[]) =>
    execFileSync("git", ["-c", "user.email=e2e@test", "-c", "user.name=e2e", ...a], { cwd: repo, stdio: "pipe" });
  const write = (files: Record<string, string>) => {
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, p)), { recursive: true });
      writeFileSync(join(repo, p), c);
    }
  };
  mkdirSync(repo);
  write({
    "package.json": JSON.stringify({ name: "shop", dependencies: { next: "15.0.0", react: "19.0.0" } }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "preserve", baseUrl: ".", paths: { "@/*": ["src/*"] } },
    }),
    "src/lib/price.ts": "export function total(a: number) {\n  return a;\n}\n",
    "src/components/cart.tsx":
      'import { total } from "@/lib/price";\nexport function Cart() {\n  return <b>{total(1)}</b>;\n}\n',
    "src/app/checkout/page.tsx":
      'import { Cart } from "@/components/cart";\nexport default function Checkout() {\n  return <Cart />;\n}\n',
  });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "feature/double-price");
  write({ "src/lib/price.ts": "export function total(a: number) {\n  return a * 2;\n}\n" });
  git("commit", "-qam", "double the price");
  process.env.DIPRO_E2E_ROOT = root;
}
const ROOT = process.env.DIPRO_E2E_ROOT;
const API_PORT = 4510;
const WEB_PORT = 3510;
const env = { DIPRO_TOKEN: "e2e-token", NEXT_TELEMETRY_DISABLED: "1" };

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    // Local runs use the installed Chrome; CI installs Playwright's Chromium.
    channel: process.env.CI ? undefined : "chrome",
    trace: "retain-on-failure",
  },
  webServer: DB
    ? [
        {
          command: "pnpm --filter @dipro/api build && node ../api/dist/main.js",
          url: `http://127.0.0.1:${API_PORT}/api/v1/health`,
          env: {
            ...env,
            DATABASE_URL: DB,
            DIPRO_API_PORT: String(API_PORT),
            DIPRO_ALLOWED_ROOTS: ROOT,
          },
          timeout: 120_000,
        },
        {
          command: `pnpm build && pnpm exec next start -H 127.0.0.1 -p ${WEB_PORT}`,
          url: `http://127.0.0.1:${WEB_PORT}`,
          env: { ...env, DIPRO_API_URL: `http://127.0.0.1:${API_PORT}` },
          timeout: 180_000,
        },
      ]
    : undefined,
});
