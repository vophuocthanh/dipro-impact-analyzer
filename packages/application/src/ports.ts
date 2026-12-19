import type { AnalysisResult, ProjectProfile } from "@dipro/domain";

/** Persistence boundary. Implementations: Postgres (local Docker for client projects, Neon for internal/dev). */
export interface StoragePort {
  /** Stores a completed run and returns its id. Receives an already-redacted result. */
  saveAnalysis(result: AnalysisResult): Promise<string>;
  /** Upserts a project by path with its scan profile (no source). Returns the project id. */
  saveProject(profile: ProjectProfile): Promise<string>;
}
