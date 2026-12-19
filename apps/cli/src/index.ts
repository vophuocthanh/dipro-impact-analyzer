#!/usr/bin/env -S npx tsx
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Command, InvalidArgumentError } from "commander";
import { analyze, GitRepository, toMarkdown } from "@dipro/analysis-engine";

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
        const { connect, postgresStorage } = await import("@dipro/db"); // lazy: DB is optional
        const { saveAnalysis } = await import("@dipro/application");
        const { db, close } = connect();
        try {
          const id = await saveAnalysis(postgresStorage(db), result, { redactSource: !opts.keepSource });
          process.stderr.write(`Saved analysis run ${id}${opts.keepSource ? "" : " (source redacted)"}\n`);
        } finally {
          await close();
        }
      }
    },
  );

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

program.parseAsync().catch((e: unknown) => {
  process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
