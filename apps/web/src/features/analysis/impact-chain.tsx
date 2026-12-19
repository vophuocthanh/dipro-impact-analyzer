"use client";
import type { ImpactFindingView } from "@dipro/domain";
import { useState } from "react";
import { KIND_LABEL, splitSymbol } from "@/lib/format";
import { Snippet } from "./snippet";

/**
 * The signature element: a finding drawn as a line through its stations. The changed symbol is highlighted,
 * the affected one red-pencilled, and each hop carries the file:line that proves it. A hop that is not
 * TypeChecker-proven (confidence < 1) is dashed.
 */
export function ImpactChain({ f, analysisId }: { f: ImpactFindingView; analysisId: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const last = f.dependencyPath.length - 1;
  return (
    <ol className="relative mt-1">
      {f.dependencyPath.map((id, i) => {
        const { file, name } = splitSymbol(id);
        const ev = i < last ? f.evidence[i] : undefined;
        const proven = ev?.extractionMethod === "typechecker";
        return (
          <li key={`${id}-${i}`} className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
            {/* rail */}
            <span aria-hidden className="relative flex justify-center">
              <span
                className={`relative z-10 mt-1.5 size-3 rounded-full border-2 ${
                  i === 0 ? "border-ink bg-marker" : i === last ? "border-pencil bg-sheet" : "border-ink bg-sheet"
                }`}
              />
              {i < last && (
                <span
                  className={`absolute top-4 bottom-0 left-1/2 -translate-x-1/2 border-l-2 ${
                    proven ? "border-ink" : "border-dashed border-muted"
                  }`}
                />
              )}
            </span>
            <div className={i < last ? "pb-3" : ""}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span
                  className={`font-mono text-[13px] font-medium ${
                    i === 0 ? "mark-changed" : i === last ? "mark-affected" : ""
                  }`}
                >
                  {name}
                </span>
                <span className="font-mono text-[12px] break-all text-muted">{file}</span>
                {i === 0 && <span className="text-[12px] text-muted">đã thay đổi</span>}
              </div>
              {ev && (
                <div className="mt-1">
                  <button
                    type="button"
                    onClick={() => setOpen(open === i ? null : i)}
                    aria-expanded={open === i}
                    className="text-left text-[12.5px] text-muted hover:text-ink"
                  >
                    được dùng tại{" "}
                    <span className="font-mono break-all text-ink underline decoration-rule underline-offset-4">
                      {ev.filePath}:{ev.line}
                    </span>
                    {!proven && <span> (suy luận: {ev.extractionMethod})</span>}
                  </button>
                  {open === i && (
                    <div className="mt-2 rounded-md border border-rule bg-paper">
                      <Snippet analysisId={analysisId} path={ev.filePath} line={ev.line} />
                    </div>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;
