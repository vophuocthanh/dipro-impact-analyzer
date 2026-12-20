"use client";
import type { RiskLevel } from "@dipro/domain";
import { useState, type ReactNode } from "react";
import { RISK_LEVEL_LABEL } from "./format";

/** Shows the first `limit` items and a button for the rest: one real change can touch hundreds of symbols. */
export function Capped<T>(p: { items: T[]; limit: number; children: (shown: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  const rest = p.items.length - p.limit;
  return (
    <>
      {p.children(all ? p.items : p.items.slice(0, p.limit))}
      {rest > 0 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="link mt-2 text-[13px] text-muted hover:text-ink"
        >
          {all ? "Thu gọn" : `Hiện thêm ${rest}`}
        </button>
      )}
    </>
  );
}

/** One choice out of a few, as a row of buttons. */
export function Segmented<T extends string>(p: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: readonly (readonly [T, string, number?])[];
}) {
  return (
    <div
      role="radiogroup"
      aria-label={p.label}
      className="flex w-fit max-w-full overflow-x-auto rounded-md border border-rule bg-sheet p-0.5 text-sm"
    >
      {p.options.map(([v, label, count]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={p.value === v}
          onClick={() => p.onChange(v)}
          className={`rounded px-3 py-1 whitespace-nowrap ${p.value === v ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}
        >
          {label}
          {count !== undefined && <span className="ml-1.5 opacity-70">{count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Red pencil for how hard to look: filled for high, outlined for medium, none below. Always with the word. */
const LEVEL: Record<RiskLevel, string> = {
  high: "border-pencil bg-pencil text-sheet",
  medium: "border-pencil text-pencil",
  low: "border-rule text-ink",
  info: "border-transparent text-muted",
};
export const Level = ({ level }: { level: RiskLevel }) => (
  <span
    className={`inline-block w-24 shrink-0 self-start rounded border py-px text-center text-[12px] leading-5 font-medium ${LEVEL[level]}`}
  >
    {RISK_LEVEL_LABEL[level]}
  </span>
);
