// Framework-free domain model. No imports from Node, ts-morph, DB or HTTP here.

export type FileChangeStatus = "added" | "modified" | "deleted" | "renamed" | "copied";

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: FileChangeStatus;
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
}

/**
 * imports: module-level/side-effect or dynamic import · calls: call or `new` · renders: JSX tag
 * uses_hook: call to a hook · type_ref: type position only (no runtime dependency) · references: other value reads
 * implements: type position the consumer must conform to (`const x: T = {...}`, `satisfies T`, `implements T`, return type).
 */
export type DependencyKind = "imports" | "calls" | "renders" | "uses_hook" | "type_ref" | "implements" | "references";

export type ExtractionMethod = "typechecker" | "module-fallback" | "dynamic-import" | "broken-import";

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

/** Something static analysis could not prove. Listed in the report so nothing is missed silently. */
export interface AnalysisLimit {
  kind: "unresolved-import" | "dynamic-import" | "file-too-large" | "generated-skipped" | "parse-error" | "config";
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
  limits: AnalysisLimit[];
  stats: AnalysisStats;
  createdAt: string;
}
