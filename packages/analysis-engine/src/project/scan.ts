import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { ts } from "ts-morph";
import type { ProjectProfile } from "@dipro/domain";
import { CONFIG_FILE } from "./config.ts";
import { findWorkspacePackages } from "./workspace.ts";

const readJson = (p: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
};

/** Directories from `start` up to the repository root (the folder holding `.git`), or the filesystem root. */
function upToRepoRoot(start: string): string[] {
  const out: string[] = [];
  for (let d = resolve(start); ; d = dirname(d)) {
    out.push(d);
    if (existsSync(join(d, ".git")) || d === dirname(d)) return out;
  }
}

const LIBS = {
  frameworks: [
    ["next", "Next.js"],
    ["react", "React"],
    ["react-native", "React Native"],
    ["expo", "Expo"],
    ["vite", "Vite"],
    ["@remix-run/react", "Remix"],
    ["react-router", "React Router"],
    ["react-router-dom", "React Router"],
    ["typescript", "TypeScript"],
  ],
  testFrameworks: [
    ["vitest", "vitest"],
    ["jest", "jest"],
    ["@playwright/test", "playwright"],
    ["cypress", "cypress"],
    ["@testing-library/react", "testing-library"],
    ["mocha", "mocha"],
  ],
  stateLibraries: [
    ["@reduxjs/toolkit", "redux-toolkit"],
    ["redux", "redux"],
    ["zustand", "zustand"],
    ["@tanstack/react-query", "tanstack-query"],
    ["swr", "swr"],
    ["jotai", "jotai"],
    ["recoil", "recoil"],
    ["mobx", "mobx"],
  ],
  httpClients: [
    ["axios", "axios"],
    ["ky", "ky"],
    ["@apollo/client", "apollo"],
    ["@trpc/client", "trpc"],
    ["graphql-request", "graphql-request"],
  ],
  validationLibraries: [
    ["zod", "zod"],
    ["yup", "yup"],
    ["valibot", "valibot"],
    ["react-hook-form", "react-hook-form"],
    ["joi", "joi"],
  ],
} as const;

/** M01.2 read-only project scan: package.json, lockfiles, tsconfig and folder conventions. */
export function scanProject(projectPath: string): ProjectProfile {
  const root = resolve(projectPath);
  const pkg = readJson(join(root, "package.json")) ?? {};
  const deps: Record<string, string> = {
    ...(pkg.dependencies as Record<string, string> | undefined),
    ...(pkg.devDependencies as Record<string, string> | undefined),
  };
  const chain = upToRepoRoot(root);
  const installed = (name: string) => {
    for (const d of chain) {
      const v = readJson(join(d, "node_modules", name, "package.json"))?.version;
      if (typeof v === "string") return v;
    }
    return deps[name]!;
  };
  const pick = (list: readonly (readonly [string, string])[]) => {
    const seen = new Set<string>();
    return list.filter(([dep, label]) => deps[dep] && !seen.has(label) && seen.add(label));
  };

  const has = (...p: string[]) => p.some((x) => existsSync(join(root, x)));
  const nextApp = has("app", "src/app");
  const nextPages = has("pages", "src/pages");
  const router: ProjectProfile["router"] = deps.next
    ? nextApp && nextPages
      ? "next-app+pages"
      : nextPages
        ? "next-pages"
        : "next-app"
    : deps["react-router"] || deps["react-router-dom"]
      ? "react-router"
      : "none";

  let packageManager: ProjectProfile["packageManager"] = "unknown";
  for (const d of chain) {
    const found = (
      [
        ["pnpm-lock.yaml", "pnpm"],
        ["yarn.lock", "yarn"],
        ["bun.lock", "bun"],
        ["bun.lockb", "bun"],
        ["package-lock.json", "npm"],
      ] as const
    ).find(([f]) => existsSync(join(d, f)));
    if (found) {
      packageManager = found[1];
      break;
    }
  }

  const tsconfig = ["tsconfig.json", "jsconfig.json"].map((f) => join(root, f)).find(existsSync);
  let aliases: string[] = [];
  if (tsconfig) {
    const { config } = ts.readConfigFile(tsconfig, ts.sys.readFile);
    const parsed = config ? ts.parseJsonConfigFileContent(config, ts.sys, dirname(tsconfig)) : undefined;
    aliases = Object.keys(parsed?.options.paths ?? {});
  }

  const modules = ["src/features", "src/modules", "features", "modules"].flatMap((d) =>
    existsSync(join(root, d))
      ? readdirSync(join(root, d), { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
      : [],
  );

  return {
    name: typeof pkg.name === "string" ? pkg.name : basename(root),
    path: root,
    language: existsSync(join(root, "tsconfig.json")) || deps.typescript ? "typescript" : "javascript",
    frameworks: pick(LIBS.frameworks).map(([dep, label]) => ({ name: label, version: installed(dep) })),
    packageManager,
    router,
    aliases,
    testFrameworks: pick(LIBS.testFrameworks).map(([, l]) => l),
    stateLibraries: pick(LIBS.stateLibraries).map(([, l]) => l),
    httpClients: pick(LIBS.httpClients).map(([, l]) => l),
    validationLibraries: pick(LIBS.validationLibraries).map(([, l]) => l),
    modules: [...new Set(modules)].sort(),
    workspacePackages: findWorkspacePackages(root, chain.at(-1)!).map((w) => ({
      name: w.name,
      dir: relative(root, w.dir).split(sep).join("/"),
    })),
    configFile: existsSync(join(root, CONFIG_FILE)) ? CONFIG_FILE : null,
  };
}

const ROUTER_LABEL: Record<ProjectProfile["router"], string> = {
  "next-app": "Next.js App Router",
  "next-pages": "Next.js Pages Router",
  "next-app+pages": "Next.js App Router + Pages Router",
  "react-router": "React Router",
  none: "No file-based router detected",
};

/** Text layout of the M01.2 example. */
export function formatProfile(p: ProjectProfile): string {
  const major = (v: string) => v.replace(/^[^\d]*/, "").split(".")[0];
  const block = (title: string, items: string[]) =>
    items.length ? [`${title}:`, ...items.map((i) => `  ${i}`), ""] : [];
  return [
    `Project: ${p.name}`,
    `Path: ${p.path}`,
    "",
    ...block(
      "Framework",
      p.frameworks.map((f) => `${f.name} ${major(f.version)}`),
    ),
    ...block("Language", [p.language === "typescript" ? "TypeScript" : "JavaScript"]),
    ...block("Package Manager", [p.packageManager]),
    ...block("Architecture", [ROUTER_LABEL[p.router]]),
    ...block("Aliases", p.aliases),
    ...block("Testing", p.testFrameworks),
    ...block("State", p.stateLibraries),
    ...block("HTTP", p.httpClients),
    ...block("Validation", p.validationLibraries),
    ...block("Detected Modules", p.modules),
    ...block(
      "Workspace Packages",
      p.workspacePackages.map((w) => `${w.name} (${w.dir})`),
    ),
    `Config: ${p.configFile ?? "none (.dipro/config.json not found, defaults used)"}`,
  ].join("\n");
}
