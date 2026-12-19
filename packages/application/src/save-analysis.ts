import type { AnalysisResult } from "@dipro/domain";
import type { StoragePort } from "./ports.ts";

export interface SaveAnalysisOptions {
  /** Default true (ADR-004): never persist source fragments such as signatures. */
  redactSource?: boolean;
}

/** Removes source code fragments; paths, symbol names, lines and graph data stay. */
export function redactSource(r: AnalysisResult): AnalysisResult {
  return {
    ...r,
    changedSymbols: r.changedSymbols.map(({ before, after, ...c }) => ({
      ...c,
      before: before && { startLine: before.startLine, endLine: before.endLine },
      after: after && { startLine: after.startLine, endLine: after.endLine },
    })),
  };
}

export function saveAnalysis(storage: StoragePort, result: AnalysisResult, opts: SaveAnalysisOptions = {}) {
  return storage.saveAnalysis(opts.redactSource === false ? result : redactSource(result));
}
