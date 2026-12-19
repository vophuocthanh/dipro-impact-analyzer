import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";
import type { DiproConfig } from "@dipro/domain";
import { RISK_RULE_IDS } from "../risk/risk.ts";

export const CONFIG_FILE = ".dipro/config.json";

const Schema = z
  .object({
    ignore: z.array(z.string().min(1)).default([]),
    sourceDirs: z.array(z.string().min(1)).default([]),
    testDirs: z.array(z.string().min(1)).default([]),
    redactSource: z.boolean().default(true),
    /** Rule weights, 0..100; 0 turns a rule off. Unknown rule ids are rejected so a typo is not silently ignored. */
    risk: z
      .object({ weights: z.partialRecord(z.enum(RISK_RULE_IDS as [string, ...string[]]), z.number().min(0).max(100)) })
      .strict()
      .optional(),
  })
  .strict();

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Read and validate `.dipro/config.json`; defaults when absent. Throws ConfigError with every problem listed. */
export function loadConfig(projectPath: string): DiproConfig {
  const path = join(projectPath, CONFIG_FILE);
  if (!existsSync(path)) return Schema.parse({});
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`${CONFIG_FILE}: invalid JSON (${e instanceof Error ? e.message : String(e)})`);
  }
  const r = Schema.safeParse(raw);
  if (!r.success)
    throw new ConfigError(
      `${CONFIG_FILE} is invalid:\n` +
        r.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n"),
    );
  return r.data;
}

/** `src/legacy` and `src/legacy/**` both cover everything under the folder. */
export const matchesAny = (path: string, globs: string[]) =>
  globs.some((g) => posix.matchesGlob(path, g) || posix.matchesGlob(path, `${g.replace(/\/$/, "")}/**`));
