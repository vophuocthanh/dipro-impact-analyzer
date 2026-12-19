import type {
  AffectedRoute,
  AffectedState,
  ChangedFile,
  ChangedSymbol,
  ChangeCategory,
  ImpactFinding,
  MiddlewareInfo,
  ReviewHotspot,
  RiskCategory,
  RiskFactor,
  RiskFinding,
  RiskLevel,
  SourceEvidence,
  StateStore,
} from "@dipro/domain";
import { isTestFile } from "../classify/classify.ts";

/**
 * M07 rule-based risk. Every rule has an id, a category, a weight (overridable in `.dipro/config.json`) and must
 * point at file:line. score = Σ weight × value, capped at 100: an internal priority for review, NOT a probability.
 * AI never sets these numbers (ADR-005).
 */
export const RISK_RULES = {
  "auth-change": { category: "authentication", weight: 30 },
  "middleware-change": { category: "security", weight: 30 },
  "removed-in-use": { category: "api_compatibility", weight: 40 },
  "contract-change": { category: "api_compatibility", weight: 25 },
  "api-call-change": { category: "api_compatibility", weight: 15 },
  "state-change": { category: "state_management", weight: 20 },
  "data-change": { category: "data_integrity", weight: 20 },
  "validation-change": { category: "validation", weight: 15 },
  "ui-change": { category: "ui_behavior", weight: 5 },
  "wide-reach": { category: "shared_code", weight: 25 },
  "no-related-test": { category: "test_coverage", weight: 15 },
  "dependency-change": { category: "configuration", weight: 15 },
  "config-change": { category: "configuration", weight: 10 },
} as const satisfies Record<string, { category: RiskCategory; weight: number }>;
export type RiskRuleId = keyof typeof RISK_RULES;
export const RISK_RULE_IDS = Object.keys(RISK_RULES) as RiskRuleId[];

const BY_CATEGORY: Partial<Record<ChangeCategory, RiskRuleId>> = {
  auth: "auth-change",
  api: "api-call-change",
  state: "state-change",
  database: "data-change",
  validation: "validation-change",
  ui: "ui-change",
  dependency: "dependency-change",
  config: "config-change",
};

const SUGGESTION: Record<RiskCategory, string> = {
  authentication: "Test sign-in, sign-out, token refresh and a protected route with an expired session.",
  security: "Check which routes the middleware now covers, and open protected pages without a session.",
  api_compatibility: "Check every caller listed against the new signature or response; run the API's tests.",
  data_integrity: "Check writes and migrations on a copy of real data; look for lost or overwritten fields.",
  state_management: "Check the screens that read this state after the action that changes it (stale data, cache).",
  validation: "Test valid, invalid and boundary input on the affected forms.",
  ui_behavior: "Check the affected screens, including loading, empty and error states.",
  shared_code: "Many screens depend on this change: smoke-test the affected routes listed.",
  test_coverage: "No related test was found: run or add a test that covers this change.",
  configuration: "Check build, environment variables and dependency versions on a clean install.",
};

const EXECUTABLE = new Set(["function", "method", "hook", "component", "class"]);

export const riskLevel = (score: number): RiskLevel =>
  score >= 60 ? "high" : score >= 35 ? "medium" : score >= 15 ? "low" : "info";

export interface RiskInput {
  changedFiles: ChangedFile[];
  changedSymbols: ChangedSymbol[];
  impactFindings: ImpactFinding[];
  affectedRoutes: AffectedRoute[];
  untestedSymbols: string[];
  testFiles: number;
  affectedState: AffectedState[];
  middleware: MiddlewareInfo[];
  testDirs?: string[];
  weights?: Partial<Record<string, number>>;
}

export function assessRisk(input: RiskInput): { risks: RiskFinding[]; hotspots: ReviewHotspot[] } {
  const weight = (id: RiskRuleId) => input.weights?.[id] ?? RISK_RULES[id].weight;
  const findingByAffected = new Map(input.impactFindings.map((f) => [f.affectedSymbolId, f]));
  const direct = new Map<string, ImpactFinding[]>();
  const reach = new Map<string, { routes: AffectedRoute[]; components: number; first?: ImpactFinding }>();
  for (const f of input.impactFindings) {
    if (f.depth === 1) direct.set(f.sourceSymbolId, [...(direct.get(f.sourceSymbolId) ?? []), f]);
    const r = reach.get(f.sourceSymbolId) ?? { routes: [], components: 0 };
    if (f.affectedKind === "component") r.components++;
    reach.set(f.sourceSymbolId, r);
  }
  // shortcut: reach is credited to the change the traversal reached it from first (multi-source BFS); a second
  // change reaching the same screens is under-scored. Run one traversal per change if that matters in review.
  for (const route of input.affectedRoutes) {
    const f = findingByAffected.get(route.viaSymbolId);
    const source = f?.sourceSymbolId ?? route.viaSymbolId;
    const r = reach.get(source) ?? { routes: [], components: 0 };
    r.routes.push(route);
    if (f && (!r.first || f.depth > r.first.depth)) r.first = f;
    reach.set(source, r);
  }
  const untested = new Set(input.untestedSymbols);
  const middlewareFiles = new Set(input.middleware.map((m) => m.filePath));
  const stateWriters = new Map<string, AffectedState>();
  for (const s of input.affectedState) for (const id of s.changedBy) stateWriters.set(id, s);

  const risks: RiskFinding[] = [];
  for (const c of input.changedSymbols) {
    if (isTestFile(c.filePath, input.testDirs)) continue;
    const line = c.after?.startLine ?? c.before?.startLine ?? 1;
    const at = (l = line, file = c.filePath): SourceEvidence => ({
      filePath: file,
      line: l,
      extractionMethod: "typechecker",
    });
    const factors: RiskFactor[] = [];
    const add = (rule: RiskRuleId, value: number, reason: string, evidence: SourceEvidence[], confidence: number) => {
      const w = weight(rule);
      if (w <= 0 || value <= 0 || !evidence.length) return; // no evidence, no factor
      factors.push({
        rule,
        category: RISK_RULES[rule].category,
        weight: w,
        value: round(value),
        contribution: round(w * value),
        reason,
        evidence,
        confidence: round(confidence),
      });
    };

    for (const k of c.categories ?? []) {
      const rule = BY_CATEGORY[k.category];
      if (rule && !factors.some((f) => f.rule === rule))
        add(rule, 1, `${label(k.category)} code changed (rule ${k.rule})`, [at(k.line ?? line)], k.confidence);
    }
    if (middlewareFiles.has(c.filePath))
      add("middleware-change", 1, "Middleware changed: it runs before every route it matches", [at()], 1);

    const users = direct.get(c.symbolId) ?? [];
    const usedBy = users.map((f) => f.evidence[f.evidence.length - 1]!).slice(0, 5);
    if (c.changes.includes("removed") && users.length)
      add(
        "removed-in-use",
        1,
        `Removed, but still used in ${users.length} place(s)`,
        usedBy,
        Math.max(...users.map((f) => f.confidence)),
      );
    else if (users.length && c.changes.some((x) => x === "signature_changed" || x === "export_changed"))
      add(
        "contract-change",
        1,
        `Signature or export changed; ${users.length} direct caller(s) must still match`,
        [at(), ...usedBy],
        1,
      );

    const st = stateWriters.get(c.symbolId);
    if (st && !factors.some((f) => f.rule === "state-change"))
      add(
        "state-change",
        1,
        `Writes shared state ${st.store.name} (${st.store.kind.replace("_", " ")}) read by ${st.readers.length} place(s)`,
        [at(), ...st.readers.slice(0, 3).map((r) => at(r.line, r.filePath))],
        0.9,
      );

    const r = reach.get(c.symbolId);
    if (r && (r.routes.length || r.components)) {
      const value = Math.min(1, r.routes.length / 5 + r.components / 25);
      const ev = r.first?.evidence.length ? r.first.evidence.slice(-3) : [at()];
      add(
        "wide-reach",
        value,
        `Reaches ${r.routes.length} route(s) and ${r.components} component(s)`,
        ev,
        r.first?.confidence ?? 1,
      );
    }
    // Only code that runs (a store's reducers do): an added i18n string or config value is not a review risk.
    if (untested.has(c.symbolId) && (EXECUTABLE.has(c.kind) || st))
      add(
        "no-related-test",
        1,
        `No related test found among ${input.testFiles} test file(s); this does not prove none exists`,
        [at()],
        0.6,
      );

    if (!factors.length) continue;
    risks.push(finding(c.symbolId, c.filePath, line, factors, r?.first?.dependencyPath));
  }

  // Changes without symbols: package.json, env, build config.
  for (const f of input.changedFiles) {
    const factors: RiskFactor[] = [];
    for (const k of f.categories ?? []) {
      const rule = BY_CATEGORY[k.category];
      const w = rule ? weight(rule) : 0;
      if (!rule || w <= 0 || factors.some((x) => x.rule === rule)) continue;
      factors.push({
        rule,
        category: RISK_RULES[rule].category,
        weight: w,
        value: 1,
        contribution: w,
        reason: `${label(k.category)} file ${f.status} (rule ${k.rule})`,
        evidence: [{ filePath: f.path, line: k.line ?? 1, extractionMethod: "typechecker" }],
        confidence: round(k.confidence),
      });
    }
    if (factors.length) risks.push(finding(`${f.path}#*`, f.path, factors[0]!.evidence[0]!.line, factors));
  }

  risks.sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath));
  const hotspots: ReviewHotspot[] = risks
    .filter((r) => r.level !== "info")
    .slice(0, 10)
    .map((r) => {
      const top = [...r.factors].sort((a, b) => b.contribution - a.contribution);
      const own = top.flatMap((f) => f.evidence).find((e) => e.filePath === r.filePath);
      return {
        filePath: r.filePath,
        line: own?.line ?? r.line,
        symbolId: r.symbolId,
        level: r.level,
        score: r.score,
        reasons: top.slice(0, 3).map((f) => f.reason),
      };
    });
  return { risks, hotspots };
}

function finding(
  symbolId: string,
  filePath: string,
  line: number,
  factors: RiskFactor[],
  dependencyPath?: string[],
): RiskFinding {
  const total = factors.reduce((s, f) => s + f.contribution, 0);
  const score = Math.min(100, Math.round(total));
  // The category is the strongest kind of risk; reach and missing tests only add weight to it.
  const main =
    [...factors]
      .filter((f) => f.category !== "shared_code" && f.category !== "test_coverage")
      .sort(byContribution)[0] ?? [...factors].sort(byContribution)[0]!;
  const confidence = total ? factors.reduce((s, f) => s + f.confidence * f.contribution, 0) / total : 0;
  return {
    symbolId,
    filePath,
    line,
    category: main.category,
    level: riskLevel(score),
    score,
    factors: [...factors].sort(byContribution),
    ...(dependencyPath ? { dependencyPath } : {}),
    confidence: round(confidence),
    suggestion: SUGGESTION[main.category],
  };
}

const byContribution = (a: RiskFactor, b: RiskFactor) => b.contribution - a.contribution;
const round = (n: number) => Math.round(n * 100) / 100;
const label = (c: ChangeCategory) => c.charAt(0).toUpperCase() + c.slice(1).replace("_", " ");

/** M06.5 stores whose declaration or a writer changed, with the readers inside the impact zone. */
export function affectedStateOf(stores: StateStore[], changed: Set<string>, zone: Set<string>): AffectedState[] {
  const out: AffectedState[] = [];
  for (const s of stores) {
    const changedBy = [...new Set([s.symbolId, ...s.writers.map((w) => w.symbolId)])].filter(
      (id): id is string => !!id && changed.has(id),
    );
    if (!changedBy.length) continue;
    out.push({
      store: { id: s.id, kind: s.kind, name: s.name, symbolId: s.symbolId, filePath: s.filePath, line: s.line },
      changedBy,
      readers: s.readers.filter((r) => zone.has(r.symbolId)),
    });
  }
  return out;
}
