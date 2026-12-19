"use client";
import type { ImpactsResponse } from "@dipro/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type Verdict = NonNullable<ImpactsResponse["items"][number]["feedback"]>;
const OPTIONS: [Verdict, string][] = [
  ["correct", "Đúng"],
  ["not_relevant", "Không quan trọng"],
  ["false_positive", "Báo sai"],
];

/** P4.8: kept per project by fingerprint, so the same finding in a later run shows the same answer. */
export function Feedback(p: { projectId: string; analysisId: string; fingerprint: string; value: Verdict | null }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (v: Verdict | null) => api.feedback(p.projectId, p.fingerprint, v),
    onSuccess: ({ feedback }) =>
      qc.setQueryData<ImpactsResponse>(
        ["impacts", p.analysisId],
        (old) =>
          old && {
            ...old,
            items: old.items.map((f) => (f.fingerprint === p.fingerprint ? { ...f, feedback } : f)),
          },
      ),
  });
  return (
    <div role="group" aria-label="Đánh giá kết quả này" className="flex flex-wrap items-center gap-1.5">
      {OPTIONS.map(([v, label]) => {
        const on = p.value === v;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            disabled={set.isPending}
            onClick={() => set.mutate(on ? null : v)}
            className={`h-7 rounded border px-2.5 text-[12.5px] ${
              on ? "border-ink bg-ink text-paper" : "border-rule bg-sheet text-ink hover:border-ink"
            }`}
          >
            {label}
          </button>
        );
      })}
      {set.isError && <span className="text-[12.5px] text-pencil">{set.error.message}</span>}
    </div>
  );
}
