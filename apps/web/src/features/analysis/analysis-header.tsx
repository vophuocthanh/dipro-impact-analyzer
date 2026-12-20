"use client";
import type { AnalysisRecord } from "@dipro/domain";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { refName, short, when } from "@/lib/format";
import { StatusText } from "./status";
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
        <Link href={`/projects/${run.projectId}`} className="link text-sm text-muted hover:text-ink">
          {projectName ?? "Dự án"}
        </Link>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h1 className="flex flex-wrap items-baseline gap-x-3 font-mono text-xl font-semibold tracking-tight break-all">
            <span>{refName(run.baseRef)}</span>
            <span aria-label="so với" className="font-sans text-muted">
              ←
            </span>
            <span>{refName(run.headRef)}</span>
          </h1>
          <p className="flex flex-wrap gap-x-4 text-[13px] text-muted">
            <StatusText status={run.status} />
            <span className="font-mono">
              {short(run.baseCommit)} ← {short(run.headCommit)}
            </span>
            <span>{when(run.createdAt)}</span>
          </p>
        </div>
        {run.error && (
          <p
            role="alert"
            className="mt-3 max-w-3xl rounded-md border border-pencil/40 bg-sheet p-3 text-sm text-pencil"
          >
            {run.error}
          </p>
        )}
      </header>
      {run.status === "completed" && (
        <nav
          aria-label="Phần của kết quả"
          className="sticky top-0 z-20 -mx-5 mt-4 flex gap-1 overflow-x-auto border-b border-rule bg-paper px-5 md:-mx-10 md:px-10"
        >
          {tabs.map(([suffix, label, count]) => {
            const href = base + suffix;
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`border-b-2 px-3 py-2.5 text-sm -outline-offset-2 whitespace-nowrap ${
                  active ? "border-ink font-medium" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {label}
                {count !== undefined && <span className="ml-1.5 text-[12.5px] font-normal text-muted">{count}</span>}
              </Link>
            );
          })}
        </nav>
      )}
    </>
  );
}
