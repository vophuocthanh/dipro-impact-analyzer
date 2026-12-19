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
 */
export type DependencyKind =
  "imports" | "calls" | "renders" | "uses_hook" | "type_ref" | "implements" | "references" | "http";

/** url-match: HTTP call whose literal URL matches a route handler in the same repo (convention, not types). */
export type ExtractionMethod =
  | "typechecker"
  | "module-fallback"
  | "dynamic-import"
  | "broken-import"
  | "url-match"
  /** `P.x` on a typed object, linked to the literal's member `x` by name. */
  | "member-name";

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

export type TestKind = "unit" | "integration" | "e2e";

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
  /** Changed (non-test) symbols that no related test reaches. */
  untestedSymbols: string[];
  limits: AnalysisLimit[];
  stats: AnalysisStats;
  createdAt: string;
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
