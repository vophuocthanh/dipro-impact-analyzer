import type { DependencyEdge } from "@dipro/domain";
import { describe, expect, it } from "vitest";
import { COL_W, layout, ROWS_PER_COL } from "../src/features/graph/layout";

const e = (from: string, to: string) => ({ from, to }) as DependencyEdge; // `from` depends on `to`

describe("graph layout (P4.6)", () => {
  it("puts dependencies left, users right, and never two nodes on one spot", () => {
    // 30 users of the center, the center uses `dep`, which uses `deeper`.
    const users = Array.from({ length: 30 }, (_, i) => `u${i}`);
    const ids = ["c", "dep", "deeper", ...users];
    const pos = layout("c", ids, [e("c", "dep"), e("dep", "deeper"), ...users.map((u) => e(u, "c"))]);
    expect(pos.get("c")).toEqual({ x: 0, y: 0 });
    expect(pos.get("dep")!.x).toBe(-COL_W);
    expect(pos.get("deeper")!.x).toBe(-2 * COL_W);
    expect(users.every((u) => pos.get(u)!.x > 0)).toBe(true);
    // 30 users wrap into ceil(30 / 12) = 3 sub-columns.
    expect(new Set(users.map((u) => pos.get(u)!.x)).size).toBe(Math.ceil(30 / ROWS_PER_COL));
    const spots = [...pos.values()].map((p) => `${p.x},${p.y}`);
    expect(new Set(spots).size).toBe(ids.length);
  });
});
