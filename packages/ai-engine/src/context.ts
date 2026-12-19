import type { AiEvidence, AnalysisResult } from "@dipro/domain";
import { isSecretPath, scrubSecrets } from "./secrets.ts";

export interface ContextOptions {
  result: AnalysisResult;
  /** ADR-004: only when the project opted out of redaction. Otherwise paths, names and categories only. */
  sendSource: boolean;
  /** File text at a commit (`null` = working tree), or null if absent. */
  readFile: (commit: string | null, file: string) => Promise<string | null>;
  /** Rough input budget in characters (~4 per token). */
  maxChars?: number;
  /** Lines of code per side of one changed symbol. */
  maxLinesPerSide?: number;
}

export interface BuiltContext {
  /** JSON sent as the user message. */
  input: string;
  evidence: Map<string, AiEvidence>;
  sourceSent: boolean;
  omitted: { budget: number; secrets: number };
}

const name = (id: string) => id.slice(id.lastIndexOf("/") + 1);

/** P6.2: the smallest context that lets the model explain the change, each item under an evidence id. */
export async function buildContext(o: ContextOptions): Promise<BuiltContext> {
  const { result: r } = o;
  const maxChars = o.maxChars ?? 120_000;
  const maxLines = o.maxLinesPerSide ?? 60;
  const evidence = new Map<string, AiEvidence>();
  const omitted = { budget: 0, secrets: 0 };
  const head = r.headCommit === "WORKING_TREE" ? null : r.headCommit;
  const texts = new Map<string, Promise<string | null>>();
  const text = (commit: string | null, file: string) => {
    const k = `${commit}:${file}`;
    if (!texts.has(k))
      texts.set(
        k,
        o.readFile(commit, file).catch(() => null),
      );
    return texts.get(k)!;
  };
  const excerpt = async (commit: string | null, file: string, range?: { startLine: number; endLine: number }) => {
    if (!o.sendSource || !range) return undefined;
    const t = await text(commit, file);
    if (t === null) return undefined;
    const lines = t.split("\n").slice(range.startLine - 1, Math.min(range.endLine, range.startLine - 1 + maxLines));
    const s = scrubSecrets(lines.join("\n"));
    omitted.secrets += s.redacted;
    return s.text + (range.endLine - range.startLine + 1 > maxLines ? "\n… (truncated)" : "");
  };

  const riskOf = new Map((r.risks ?? []).map((x) => [x.symbolId, x]));
  const changed = [...r.changedSymbols].sort(
    (a, b) => (riskOf.get(b.symbolId)?.score ?? -1) - (riskOf.get(a.symbolId)?.score ?? -1),
  );

  let size = 0;
  const add = <T extends object>(list: T[], item: T, ev: AiEvidence): boolean => {
    const len = JSON.stringify(item).length;
    if (size + len > maxChars) return false;
    size += len;
    list.push(item);
    evidence.set(ev.id, ev);
    return true;
  };

  const changedOut: object[] = [];
  let n = 0;
  for (const c of changed) {
    if (isSecretPath(c.filePath)) {
      omitted.secrets++;
      continue;
    }
    const range = c.after ?? c.before!;
    const ev: AiEvidence = {
      id: `E${++n}`,
      kind: "changed_symbol",
      filePath: c.filePath,
      startLine: range.startLine,
      endLine: range.endLine,
      ref: c.symbolId,
    };
    const risk = riskOf.get(c.symbolId);
    const base = {
      evidenceId: ev.id,
      symbolId: c.symbolId,
      kind: c.kind,
      lines: `${ev.startLine}-${ev.endLine}`,
      changes: c.changes,
      categories: (c.categories ?? []).map((k) => k.category),
      signatureBefore: c.before?.signature,
      signatureAfter: c.after?.signature,
      risk: risk && { level: risk.level, score: risk.score, reasons: risk.factors.map((f) => f.reason) },
    };
    const withCode = {
      ...base,
      before: await excerpt(r.baseCommit, c.filePath, c.before),
      after: await excerpt(head, c.filePath, c.after),
    };
    if (!add(changedOut, withCode, ev) && !add(changedOut, base, ev)) omitted.budget++;
  }

  const affectedOut: object[] = [];
  const byDepth = [...r.impactFindings].sort((a, b) => a.depth - b.depth);
  n = 0;
  for (const f of byDepth) {
    const line = f.evidence.at(-1)?.line ?? 1;
    const ev: AiEvidence = {
      id: `A${++n}`,
      kind: "affected",
      filePath: f.affectedFile,
      startLine: line,
      endLine: line,
      ref: f.affectedSymbolId,
    };
    const item = {
      evidenceId: ev.id,
      symbolId: f.affectedSymbolId,
      kind: f.affectedKind,
      impact: f.impactType,
      path: f.dependencyPath.map(name).join(" > "),
    };
    if (!add(affectedOut, item, ev)) omitted.budget++;
  }

  const routesOut: object[] = [];
  n = 0;
  for (const x of r.affectedRoutes) {
    const ev: AiEvidence = {
      id: `R${++n}`,
      kind: "route",
      filePath: x.filePath,
      startLine: 1,
      endLine: 1,
      ref: x.path,
    };
    if (!add(routesOut, { evidenceId: ev.id, route: x.path, kind: x.kind, via: name(x.viaSymbolId) }, ev))
      omitted.budget++;
  }

  const testsOut: object[] = [];
  n = 0;
  for (const t of r.relatedTests) {
    const ev: AiEvidence = {
      id: `T${++n}`,
      kind: "test",
      filePath: t.filePath,
      startLine: 1,
      endLine: 1,
      ref: t.filePath,
    };
    if (!add(testsOut, { evidenceId: ev.id, file: t.filePath, kind: t.kind, covers: t.covers.map(name) }, ev))
      omitted.budget++;
  }

  const input = JSON.stringify({
    change: { base: r.baseRef, head: r.headRef, files: r.changedFiles.length, symbols: r.changedSymbols.length },
    sourceIncluded: o.sendSource,
    changedSymbols: changedOut,
    affected: affectedOut,
    routes: routesOut,
    relatedTests: testsOut,
    noRelatedTestFound: r.untestedSymbols.map(name),
    apiCalls: r.apiCalls.slice(0, 30).map((a) => `${a.method} ${a.url ?? "?"} (${name(a.symbolId)})`),
  });
  return { input, evidence, sourceSent: o.sendSource, omitted };
}
