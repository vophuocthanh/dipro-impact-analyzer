import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { CodeSymbol } from "@dipro/domain";
import { ANALYZER_VERSION, type CodeIndex } from "../code-intelligence/indexer.ts";

/**
 * Index snapshots keyed by commit. A commit fixes every tracked file (sources, tsconfig, lockfile), so
 * (analyzer version, commit, project subfolder, options, .dipro config) identifies the index without hashing configs.
 * shortcut: no eviction and no working-tree caching; add LRU size cap / status-hash keys when needed.
 */
export function cacheKey(commit: string, prefix: string, maxFileBytes: number, config: string): string {
  return createHash("sha1").update([ANALYZER_VERSION, commit, prefix, maxFileBytes, config].join("\0")).digest("hex");
}

type Serialized = Omit<CodeIndex, "symbols"> & { symbols: CodeSymbol[] };

export async function loadIndex(dir: string, key: string): Promise<CodeIndex | null> {
  try {
    const data = JSON.parse(gunzipSync(await readFile(join(dir, `${key}.json.gz`))).toString()) as Serialized;
    return { ...data, symbols: new Map(data.symbols.map((s) => [s.id, s])) };
  } catch {
    return null;
  }
}

export async function saveIndex(dir: string, key: string, index: CodeIndex): Promise<void> {
  await mkdir(dir, { recursive: true });
  const data: Serialized = { ...index, symbols: [...index.symbols.values()] };
  // Unique per writer: worker threads share one pid, and two of them may index the same commit at once.
  const tmp = join(dir, `${key}.${randomUUID()}.tmp`);
  await writeFile(tmp, gzipSync(JSON.stringify(data)));
  await rename(tmp, join(dir, `${key}.json.gz`)); // atomic: readers never see a partial file
}
