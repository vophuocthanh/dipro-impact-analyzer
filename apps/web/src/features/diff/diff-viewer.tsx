"use client";
import { useQuery } from "@tanstack/react-query";
import { Diff, Hunk, parseDiff } from "react-diff-view";
import "react-diff-view/style/index.css";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { basename, dirname } from "@/lib/format";
import { Segmented } from "@/lib/ui";
import { useResult } from "../analysis/use-analysis";

const STATUS: Record<string, string> = {
  added: "thêm",
  modified: "sửa",
  deleted: "xóa",
  renamed: "đổi tên",
  copied: "sao chép",
};

/** P4.7 / M02.4: one changed file at a time, loaded when picked. */
export function DiffViewer({ id, file }: { id: string; file?: string }) {
  const result = useResult(id);
  const files = result.data?.changedFiles ?? [];
  const [picked, setPicked] = useState(file ?? "");
  const [text, setText] = useState("");
  const [view, setView] = useState<"unified" | "split">("unified");
  const path = picked || result.data?.hotspots?.[0]?.filePath || files[0]?.path || "";
  const diff = useQuery({
    queryKey: ["diff", id, path],
    queryFn: () => api.fileDiff(id, path),
    enabled: !!path,
    staleTime: Infinity,
  });
  const parsed = diff.data?.diff ? parseDiff(diff.data.diff, { nearbySequences: "zip" }) : [];

  // The file may have been picked from another page: bring it into view in the list, without moving the page.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const ul = list.current;
    const at = ul?.querySelector<HTMLElement>("[aria-current]")?.offsetTop;
    if (ul && at !== undefined && (at < ul.scrollTop || at > ul.scrollTop + ul.clientHeight - 40))
      ul.scrollTop = at - ul.clientHeight / 3;
  }, [path]);

  const needle = text.trim().toLowerCase();
  const listed = files.filter((f) => f.path.toLowerCase().includes(needle));

  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <nav aria-label="File đã thay đổi" className="lg:sticky lg:top-16 lg:self-start">
        <input
          className="field mb-2"
          aria-label="Tìm file"
          placeholder={`Tìm trong ${files.length} file`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {/* p-0.5: room for the focus outline inside the scroll box. */}
        <ul
          ref={list}
          className="relative max-h-60 space-y-px overflow-y-auto p-0.5 text-[13px] lg:max-h-[calc(100dvh-9rem)]"
        >
          {listed.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() => setPicked(f.path)}
                aria-current={f.path === path ? "true" : undefined}
                title={f.path}
                className={`flex w-full items-baseline gap-2 rounded px-2 py-1 text-left leading-5 ${
                  f.path === path ? "bg-sheet shadow-[inset_3px_0_var(--color-ink)]" : "hover:bg-sheet"
                }`}
              >
                {/* File name first: in a feature folder the directories are all the same. */}
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-mono ${f.path === path ? "font-semibold" : ""}`}>
                    {basename(f.path)}
                  </span>
                  <span className="block truncate font-mono text-[11.5px] text-muted">{dirname(f.path)}</span>
                </span>
                <span
                  className={`text-[12px] ${f.status === "added" ? "text-ok" : f.status === "deleted" ? "text-pencil" : "text-muted"}`}
                >
                  {STATUS[f.status] ?? f.status}
                </span>
              </button>
            </li>
          ))}
          {listed.length === 0 && <li className="px-2 text-muted">Không có file khớp.</li>}
        </ul>
      </nav>
      <section aria-label={`Diff của ${path}`} className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="min-w-0 font-mono text-sm font-semibold break-all">{path}</h2>
          <Segmented
            label="Kiểu hiển thị"
            value={view}
            onChange={setView}
            options={[
              ["unified", "Một cột"],
              ["split", "Hai cột"],
            ]}
          />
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
