"use client";
import type { AnalysisEvent } from "@dipro/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

// The pipeline really is a sequence, so its steps are numbered.
const STAGES = [
  ["git_diff", "Đọc thay đổi từ git"],
  ["index", "Lập chỉ mục code và quan hệ phụ thuộc"],
  ["symbol_diff", "So sánh từng symbol"],
  ["impact", "Lần theo các chỗ bị ảnh hưởng"],
] as const;

/** P4.3: live progress over SSE, queue position while waiting, cancel. */
export function Progress({ id, initialStage }: { id: string; initialStage: string | null }) {
  const qc = useQueryClient();
  const [stage, setStage] = useState<string | null>(initialStage);
  const [status, setStatus] = useState<string>("pending");
  const queue = useQuery({
    queryKey: ["status", id],
    queryFn: () => api.status(id),
    refetchInterval: status === "pending" ? 2000 : false,
  });

  useEffect(() => {
    const es = new EventSource(api.eventsUrl(id));
    const onEvent = (ev: MessageEvent<string>) => {
      const e = JSON.parse(ev.data) as AnalysisEvent;
      if (e.type === "stage") setStage(e.stage);
      else {
        setStatus(e.status);
        if (e.status !== "pending" && e.status !== "running") {
          es.close();
          void qc.invalidateQueries({ queryKey: ["analysis", id] });
          void qc.invalidateQueries({ queryKey: ["analyses"] });
        }
      }
    };
    es.addEventListener("stage", onEvent);
    es.addEventListener("status", onEvent);
    return () => es.close();
  }, [id, qc]);

  const cancel = useMutation({ mutationFn: () => api.cancel(id) });
  const current = STAGES.findIndex(([s]) => s === stage);
  const position = queue.data?.queuePosition;

  return (
    <section aria-labelledby="progress" className="max-w-xl rounded-lg border border-rule bg-sheet p-6">
      <h2 id="progress" className="text-lg font-semibold">
        {status === "pending" ? "Đang chờ tới lượt" : "Đang phân tích"}
      </h2>
      {status === "pending" && position ? (
        <p className="mt-1 text-sm text-muted">
          {position === 1 ? "Phân tích này sẽ chạy tiếp theo." : `Còn ${position - 1} phân tích chạy trước.`}
        </p>
      ) : null}
      <ol className="mt-5 space-y-3" aria-live="polite">
        {STAGES.map(([key, label], i) => {
          const done = current > i;
          const active = current === i && status === "running";
          return (
            <li key={key} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden
                className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold ${
                  done ? "border-ink bg-ink text-paper" : active ? "border-ink text-ink" : "border-rule text-muted"
                }`}
              >
                {done ? "✓" : i + 1}
              </span>
              <span className={done || active ? "text-ink" : "text-muted"}>
                {label}
                {active && <span className="sr-only"> (đang chạy)</span>}
                {done && <span className="sr-only"> (xong)</span>}
              </span>
              {active && <span aria-hidden className="h-px flex-1 animate-pulse bg-ink/40" />}
            </li>
          );
        })}
      </ol>
      <div className="mt-6 flex items-center gap-3">
        <button className="btn-quiet" onClick={() => cancel.mutate()} disabled={cancel.isPending || cancel.isSuccess}>
          {cancel.isSuccess ? "Đang hủy…" : "Hủy phân tích"}
        </button>
        {cancel.isError && <p className="text-sm text-pencil">{cancel.error.message}</p>}
      </div>
    </section>
  );
}
