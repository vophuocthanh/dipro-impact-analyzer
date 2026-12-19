import type { AnalysisResult } from "@dipro/domain";

/** Persistence boundary. Implementations: Postgres (local Docker for client projects, Neon for internal/dev). */
export interface StoragePort {
  /** Stores a completed run and returns its id. Receives an already-redacted result. */
  saveAnalysis(result: AnalysisResult): Promise<string>;
}
