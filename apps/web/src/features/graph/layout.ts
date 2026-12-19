import type { DependencyEdge } from "@dipro/domain";

export const COL_W = 270;
export const ROW_H = 60;
/** A distance with more nodes than this wraps into extra sub-columns, so wide fans stay readable. */
export const ROWS_PER_COL = 12;

/**
 * Columns by distance from the center: what it depends on to the left, what depends on it to the right.
 * Deterministic and dependency-free; enough for ≤ 300 nodes (shortcut: no edge-crossing minimisation, use
 * a layered layout library if graphs get dense).
 */
export function layout(center: string, ids: string[], edges: DependencyEdge[]): Map<string, { x: number; y: number }> {
  const dist = new Map<string, number>([[center, 0]]);
  const deps = new Map<string, string[]>();
  const users = new Map<string, string[]>();
  for (const e of edges) {
    (deps.get(e.from) ?? deps.set(e.from, []).get(e.from)!).push(e.to);
    (users.get(e.to) ?? users.set(e.to, []).get(e.to)!).push(e.from);
  }
  const walk = (next: Map<string, string[]>, step: number) => {
    let frontier = [center];
    for (let d = 1; frontier.length; d++) {
      const out: string[] = [];
      for (const id of frontier)
        for (const n of next.get(id) ?? [])
          if (!dist.has(n)) {
            dist.set(n, d * step);
            out.push(n);
          }
      frontier = out;
    }
  };
  walk(users, 1);
  walk(deps, -1);

  const byDist = new Map<number, string[]>();
  for (const id of ids) {
    const d = dist.get(id) ?? 0;
    byDist.set(d, [...(byDist.get(d) ?? []), id]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  const place = (d: number, slot: number) => {
    const group = byDist.get(d) ?? [];
    const chunks = Math.ceil(group.length / ROWS_PER_COL);
    group.forEach((id, i) => {
      const chunk = Math.floor(i / ROWS_PER_COL);
      const inChunk = Math.min(ROWS_PER_COL, group.length - chunk * ROWS_PER_COL);
      const side = Math.sign(d) || 1;
      pos.set(id, {
        x: side * (slot + chunk) * COL_W,
        y: ((i % ROWS_PER_COL) - (inChunk - 1) / 2) * ROW_H,
      });
    });
    return chunks;
  };
  place(0, 0);
  for (const side of [1, -1]) {
    let slot = 1;
    for (let d = side; byDist.has(d); d += side) slot += place(d, slot);
  }
  return pos;
}
