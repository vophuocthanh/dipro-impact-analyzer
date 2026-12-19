import type {
  AffectedRoute,
  ChangedSymbol,
  CodeSymbol,
  DependencyEdge,
  ImpactFinding,
  MiddlewareInfo,
  Route,
  SymbolKind,
} from "@dipro/domain";

export interface TraverseOptions {
  maxDepth?: number;
}

const TYPE_KINDS = new Set<SymbolKind>(["interface", "type", "enum", "class"]);
const fileOf = (id: string) => id.slice(0, id.lastIndexOf("#"));

/**
 * Multi-source BFS over reverse edges (dependency -> consumers). O(V + E) for the visited subgraph.
 *
 * Type-only edges (type_ref, implements) are followed only when the node's *type* can have changed: type
 * declarations, or a changed symbol whose signature/export changed or that was removed. A body-only change, and
 * anything reached transitively through runtime use, does not change what a type-only consumer sees.
 *
 * A pure shape extension (`members_added`) cannot break code that only reads the shape. It propagates through
 * type aliases/interfaces built from it and stops at consumers that must conform to it (`implements` edges).
 */
export function traceImpact(
  changed: ChangedSymbol[],
  edges: DependencyEdge[],
  symbols: Map<string, CodeSymbol>,
  { maxDepth = 12 }: TraverseOptions = {},
): ImpactFinding[] {
  const reverse = new Map<string, DependencyEdge[]>();
  for (const e of edges) {
    const list = reverse.get(e.to);
    if (list) list.push(e);
    else reverse.set(e.to, [e]);
  }

  type Visit = {
    source: string;
    /** Propagating a pure shape extension. */
    additive: boolean;
    depth: number;
    confidence: number;
    path: string[];
    evidence: DependencyEdge["evidence"][];
  };
  const visited = new Map<string, Visit>();
  const changedById = new Map(changed.map((c) => [c.symbolId, c]));
  // Added symbols have no consumers outside the change itself; everything else seeds the search.
  const seeds = changed.filter((c) => !(c.changes.length === 1 && c.changes[0] === "added"));
  let frontier: string[] = [];
  for (const s of seeds) {
    if (visited.has(s.symbolId)) continue;
    const additive =
      s.changes.includes("members_added") && s.changes.every((x) => x === "members_added" || x === "body_changed");
    visited.set(s.symbolId, {
      source: s.symbolId,
      additive,
      depth: 0,
      confidence: 1,
      path: [s.symbolId],
      evidence: [],
    });
    frontier.push(s.symbolId);
  }

  const followsTypes = (node: string, depth: number) => {
    const kind = symbols.get(node)?.kind ?? changedById.get(node)?.kind;
    if (kind && TYPE_KINDS.has(kind)) return true;
    const c = depth === 0 ? changedById.get(node) : undefined;
    return !!c && c.changes.some((x) => x !== "body_changed");
  };

  const findings: ImpactFinding[] = [];
  while (frontier.length) {
    const next: string[] = [];
    for (const node of frontier) {
      const v = visited.get(node)!;
      if (v.depth >= maxDepth) continue;
      const types = followsTypes(node, v.depth);
      for (const e of reverse.get(node) ?? []) {
        if (visited.has(e.from)) continue;
        const typeOnly = e.kind === "type_ref" || e.kind === "implements";
        if (typeOnly && !types) continue;
        const intoTypeDecl = TYPE_KINDS.has(symbols.get(e.from)?.kind ?? "module");
        // Additive: readers are safe; follow conformers (and stop there) and shapes derived from this one.
        if (v.additive && !(e.kind === "implements" || (e.kind === "type_ref" && intoTypeDecl))) continue;
        const stop = v.additive && e.kind === "implements";
        const nv: Visit = {
          source: v.source,
          additive: v.additive && !stop,
          depth: v.depth + 1,
          confidence: v.confidence * e.confidence,
          path: [...v.path, e.from],
          evidence: [...v.evidence, e.evidence],
        };
        visited.set(e.from, nv);
        if (!stop) next.push(e.from);
        const sym = symbols.get(e.from);
        findings.push({
          sourceSymbolId: nv.source,
          affectedSymbolId: e.from,
          affectedKind: sym?.kind ?? "module",
          affectedFile: sym?.filePath ?? fileOf(e.from),
          impactType: nv.depth === 1 ? "direct" : "indirect",
          depth: nv.depth,
          confidence: Number(nv.confidence.toFixed(3)),
          dependencyPath: nv.path,
          evidence: nv.evidence,
          reason: explain(nv.path, nv.evidence, changedById.get(nv.source)),
        });
      }
    }
    frontier = next;
  }
  return findings;
}

const short = (id: string) => {
  const name = id.slice(id.lastIndexOf("#") + 1);
  return name === "*" ? `${fileOf(id)} (module)` : `${name} (${fileOf(id)})`;
};

function explain(path: string[], evidence: DependencyEdge["evidence"][], source?: ChangedSymbol): string {
  const steps = path
    .slice(1)
    .map((id, i) => `${short(id)} uses ${short(path[i]!)} at ${evidence[i]!.filePath}:${evidence[i]!.line}`);
  return `${steps.reverse().join("; ")}. ${short(path[0]!)} was ${source?.changes.join(", ") ?? "changed"}.`;
}

/** Strongly connected components of the file graph (runtime edges only), size > 1. Tarjan, O(V + E). */
export function findCycles(edges: DependencyEdge[]): string[][] {
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (e.kind === "type_ref") continue;
    const a = fileOf(e.from);
    const b = fileOf(e.to);
    if (a === b) continue;
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  }
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const visit = (v: string) => {
    index.set(v, counter);
    low.set(v, counter++);
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) out.push(scc.sort());
    }
  };
  for (const v of adj.keys()) if (!index.has(v)) visit(v);
  return out;
}

/** Path prefix a Next.js matcher applies to: `/dashboard/:path*` -> `/dashboard`, `/((?!api).*)` -> `` (all). */
const matcherPrefix = (m: string) => m.split(/[:(*[]/)[0]!.replace(/\/+$/, "");

/** Routes whose files are changed or reached; a reached layout or middleware pulls in every route beneath it. */
export function affectedRoutes(
  routes: Route[],
  touched: Map<string, string>,
  middleware: MiddlewareInfo[] = [],
): AffectedRoute[] {
  const out = new Map<string, AffectedRoute>();
  const pull = (prefixes: string[], via: string, viaLayout: string) => {
    for (const r of routes) {
      if (out.has(r.filePath)) continue;
      if (prefixes.some((p) => p === "" || r.path === p || r.path.startsWith(p + "/")))
        out.set(r.filePath, { ...r, viaSymbolId: via, viaLayout });
    }
  };
  for (const r of routes) {
    const via = touched.get(r.filePath);
    if (!via) continue;
    out.set(r.filePath, { ...r, viaSymbolId: via });
  }
  for (const r of [...out.values()]) {
    if (r.kind === "layout" || r.kind === "template")
      pull([r.path === "/" || r.path === "/*" ? "" : r.path], r.viaSymbolId, r.filePath);
  }
  for (const m of middleware) {
    const via = touched.get(m.filePath);
    if (via) pull(m.matchers ? m.matchers.map(matcherPrefix) : [""], via, m.filePath);
  }
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path) || a.filePath.localeCompare(b.filePath));
}
