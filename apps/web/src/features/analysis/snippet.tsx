"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

const CONTEXT = 3;

/** P4.5: a few lines around the evidence, read from git only when the reader asks for them. */
export function Snippet({ analysisId, path, line }: { analysisId: string; path: string; line: number }) {
  const from = Math.max(1, line - CONTEXT);
  const src = useQuery({
    queryKey: ["source", analysisId, path, from],
    queryFn: () => api.source(analysisId, path, from, line + CONTEXT),
    staleTime: Infinity,
  });
  if (src.isError) return <p className="px-3 py-2 text-[13px] text-pencil">{src.error.message}</p>;
  if (!src.data) return <p className="px-3 py-2 text-[13px] text-muted">Đang đọc {path}…</p>;
  return (
    <pre className="overflow-x-auto py-2 font-mono text-[12.5px] leading-5" aria-label={`${path}, quanh dòng ${line}`}>
      {src.data.lines.map((text, i) => {
        const n = src.data.from + i;
        return (
          <div key={n} className={n === line ? "bg-marker/35" : undefined}>
            <span className="inline-block w-12 pr-3 text-right text-muted select-none">{n}</span>
            {text || " "}
          </div>
        );
      })}
    </pre>
  );
}
