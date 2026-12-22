"use client";
import type { AnalysisRecord } from "@dipro/domain";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { refName, short, when } from "@/lib/format";
import { StatusText } from "./status";
import { Tour } from "./tour";
import { useResult } from "./use-analysis";

export function AnalysisHeader({ run, projectName }: { run: AnalysisRecord; projectName?: string }) {
  const pathname = usePathname();
  const r = useResult(run.id).data;
  const base = `/analyses/${run.id}`;
  // Reading order of a review: the picture, what it reaches, where to look hard, the code, then the tools.
  const tabs: [suffix: string, label: string, count?: number][] = [
    ["", "Tổng quan"],
    ["/impacts", "Ảnh hưởng", r?.impactFindings.length],
    ["/risks", "Rủi ro", r?.risks?.length],
    ["/diff", "Diff", r?.changedFiles.length],
    ["/graph", "Đồ thị phụ thuộc"],
    ["/insights", "AI & kế hoạch test"],
  ];
  return (
    <>
      <header>
        <p className="font-mono text-[13px] text-muted">
          <Link href={`/projects/${run.projectId}`} className="link hover:text-ink">
            {projectName ?? "Dự án"}
          </Link>
          <span aria-hidden className="mx-2">
            /
          </span>
          Phân tích
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h1
            data-tour="title"
            className="flex flex-wrap items-baseline gap-x-3 text-2xl font-bold break-all md:text-[28px]"
          >
            <span>{refName(run.baseRef)}</span>
            <span aria-label="so với" className="font-sans text-muted">
              ←
            </span>
            <span>{refName(run.headRef)}</span>
          </h1>
          <p data-tour="chips" className="flex flex-wrap gap-2">
            <span
              className={`chip ${run.status === "completed" ? "bg-sage" : run.status === "failed" ? "bg-peach" : ""}`}
            >
              <StatusText status={run.status} />
            </span>
            <span className="chip bg-lilac">
              {short(run.baseCommit)} ← {short(run.headCommit)}
            </span>
            <span className="chip bg-butter">{when(run.createdAt)}</span>
          </p>
        </div>
        {run.error && (
          <p
            role="alert"
            className="mt-3 max-w-3xl rounded-xl border-[1.5px] border-pencil bg-peach/40 p-3 text-sm text-pencil"
          >
            {run.error}
          </p>
        )}
      </header>
      {run.status === "completed" && (
        <nav
          data-tour="tabs"
          aria-label="Phần của kết quả"
          className="sticky top-0 z-20 -mx-5 mt-5 flex gap-1.5 overflow-x-auto border-b-[1.5px] border-ink/15 bg-paper/95 px-5 pt-1 pb-3 backdrop-blur md:-mx-10 md:px-10"
        >
          {tabs.map(([suffix, label, count]) => {
            const href = base + suffix;
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex h-9 items-center rounded-full px-3.5 font-mono text-[13px] whitespace-nowrap ${
                  active
                    ? "raised bg-sheet font-semibold"
                    : "border-[1.5px] border-transparent text-muted hover:bg-sheet/70 hover:text-ink"
                }`}
              >
                {label}
                {count !== undefined && (
                  <span
                    className={`ml-2 rounded-full px-1.5 text-[11.5px] leading-[18px] font-medium ${active ? "bg-butter" : "bg-ink/7"}`}
                  >
                    {count}
                  </span>
                )}
              </Link>
            );
          })}
          <Tour base={base} />
        </nav>
      )}
    </>
  );
}
