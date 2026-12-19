"use client";
import { useQuery } from "@tanstack/react-query";
import { Diff, Hunk, parseDiff } from "react-diff-view";
import "react-diff-view/style/index.css";
import { useState } from "react";
import { api } from "@/lib/api";
import { basename, dirname } from "@/lib/format";
import { useResult } from "../analysis/use-analysis";

const STATUS: Record<string, string> = {
  added: "thêm",
  modified: "sửa",
  deleted: "xóa",
  renamed: "đổi tên",
  copied: "sao chép",
};

/** P4.7 / M02.4: one changed file at a time, loaded when picked. */
export function DiffViewer({ id }: { id: string }) {
  const result = useResult(id);
  const files = result.data?.changedFiles ?? [];
  const [picked, setPicked] = useState<string>("");
  const [view, setView] = useState<"unified" | "split">("unified");
  const path = picked || files[0]?.path || "";
  const diff = useQuery({
    queryKey: ["diff", id, path],
    queryFn: () => api.fileDiff(id, path),
    enabled: !!path,
    staleTime: Infinity,
  });
  const parsed = diff.data?.diff ? parseDiff(diff.data.diff, { nearbySequences: "zip" }) : [];

  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
      <nav aria-label="File đã thay đổi">
        <ul className="max-h-[70vh] space-y-px overflow-y-auto text-[13px]">
          {files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() => setPicked(f.path)}
                aria-current={f.path === path ? "true" : undefined}
                title={f.path}
                className={`grid w-full grid-cols-[1fr_auto] gap-x-2 rounded px-2 py-1.5 text-left ${
                  f.path === path ? "bg-sheet" : "hover:bg-sheet"
                }`}
              >
                {/* File name first: in a feature folder the directories are all the same. */}
                <span className={`truncate font-mono ${f.path === path ? "font-semibold" : ""}`}>
                  {basename(f.path)}
                </span>
                <span className="text-muted">{STATUS[f.status] ?? f.status}</span>
                <span className="col-span-2 truncate font-mono text-[11.5px] text-muted">{dirname(f.path)}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={`Diff của ${path}`} className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="truncate font-mono text-sm font-semibold">{path}</h2>
          <div
            role="radiogroup"
            aria-label="Kiểu hiển thị"
            className="flex shrink-0 rounded-md border border-rule bg-sheet p-0.5 text-[13px]"
          >
            {(
              [
                ["unified", "Một cột"],
                ["split", "Hai cột"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                role="radio"
                aria-checked={view === v}
                onClick={() => setView(v)}
                className={`rounded px-2.5 py-1 ${view === v ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-rule bg-sheet font-mono text-[12.5px]">
          {diff.isError ? (
            <p className="p-4 font-sans text-sm text-pencil">{diff.error.message}</p>
          ) : !diff.data ? (
            <p className="p-4 font-sans text-sm text-muted">Đang tải diff…</p>
          ) : parsed.length === 0 ? (
            <p className="p-4 font-sans text-sm text-muted">
              Không có thay đổi dạng văn bản (file nhị phân hoặc chỉ đổi quyền).
            </p>
          ) : (
            parsed.map((file) => (
              <Diff
                key={`${file.oldRevision}-${file.newRevision}`}
                viewType={view}
                diffType={file.type}
                hunks={file.hunks}
              >
                {(hunks) => hunks.map((h) => <Hunk key={h.content} hunk={h} />)}
              </Diff>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
