import type {
  AiInsights,
  AnalysisRecord,
  AnalysisResult,
  ChangedFile,
  CodeSymbol,
  DependencyEdge,
  DiproConfig,
  FeedbackVerdict,
  ProjectProfile,
  ProjectRecord,
} from "@dipro/domain";

/** Persistence boundary. Implementations: Postgres (local Docker for client projects, Neon for internal/dev). */
export interface StoragePort {
  /** Stores a completed run and returns its id. Receives an already-redacted result. */
  saveAnalysis(result: AnalysisResult): Promise<string>;
  /** Upserts a project by path with its scan profile (no source). Returns the project id. */
  saveProject(profile: ProjectProfile): Promise<string>;
  listProjects(): Promise<ProjectRecord[]>;
  getProject(id: string): Promise<ProjectRecord | null>;
  updateProject(
    id: string,
    patch: { name?: string; config?: Partial<DiproConfig> | null },
  ): Promise<ProjectRecord | null>;
  deleteProject(id: string): Promise<boolean>;

  /** Latest verdict per fingerprint of a project; fingerprints without one are absent. */
  getFeedback(projectId: string, fingerprints: string[]): Promise<Record<string, FeedbackVerdict>>;
  /** `null` clears it. */
  setFeedback(projectId: string, fingerprint: string, verdict: FeedbackVerdict | null): Promise<void>;
  /** `id` is chosen by the caller (a UUID), so the job can be queued before the row exists. */
  createRun(run: { id: string; projectId: string; baseRef: string; headRef: string }): Promise<AnalysisRecord>;
  updateRun(
    id: string,
    patch: Partial<Pick<AnalysisRecord, "status" | "stage" | "error" | "baseCommit" | "headCommit" | "finishedAt">>,
  ): Promise<void>;
  /** Stores the (already redacted) result and its findings, marks the run completed. */
  completeRun(id: string, result: AnalysisResult): Promise<void>;
  getRun(id: string): Promise<AnalysisRecord | null>;
  getRunResult(id: string): Promise<AnalysisResult | null>;
  /** Stores AI insights inside the run's result (`result.ai`). */
  setRunInsights(id: string, ai: AiInsights): Promise<void>;
  listRuns(projectId: string, limit: number): Promise<AnalysisRecord[]>;
  /** At startup: runs left pending/running by a previous process become `interrupted`. */
  interruptUnfinished(): Promise<number>;
}

export interface AnalyzeRequest {
  projectPath: string;
  base: string;
  head?: string;
  maxDepth?: number;
  config?: Partial<DiproConfig>;
  signal: AbortSignal;
  onProgress: (stage: string) => void;
}

/** The analysis engine, seen from the application. */
export interface AnalyzerPort {
  analyze(req: AnalyzeRequest): Promise<AnalysisResult>;
  scan(projectPath: string): Promise<ProjectProfile>;
  /** Validates the repo's `.dipro/config.json`; throws with a readable message. */
  checkConfig(projectPath: string): Promise<void>;
  graph(
    projectPath: string,
    ref: string,
    config?: Partial<DiproConfig>,
  ): Promise<{ commit: string; symbols: CodeSymbol[]; edges: DependencyEdge[] }>;
  reindex(
    projectPath: string,
    ref: string,
    full: boolean,
  ): Promise<{ commit: string; files: number; symbols: number; edges: number; durationMs: number; cacheHit: boolean }>;
}

/** Read-only access to the user's file system and git. */
export interface RepositoryPort {
  /** Real path of an existing directory (symlinks resolved), or null. */
  realDir(path: string): Promise<string | null>;
  isGitRepo(path: string): Promise<boolean>;
  branches(path: string): Promise<{ name: string; commit: string; date: string }[]>;
  commits(path: string, ref: string, limit: number): Promise<{ commit: string; date: string; subject: string }[]>;
  diff(path: string, base: string, head?: string): Promise<ChangedFile[]>;
  /** File text at a commit (`null` = working tree), path relative to the project; null if absent. */
  readFile(projectPath: string, commit: string | null, file: string): Promise<string | null>;
  /** Unified diff of one file between commits (`head` null = working tree, untracked files included). */
  fileDiff(projectPath: string, base: string, head: string | null, file: string): Promise<string>;
}

/** Phase 6 AI layer (ADR-005, ADR-013). Absent when AI is off: everything else keeps working. */
export interface AiPort {
  readonly provider: string;
  readonly model: string;
  insights(req: {
    result: AnalysisResult;
    /** Source code may be sent only when the project opted out of redaction (ADR-004). */
    sendSource: boolean;
    readFile: (commit: string | null, file: string) => Promise<string | null>;
    signal?: AbortSignal;
  }): Promise<{ insights: AiInsights; cached: boolean }>;
}

/** Background execution of analyses. */
export interface JobRunnerPort {
  enqueue(id: string, job: (signal: AbortSignal) => Promise<void>): void;
  /** Aborts a running job or drops a queued one. False if unknown. */
  cancel(id: string): boolean;
  /** 0 = running, n = n-th in the queue, null = not known to this runner. */
  position(id: string): number | null;
  /** Jobs waiting for a slot. */
  queued(): number;
}
