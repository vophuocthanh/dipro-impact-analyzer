import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BenchCase } from "./cases.ts";

/** A throwaway git repo for a case: branch `base`, then `head` with the change (or the change left uncommitted). */
export function buildRepo(c: BenchCase): string {
  const repo = mkdtempSync(join(tmpdir(), `dipro-bench-${c.name}-`));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  const write = (files: Record<string, string | null>) => {
    for (const [p, content] of Object.entries(files)) {
      const abs = join(repo, p);
      if (content === null) rmSync(abs);
      else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    }
  };
  git("init", "-q", "-b", "base");
  git("config", "user.email", "bench@dipro");
  git("config", "user.name", "bench");
  write(c.files);
  for (const [p, target] of Object.entries(c.symlinks ?? {})) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    symlinkSync(target, join(repo, p));
  }
  git("add", "-A");
  git("commit", "-qm", "base");
  if (!c.local) git("checkout", "-qb", "head");
  for (const [from, to] of c.renames ?? []) git("mv", from, to);
  write(c.change);
  if (!c.local) {
    git("add", "-A");
    git("commit", "-qm", "head", "--allow-empty");
  }
  return repo;
}
