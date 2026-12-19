import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface WorkspacePackage {
  name: string;
  /** Absolute package directory. */
  dir: string;
  /** Absolute `src/index.*` when present: imports of the package are pointed at source, not build output. */
  sourceEntry?: string;
}

const readJson = (p: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
};

/** `packages:` list of pnpm-workspace.yaml (no YAML dependency: only the list form is read). */
function pnpmGlobs(file: string): string[] {
  const out: string[] = [];
  let inList = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (/^packages\s*:/.test(line)) inList = true;
    else if (inList && /^\s*-\s*/.test(line))
      out.push(
        line
          .replace(/^\s*-\s*/, "")
          .replace(/["']/g, "")
          .trim(),
      );
    else if (inList && /^\S/.test(line)) inList = false;
  }
  return out;
}

/** `a/*` and literal dirs; `**` and negations are skipped. shortcut: no full glob support, add if a repo needs it. */
function expand(root: string, glob: string): string[] {
  if (glob.startsWith("!") || glob.includes("**")) return [];
  if (!glob.endsWith("/*")) return [join(root, glob)];
  const base = join(root, glob.slice(0, -2));
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(base, d.name));
}

/**
 * Workspace packages of the monorepo around `projectPath`, searched up to `repoRoot`. The project itself is
 * excluded. Works on any checkout or exported tree (reads only files under repoRoot).
 */
export function findWorkspacePackages(projectPath: string, repoRoot: string): WorkspacePackage[] {
  const stop = resolve(repoRoot);
  for (let dir = resolve(projectPath); ; dir = dirname(dir)) {
    let globs: string[] | null = null;
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) globs = pnpmGlobs(join(dir, "pnpm-workspace.yaml"));
    else {
      const ws = readJson(join(dir, "package.json"))?.workspaces;
      if (Array.isArray(ws)) globs = ws as string[];
      else if (ws && typeof ws === "object" && Array.isArray((ws as { packages?: unknown }).packages))
        globs = (ws as { packages: string[] }).packages;
    }
    if (globs) {
      const out: WorkspacePackage[] = [];
      for (const pkgDir of globs.flatMap((g) => expand(dir, g))) {
        if (resolve(pkgDir) === resolve(projectPath)) continue;
        const name = readJson(join(pkgDir, "package.json"))?.name;
        if (typeof name !== "string") continue;
        const sourceEntry = ["ts", "tsx", "js", "jsx"]
          .map((e) => join(pkgDir, "src", `index.${e}`))
          .find((p) => existsSync(p));
        out.push({ name, dir: pkgDir, sourceEntry });
      }
      return out;
    }
    if (dir === stop || dir === dirname(dir)) return [];
  }
}

const depNames = (dir: string) => {
  const pkg = readJson(join(dir, "package.json")) ?? {};
  return Object.keys({
    ...(pkg.dependencies as object | undefined),
    ...(pkg.devDependencies as object | undefined),
    ...(pkg.peerDependencies as object | undefined),
  });
};

/** Workspace packages the project depends on, directly or through other workspace packages (not sibling apps). */
export function usedWorkspacePackages(projectPath: string, repoRoot: string): WorkspacePackage[] {
  const all = new Map(findWorkspacePackages(projectPath, repoRoot).map((w) => [w.name, w]));
  const used = new Map<string, WorkspacePackage>();
  const queue = depNames(projectPath);
  for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
    const w = all.get(name);
    if (!w || used.has(name)) continue;
    used.set(name, w);
    queue.push(...depNames(w.dir));
  }
  return [...used.values()];
}
