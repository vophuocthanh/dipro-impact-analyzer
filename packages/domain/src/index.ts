// Framework-free domain model. No imports from Node, ts-morph, DB or HTTP here.

export type FileChangeStatus = "added" | "modified" | "deleted" | "renamed" | "copied";

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: FileChangeStatus;
  /** Set for files without symbols (styles, package.json, lockfiles, env, config). */
  categories?: Classification[];
}

/** M03.2 technical purpose of a change. Assigned by deterministic rules; one change can have several. */
export type ChangeCategory =
  "ui" | "business_logic" | "api" | "state" | "auth" | "validation" | "database" | "config" | "dependency" | "test";

export interface Classification {
  category: ChangeCategory;
  confidence: number;
  /** Rule that fired, e.g. `validation:zod-call`. */
  rule: string;
  /** Line (head revision, or base for removals) that triggered the rule. No source text: see ADR-004. */
  line?: number;
}

/** `method`/`property` = members of a class or of an exported object literal (`file#svc.login`). `module` = file-level code. */
export type SymbolKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "variable"
  | "component"
  | "hook"
  | "method"
  | "property"
  | "module";

export interface CodeSymbol {
  /** `${filePath}#${name}` — name alone is not unique across files. */
  id: string;
  name: string;
  kind: SymbolKind;
  filePath: string;
  startLine: number;
  endLine: number;
  exported: boolean;
  signature?: string;
  /** Member entries (`name:signature`) for interfaces, object type literals and object-literal variables. */
  shape?: string[];
  contentHash: string;
}

/**
 * members_added: the old shape is a subset of the new one (interface / object type / object literal). Code that
 * only reads the shape is unaffected; only code that must conform to it (`implements` edges) is.
 */
export type SymbolChangeType =
  "added" | "removed" | "signature_changed" | "members_added" | "body_changed" | "export_changed";

export interface ChangedSymbol {
  symbolId: string;
  name: string;
  kind: SymbolKind;
  filePath: string;
  changes: SymbolChangeType[];
  before?: { startLine: number; endLine: number; signature?: string };
  after?: { startLine: number; endLine: number; signature?: string };
  categories?: Classification[];
}

/**
 * imports: module-level/side-effect or dynamic import · calls: call or `new` · renders: JSX tag
 * uses_hook: call to a hook · type_ref: type position only (no runtime dependency) · references: other value reads
 * implements: type position the consumer must conform to (`const x: T = {...}`, `satisfies T`, `implements T`, return type).
 * state: reads shared state another symbol writes (Redux slice through its store key, React context through its
 * provider, TanStack Query cache entry through its key). Matched by AST convention, not by types.
 */
export type DependencyKind =
  "imports" | "calls" | "renders" | "uses_hook" | "type_ref" | "implements" | "references" | "http" | "state";

/** url-match: HTTP call whose literal URL matches a route handler in the same repo (convention, not types). */
export type ExtractionMethod =
  | "typechecker"
  | "module-fallback"
  | "dynamic-import"
  | "broken-import"
  | "url-match"
  /** `P.x` on a typed object, linked to the literal's member `x` by name. */
  | "member-name"
  /** Shared state matched by store key, context identity or query key (see `state` edges). */
  | "state-key";

export interface SourceEvidence {
  filePath: string;
  line: number;
  extractionMethod: ExtractionMethod;
}

/** `from` is the consumer, `to` is the dependency: from depends on to. */
export interface DependencyEdge {
  from: string;
  to: string;
  kind: DependencyKind;
  confidence: number;
  evidence: SourceEvidence;
}

export interface Route {
  path: string;
  /** page | layout | route | loading | error | template | not-found | pages-router */
  kind: string;
  filePath: string;
}

export interface ImpactFinding {
  sourceSymbolId: string;
  affectedSymbolId: string;
  affectedKind: SymbolKind;
  affectedFile: string;
  impactType: "direct" | "indirect";
  depth: number;
  /** Product of edge confidences along the path. */
  confidence: number;
  /** Symbol ids from the changed symbol to the affected one. */
  dependencyPath: string[];
  evidence: SourceEvidence[];
  reason: string;
}

export interface AffectedRoute extends Route {
  /** Symbol that put this route in the impact zone. */
  viaSymbolId: string;
  viaLayout?: string;
}

/** M04.5 an HTTP request found in source. */
export interface ApiCall {
  /** Symbol whose code makes the request. */
  symbolId: string;
  filePath: string;
  line: number;
  /** GET / POST / ... ; `UNKNOWN` when not a literal. */
  method: string;
  /** Normalized path pattern (`/api/users/:id`), or null when the URL is not a literal/template. */
  url: string | null;
  /** The template started with an expression (base URL) that was dropped: the host is not known. */
  baseDropped: boolean;
  client: "fetch" | "axios" | "ky";
  /** Route handler in this repo the URL matches (`app/api/users/[id]/route.ts#GET`). */
  handlerSymbolId?: string;
}

export type TestKind = "unit" | "component" | "integration" | "e2e" | "api";

/** M09.1 every test file found in the project, by kind. Nothing is run. */
export interface TestInventory {
  files: number;
  byKind: Partial<Record<TestKind, number>>;
}

/** M04.6 */
export type StateKind = "redux_slice" | "zustand_store" | "react_context" | "query_key";

export interface StateAccess {
  symbolId: string;
  filePath: string;
  line: number;
  /** Last line of the call, for writes that span lines (`invalidateQueries({ ... })`). */
  endLine?: number;
  /** Fields read (`state.user.name` → `name`) or the query key (`vocabulary/list/…`). Best effort. */
  fields?: string[];
}

/** A piece of shared state and the code that reads and writes it. */
export interface StateStore {
  /** `redux:<slice symbol>`, `zustand:<store>`, `context:<context symbol>`, `query:<first key part>`. */
  id: string;
  kind: StateKind;
  name: string;
  /** Declaring symbol (slice, store hook, context). Query keys have none. */
  symbolId?: string;
  filePath: string;
  line: number;
  readers: StateAccess[];
  /** Code that changes it: the slice / store itself, context providers, query invalidation and setQueryData. */
  writers: StateAccess[];
}

/** M06.5 state touched by the change: its declaration or a writer changed. */
export interface AffectedState {
  store: Omit<StateStore, "readers" | "writers">;
  /** Changed symbols among the declaration and the writers. */
  changedBy: string[];
  /** Readers inside the impact zone. */
  readers: StateAccess[];
}

/** M04.7 a test file related to the change. */
export interface RelatedTest {
  filePath: string;
  kind: TestKind;
  /** import: the test reaches a changed symbol through the graph; naming: `x.ts` ↔ `x.test.ts` only. */
  via: "import" | "naming";
  /** Changed symbols this test covers. */
  covers: string[];
}

/** Something static analysis could not prove. Listed in the report so nothing is missed silently. */
export interface AnalysisLimit {
  kind:
    | "unresolved-import"
    | "dynamic-import"
    | "file-too-large"
    | "generated-skipped"
    | "parse-error"
    | "config"
    | "workspace-build-output";
  filePath: string;
  line?: number;
  detail: string;
  /** Module specifier, for unresolved imports. */
  specifier?: string;
}

/** Next.js middleware/proxy and the route matchers it applies to (null = every route). */
export interface MiddlewareInfo {
  filePath: string;
  matchers: string[] | null;
}

export interface AnalysisStats {
  files: number;
  symbols: number;
  edges: number;
  durationMs: number;
  /** Duration per pipeline stage, ms. */
  stages: Record<string, number>;
  rssPeakMB: number;
  cacheHit: boolean;
}

export interface AnalysisResult {
  projectPath: string;
  baseRef: string;
  headRef: string;
  baseCommit: string;
  headCommit: string | "WORKING_TREE";
  changedFiles: ChangedFile[];
  changedSymbols: ChangedSymbol[];
  impactFindings: ImpactFinding[];
  affectedRoutes: AffectedRoute[];
  /** Runtime import cycles between files (type-only references excluded). */
  cycles: string[][];
  /** HTTP requests made by changed or affected symbols. */
  apiCalls: ApiCall[];
  relatedTests: RelatedTest[];
  /** Changed (non-test) symbols for which no related test was found. Not proof that none exists. */
  untestedSymbols: string[];
  /** Absent in results saved before V2. */
  testInventory?: TestInventory;
  affectedState?: AffectedState[];
  risks?: RiskFinding[];
  hotspots?: ReviewHotspot[];
  /** Phase 6, generated on request. Absent until someone asks for it, and when AI is off. */
  ai?: AiInsights;
  limits: AnalysisLimit[];
  stats: AnalysisStats;
  createdAt: string;
}

/**
 * M07.1 groups. Added to the spec's list: `shared_code` (many screens depend on the change) and `configuration`
 * (dependency / build / env). Concurrency, performance and error handling have no deterministic rule yet.
 */
export type RiskCategory =
  | "authentication"
  | "security"
  | "api_compatibility"
  | "data_integrity"
  | "state_management"
  | "validation"
  | "ui_behavior"
  | "test_coverage"
  | "shared_code"
  | "configuration";

/** M07.3 */
export type RiskLevel = "high" | "medium" | "low" | "info";

/** One rule that fired. `contribution = weight × value`; the score is their sum, capped at 100. */
export interface RiskFactor {
  rule: string;
  category: RiskCategory;
  weight: number;
  /** 0..1, how strongly the rule's condition holds. */
  value: number;
  contribution: number;
  reason: string;
  /** Required: a factor without file:line evidence is not reported. */
  evidence: SourceEvidence[];
  confidence: number;
}

/**
 * M07.2 risk of one change, from deterministic rules. The score is an internal priority, NOT a probability of a bug.
 */
export interface RiskFinding {
  /** The changed symbol, or `file#*` for a change without symbols (package.json, config). */
  symbolId: string;
  filePath: string;
  line: number;
  category: RiskCategory;
  level: RiskLevel;
  score: number;
  factors: RiskFactor[];
  /** Path from the change to the furthest route it reaches, when any. */
  dependencyPath?: string[];
  /** Contribution-weighted confidence of the factors. */
  confidence: number;
  /** M07.4 what to check. */
  suggestion: string;
}

/** M10.2 where a reviewer should look first. */
export interface ReviewHotspot {
  filePath: string;
  line: number;
  symbolId: string;
  level: RiskLevel;
  score: number;
  reasons: string[];
}

/** `.dipro/config.json` `risk`: override rule weights (0 disables a rule). */
export interface RiskConfig {
  weights: Partial<Record<string, number>>;
}

/** M01.2 what the scanner found in a project. Facts only, read from package.json / lockfiles / folders. */
export interface ProjectProfile {
  name: string;
  path: string;
  language: "typescript" | "javascript";
  /** e.g. `{ name: "next", version: "16.0.1" }`; version is the installed one when known, else the declared range. */
  frameworks: { name: string; version: string }[];
  packageManager: "pnpm" | "yarn" | "npm" | "bun" | "unknown";
  router: "next-app" | "next-pages" | "next-app+pages" | "react-router" | "none";
  aliases: string[];
  testFrameworks: string[];
  stateLibraries: string[];
  httpClients: string[];
  validationLibraries: string[];
  /** Feature folders (`src/features/*`, `src/modules/*`). */
  modules: string[];
  /** Workspace packages of the surrounding monorepo, with source dirs when found. */
  workspacePackages: { name: string; dir: string }[];
  configFile: string | null;
}

/** `.dipro/config.json` in the analyzed project (M01.4). Paths are project-relative globs. */
export interface DiproConfig {
  ignore: string[];
  sourceDirs: string[];
  testDirs: string[];
  redactSource: boolean;
  risk?: RiskConfig;
}

// --- Persistence records and progress events (shared by API, Web and storage) ---

export type AnalysisStatus = "pending" | "running" | "completed" | "failed" | "cancelled" | "interrupted";

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  profile: ProjectProfile | null;
  /** Overrides `.dipro/config.json` of the repo when set (PATCH /projects/:id). */
  config: Partial<DiproConfig> | null;
  createdAt: string;
}

export interface AnalysisRecord {
  id: string;
  projectId: string;
  baseRef: string;
  headRef: string;
  baseCommit: string | null;
  headCommit: string | null;
  status: AnalysisStatus;
  /** Pipeline stage while running (git_diff, index, symbol_diff, impact). */
  stage: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export type AnalysisEvent =
  { type: "stage"; stage: string } | { type: "status"; status: AnalysisStatus; error?: string | null };

// Feedback on findings (M07.5, minimal)
export type FeedbackVerdict = "correct" | "not_relevant" | "false_positive";

/**
 * Stable id of a finding across runs: the changed symbol and the affected one. The path is left out on purpose,
 * so a refactor of a symbol in between does not lose the feedback (ADR-010). FNV-1a 64, pure (no node:crypto).
 */
export function findingFingerprint(f: Pick<ImpactFinding, "sourceSymbolId" | "affectedSymbolId">): string {
  let h = 0xcbf29ce484222325n;
  for (const ch of `${f.sourceSymbolId}\0${f.affectedSymbolId}`) {
    h ^= BigInt(ch.codePointAt(0)!);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

/** Files whose content must never leave the repo through the API (snippets, diffs). Matched by path only. */
export const isSecretPath = (path: string): boolean =>
  /(^|\/)(\.env(\.[\w.-]+)?|\.npmrc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|keystore|jks))$/i.test(
    path,
  );

export interface ImpactFindingView extends ImpactFinding {
  fingerprint: string;
  feedback: FeedbackVerdict | null;
}

// ---- Phase 6: AI layer (ADR-013). Every claim cites evidence ids from the context that was sent. ----

/** A piece of the analysis sent to the AI; claims must cite these ids. */
export interface AiEvidence {
  id: string;
  kind: "changed_symbol" | "affected" | "test" | "route";
  filePath: string;
  startLine: number;
  endLine: number;
  /** Symbol id, route path or test file. */
  ref: string;
}
export type AiPriority = "high" | "medium" | "low";
export interface AiBehaviorChange {
  symbolId: string;
  previous: string;
  current: string;
  impact: string;
  evidence: string[];
}
export interface AiTestScenario {
  id: string;
  title: string;
  objective: string;
  preconditions: string[];
  steps: string[];
  expected: string;
  priority: AiPriority;
  evidence: string[];
}
export interface AiChecklistItem {
  text: string;
  evidence: string[];
}
/** M10.6: shown to the user only; never posted anywhere. */
export interface AiCommentDraft {
  filePath: string;
  line: number;
  body: string;
  evidence: string[];
}
export interface AiInsights {
  label: "AI-inferred";
  provider: string;
  model: string;
  promptVersion: string;
  generatedAt: string;
  /** False when the project keeps source redacted: only paths, names and categories were sent. */
  sourceSent: boolean;
  summary: string;
  summaryEvidence: string[];
  behaviorChanges: AiBehaviorChange[];
  testScenarios: AiTestScenario[];
  checklist: AiChecklistItem[];
  commentDrafts: AiCommentDraft[];
  /** Evidence the kept claims cite. */
  evidence: AiEvidence[];
  /** Claims the model made, and those dropped because their evidence was missing or not in the input (§5.3). */
  claims: { total: number; rejected: number };
  /** Context left out to stay within the token budget, or lines that looked like a secret. */
  omitted: { budget: number; secrets: number };
  usage?: { inputTokens: number; outputTokens: number };
}

// ---- Phase 7: history and comparison (M06.8, M11.9) ----

export interface ComparedSymbol {
  symbolId: string;
  kind: SymbolKind;
  filePath: string;
}
/** What differs between an earlier and a later run of the same project. */
export interface RunComparison {
  affected: { added: ComparedSymbol[]; removed: ComparedSymbol[]; unchanged: number };
  routes: { added: Route[]; removed: Route[]; unchanged: number };
  changedSymbols: { added: string[]; removed: string[]; unchanged: number };
  risks: {
    added: { symbolId: string; level: RiskLevel; score: number }[];
    removed: { symbolId: string; level: RiskLevel; score: number }[];
    levelChanged: { symbolId: string; from: RiskLevel; to: RiskLevel }[];
  };
}
export interface RecurringSymbol extends ComparedSymbol {
  /** Runs it appears in, out of `ProjectTrends.runs`. */
  runs: number;
}
/** Across the latest completed runs of a project. Only symbols seen in at least two runs. */
export interface ProjectTrends {
  runs: number;
  /** Affected again and again by different changes. */
  recurringAffected: RecurringSymbol[];
  /** Changed in many runs (churn). */
  recurringChanged: RecurringSymbol[];
  /** In the middle of many impact paths: shared dependencies that carry changes to other code. */
  sharedDependencies: RecurringSymbol[];
}
