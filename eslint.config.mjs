import js from "@eslint/js";
import tseslint from "typescript-eslint";

/** Layer rules (ADR-002): an import listed here is a boundary violation. */
const forbid = (files, patterns, message) => ({
  files,
  rules: { "no-restricted-imports": ["error", { patterns: [{ group: patterns, message }] }] },
});

const INFRA = [
  "drizzle-orm",
  "drizzle-orm/*",
  "postgres",
  "ts-morph",
  "@nestjs/*",
  "next",
  "next/*",
  "react",
  "react-dom",
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.turbo/**",
      "**/dist/**",
      "**/.next/**",
      "**/next-env.d.ts",
      "**/playwright-report/**",
      "**/test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  forbid(["packages/domain/**"], ["@dipro/*", "node:*", ...INFRA], "domain must stay framework- and IO-free."),
  forbid(
    ["packages/application/**"],
    ["@dipro/analysis-engine", "@dipro/db", "@dipro/cli", "node:*", ...INFRA],
    "application depends only on domain; infrastructure implements its ports.",
  ),
  forbid(
    ["packages/analysis-engine/**"],
    [
      "@dipro/db",
      "@dipro/application",
      "@dipro/cli",
      "drizzle-orm",
      "drizzle-orm/*",
      "postgres",
      "@nestjs/*",
      "next",
      "next/*",
      "react",
    ],
    "analysis-engine must not depend on persistence, HTTP or UI.",
  ),
  forbid(
    ["packages/ai-engine/**"],
    ["@dipro/analysis-engine", "@dipro/application", "@dipro/db", "@dipro/api", "@dipro/cli", ...INFRA],
    "ai-engine gets the analysis as data; it must not reach code, storage, HTTP or UI (ADR-013).",
  ),
  forbid(
    ["packages/db/**"],
    ["@dipro/analysis-engine", "@dipro/api", "@dipro/cli", "ts-morph"],
    "db is a storage adapter only.",
  ),
  forbid(
    ["apps/web/src/**"],
    [
      "@dipro/analysis-engine",
      "@dipro/ai-engine",
      "@dipro/application",
      "@dipro/db",
      "@dipro/api",
      "@dipro/cli",
      "node:*",
      "@nestjs/*",
    ],
    "the dashboard talks to the API over HTTP only; it imports types from contracts/domain.",
  ),
  {
    // The server-side proxy is the one place in the dashboard that reads the local API token.
    files: ["apps/web/src/app/api/**"],
    rules: { "no-restricted-imports": "off" },
  },
  forbid(
    ["packages/contracts/**"],
    ["@dipro/analysis-engine", "@dipro/application", "@dipro/db", "@dipro/api", "@dipro/cli", "node:*", ...INFRA],
    "contracts are shared with the browser: zod + domain types only.",
  ),
);
