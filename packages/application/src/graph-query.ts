import type { CodeSymbol, DependencyEdge, DependencyKind } from "@dipro/domain";

export interface Graph {
  symbols: CodeSymbol[];
  edges: DependencyEdge[];
}

export interface GraphQuery {
  /** Symbol to expand from; without it the most connected symbols are returned. */
  center?: string;
  depth?: number;
  kinds?: DependencyKind[];
  /** Hard cap on returned nodes (the API never returns more). */
  limit: number;
  direction?: "both" | "dependencies" | "consumers";
}

export interface GraphSlice {
  nodes: CodeSymbol[];
  edges: DependencyEdge[];
  /** More nodes were reachable than `limit` allowed. */
  truncated: boolean;
}

const adjacency = (edges: DependencyEdge[], key: "from" | "to") => {
  const m = new Map<string, DependencyEdge[]>();
  for (const e of edges) {
    const list = m.get(e[key]);
    if (list) list.push(e);
    else m.set(e[key], [e]);
  }
  return m;
};

/** Bounded neighbourhood of `center` (BFS by depth), or the `limit` most connected symbols. */
export function queryGraph(g: Graph, q: GraphQuery): GraphSlice {
  const edges = q.kinds?.length ? g.edges.filter((e) => q.kinds!.includes(e.kind)) : g.edges;
  const byId = new Map(g.symbols.map((s) => [s.id, s]));
  const picked = new Set<string>();
  let truncated = false;

  if (q.center) {
    if (!byId.has(q.center)) return { nodes: [], edges: [], truncated: false };
    const out = adjacency(edges, "from");
    const inc = adjacency(edges, "to");
    const dir = q.direction ?? "both";
    picked.add(q.center);
    let frontier = [q.center];
    for (let d = 0; d < (q.depth ?? 2) && frontier.length; d++) {
      const next: string[] = [];
      for (const n of frontier) {
        const nbrs = [
          ...(dir !== "consumers" ? (out.get(n) ?? []).map((e) => e.to) : []),
          ...(dir !== "dependencies" ? (inc.get(n) ?? []).map((e) => e.from) : []),
        ];
        for (const m of nbrs) {
          if (picked.has(m) || !byId.has(m)) continue;
          if (picked.size >= q.limit) {
            truncated = true;
            break;
          }
          picked.add(m);
          next.push(m);
        }
      }
      frontier = next;
    }
  } else {
    const degree = new Map<string, number>();
    for (const e of edges) for (const k of [e.from, e.to]) degree.set(k, (degree.get(k) ?? 0) + 1);
    const ranked = [...degree].filter(([id]) => byId.has(id)).sort((a, b) => b[1] - a[1]);
    for (const [id] of ranked.slice(0, q.limit)) picked.add(id);
    truncated = ranked.length > q.limit;
  }
  return {
    nodes: [...picked].map((id) => byId.get(id)!),
    edges: edges.filter((e) => picked.has(e.from) && picked.has(e.to)),
    truncated,
  };
}

/** Shortest dependency path from `from` to `to` (following `from depends on to`), else the reverse; null if none. */
export function findPath(g: Graph, from: string, to: string, maxDepth = 12): string[] | null {
  const search = (start: string, goal: string, key: "from" | "to") => {
    const adj = adjacency(g.edges, key);
    const prev = new Map<string, string | null>([[start, null]]);
    let frontier = [start];
    for (let d = 0; d < maxDepth && frontier.length; d++) {
      const next: string[] = [];
      for (const n of frontier)
        for (const e of adj.get(n) ?? []) {
          const m = key === "from" ? e.to : e.from;
          if (prev.has(m)) continue;
          prev.set(m, n);
          if (m === goal) {
            const path = [m];
            for (let p = prev.get(m); p; p = prev.get(p)) path.unshift(p);
            return path;
          }
          next.push(m);
        }
      frontier = next;
    }
    return null;
  };
  return search(from, to, "from") ?? search(from, to, "to");
}
