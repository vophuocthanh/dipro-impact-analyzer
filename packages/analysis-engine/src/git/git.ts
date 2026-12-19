import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ChangedFile, FileChangeStatus } from "@dipro/domain";

const exec = promisify(execFile);

/** Read-only git access. Arguments are passed as an array: no shell, no injection. */
export class GitRepository {
  readonly root: string;
  constructor(root: string) {
    this.root = root;
  }

  async run(args: string[]): Promise<string> {
    const { stdout } = await exec("git", args, {
      cwd: this.root,
      maxBuffer: 256 * 1024 * 1024,
      timeout: 120_000,
    });
    return stdout;
  }

  async assertRepo(): Promise<void> {
    const inside = await this.run(["rev-parse", "--is-inside-work-tree"]).catch(() => "");
    if (inside.trim() !== "true") throw new Error(`Not a git repository: ${this.root}`);
  }

  async resolve(ref: string): Promise<string> {
    if (ref.startsWith("-")) throw new Error(`Invalid ref: ${ref}`);
    return (await this.run(["rev-parse", "--verify", `${ref}^{commit}`])).trim();
  }

  /** Local and remote-tracking branches, most recently committed first. */
  async branches(): Promise<{ name: string; commit: string; date: string }[]> {
    const out = await this.run([
      "for-each-ref",
      "--sort=-committerdate",
      "--format=%(refname)%00%(objectname)%00%(committerdate:iso-strict)",
      "refs/heads",
      "refs/remotes",
    ]);
    return out
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("\0"))
      .filter(([ref]) => ref && !ref.endsWith("/HEAD")) // `origin/HEAD` is a pointer, not a branch
      .map(([ref, commit, date]) => ({
        name: ref!.replace(/^refs\/(heads|remotes)\//, ""),
        commit: commit!,
        date: date!,
      }));
  }

  /** First-parent history of `ref`. Subjects only: commit bodies and authors' emails are not exposed. */
  async commits(ref: string, limit: number): Promise<{ commit: string; date: string; subject: string }[]> {
    const head = await this.resolve(ref);
    const out = await this.run(["log", "--first-parent", `-n${limit}`, "--format=%H%x00%cI%x00%s", head]);
    return out
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("\0"))
      .map(([commit, date, subject]) => ({ commit: commit!, date: date!, subject: subject ?? "" }));
  }

  async mergeBase(a: string, b: string): Promise<string> {
    return (await this.run(["merge-base", a, b])).trim();
  }

  /** head = null compares base against the working tree (staged + unstaged + untracked). */
  async diff(base: string, head: string | null): Promise<ChangedFile[]> {
    const args = ["diff", "--name-status", "-z", "-M", "--no-ext-diff", base];
    if (head) args.push(head);
    const files = parseNameStatus(await this.run(args));
    if (!head) {
      const untracked = await this.run(["ls-files", "--others", "--exclude-standard", "--full-name", "-z"]);
      for (const path of untracked.split("\0").filter(Boolean)) files.push({ path, status: "added" });
    }
    return files;
  }

  /** File content at a revision, or null if it does not exist there. */
  async show(commit: string, path: string): Promise<string | null> {
    return this.run(["show", `${commit}:${path}`]).catch(() => null);
  }

  /**
   * Unified diff of one file. `head` null = working tree; an untracked file shows as fully added.
   * `file` is relative to `this.root` (the project), as in analysis results.
   */
  async fileDiff(base: string, head: string | null, file: string): Promise<string> {
    const out = await this.run([
      "diff",
      "-M",
      "--no-ext-diff",
      "--no-color",
      base,
      ...(head ? [head] : []),
      "--",
      file,
    ]);
    if (out || head) return out;
    // `git diff --no-index` exits 1 when the files differ; its stdout is the diff.
    return this.run(["diff", "--no-index", "--no-color", "--", "/dev/null", file]).catch(
      (e: { stdout?: string }) => e.stdout ?? "",
    );
  }

  /** Extracts a revision into a temp dir without touching the repo's worktrees or index. */
  async exportTree(commit: string): Promise<{ dir: string; cleanup: () => Promise<void> }> {
    const dir = await mkdtemp(join(tmpdir(), "dipro-tree-"));
    const tar = join(dir, ".tree.tar");
    await this.run(["archive", "--format=tar", "-o", tar, commit]);
    await exec("tar", ["-xf", tar, "-C", dir]);
    await rm(tar);
    return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
  }
}

const STATUS: Record<string, FileChangeStatus> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "modified",
};

export function parseNameStatus(out: string): ChangedFile[] {
  const tokens = out.split("\0").filter(Boolean);
  const files: ChangedFile[] = [];
  for (let i = 0; i < tokens.length;) {
    const code = tokens[i++]!;
    const status = STATUS[code[0]!] ?? "modified";
    if (status === "renamed" || status === "copied") {
      const oldPath = tokens[i++]!;
      files.push({ path: tokens[i++]!, oldPath, status });
    } else {
      files.push({ path: tokens[i++]!, status });
    }
  }
  return files;
}
