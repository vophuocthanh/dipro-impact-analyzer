#!/usr/bin/env -S npx tsx
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Command, InvalidArgumentError } from "commander";
import type { StoragePort } from "@dipro/application";
import {
  analyze,
  formatProfile,
  GitRepository,
  loadConfig,
  reindex,
  scanProject,
  toMarkdown,
} from "@dipro/analysis-engine";

const program = new Command("dipro-impact").description(
  "DIPRO Impact Analyzer — evidence-based change impact for TS/JS projects",
);

// `pnpm cli` runs inside apps/cli; resolve user paths against where the command was typed.
const userPath = (p: string) => resolve(process.env.INIT_CWD ?? process.cwd(), p);

const int = (v: string) => {
  const n = Number.parseInt(v, 10);
  if (!Number.isInteger(n) || n < 1) throw new InvalidArgumentError("must be a positive integer");
  return n;
};

program
  .command("analyze")
  .description("Analyze changes between --base and --head (or local uncommitted changes if --head is omitted)")
  .option("-p, --project <path>", "project directory (can be a subfolder of a monorepo)", ".")
  .requiredOption("-b, --base <ref>", "base branch/commit, e.g. develop")
  .option("-H, --head <ref>", "target branch/commit; omit to analyze the working tree")
  .option("-d, --max-depth <n>", "maximum traversal depth", int, 12)
  .option("-f, --format <format>", "markdown | json", "markdown")
  .option("-o, --out <file>", "write the report to a file instead of stdout")
  .option("--no-cache", "rebuild the index even if a cached snapshot exists")
  .option("--save", "persist the run to DATABASE_URL")
  .option("--keep-source", "with --save: also store source fragments (signatures); off by default")
  .action(
    async (opts: {
      project: string;
      base: string;
      head?: string;
      maxDepth: number;
      format: string;
      out?: string;
      save?: boolean;
      keepSource?: boolean;
      cache: boolean;
    }) => {
      if (!["markdown", "json"].includes(opts.format))
        throw new InvalidArgumentError("--format must be markdown or json");
      const result = await analyze({
        projectPath: userPath(opts.project),
        base: opts.base,
        head: opts.head,
        maxDepth: opts.maxDepth,
        cacheDir: opts.cache ? undefined : false,
        onProgress: (stage) => process.stderr.write(`• ${stage}\n`),
      });
      const report = opts.format === "json" ? JSON.stringify(result, null, 2) : toMarkdown(result);
      if (opts.out) {
        const out = userPath(opts.out);
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, report);
        process.stderr.write(`Report written to ${out}\n`);
      } else process.stdout.write(report + "\n");

      if (opts.save) {
        // A project's `.dipro/config.json` with `redactSource: true` (the default) wins over --keep-source.
        const config = loadConfig(result.projectPath);
        const keep = !!opts.keepSource && !config.redactSource;
        if (opts.keepSource && !keep) process.stderr.write("--keep-source ignored: project config sets redactSource\n");
        const { saveAnalysis } = await import("@dipro/application");
        const id = await withStorage((s) => saveAnalysis(s, result, { redactSource: !keep }));
        process.stderr.write(`Saved analysis run ${id}${keep ? "" : " (source redacted)"}\n`);
      }
    },
  );

const project = program.command("project").description("Project management (M01)");

project
  .command("scan")
  .description("Detect framework, package manager, router, aliases, test and state libraries (read-only)")
  .argument("[path]", "project directory", ".")
  .option("--json", "print JSON")
  .action((path: string, opts: { json?: boolean }) => {
    const profile = scanProject(userPath(path));
    loadConfig(profile.path); // report an invalid .dipro/config.json here rather than at analyze time
    console.log(opts.json ? JSON.stringify(profile, null, 2) : formatProfile(profile));
  });

project
  .command("add")
  .description("Scan a project and register it in DATABASE_URL")
  .argument("[path]", "project directory", ".")
  .action(async (path: string) => {
    const profile = scanProject(userPath(path));
    loadConfig(profile.path);
    console.log(formatProfile(profile));
    const id = await withStorage((s) => s.saveProject(profile));
    process.stderr.write(`Registered project ${id}\n`);
  });

project
  .command("reindex")
  .description("Rebuild the cached index snapshot of a commit (default HEAD)")
  .argument("[path]", "project directory", ".")
  .option("-r, --ref <ref>", "commit or branch", "HEAD")
  .option("--full", "ignore an existing snapshot and rebuild it")
  .action(async (path: string, opts: { ref: string; full?: boolean }) => {
    const r = await reindex({ projectPath: userPath(path), ref: opts.ref, full: opts.full });
    console.log(
      `${r.cacheHit ? "Snapshot already cached" : "Indexed"} ${r.commit.slice(0, 8)}: ${r.files} files, ${r.symbols} symbols, ${r.edges} edges in ${r.durationMs} ms`,
    );
  });

program
  .command("diff")
  .description("List changed files between two refs")
  .argument("<base>")
  .argument("[head]", "omit for working tree")
  .option("-p, --project <path>", "project directory", ".")
  .action(async (base: string, head: string | undefined, opts: { project: string }) => {
    const git = new GitRepository(userPath(opts.project));
    await git.assertRepo();
    const h = head ? await git.resolve(head) : null;
    const b = h ? await git.mergeBase(await git.resolve(base), h) : await git.resolve(base);
    for (const f of await git.diff(b, h))
      console.log(`${f.status.padEnd(9)} ${f.oldPath ? `${f.oldPath} -> ` : ""}${f.path}`);
  });

/** Lazy: the DB is optional and only loaded for commands that persist. */
async function withStorage<T>(fn: (s: StoragePort) => Promise<T>): Promise<T> {
  const { connect, postgresStorage } = await import("@dipro/db");
  const { db, close } = connect();
  try {
    return await fn(postgresStorage(db));
  } finally {
    await close();
  }
}

program.parseAsync().catch((e: unknown) => {
  process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
