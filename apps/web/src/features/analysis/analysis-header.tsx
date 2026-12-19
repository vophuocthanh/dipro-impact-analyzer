"use client";
import type { AnalysisRecord } from "@dipro/domain";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { short, when } from "@/lib/format";
import { StatusText } from "./status";

const TABS = [
  ["", "Tổng quan"],
  ["/impacts", "Ảnh hưởng"],
  ["/risks", "Rủi ro"],
  ["/insights", "AI & kế hoạch test"],
  ["/graph", "Đồ thị phụ thuộc"],
  ["/diff", "Diff"],
] as const;

export function AnalysisHeader({ run, projectName }: { run: AnalysisRecord; projectName?: string }) {
  const pathname = usePathname();
  const base = `/analyses/${run.id}`;
  const done = run.status === "completed";
  return (
    <header>
      <Link
        href={`/projects/${run.projectId}`}
        className="text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
      >
        {projectName ?? "Dự án"}
      </Link>
      <h1 className="mt-1 flex flex-wrap items-baseline gap-x-3 font-mono text-xl font-semibold tracking-tight">
        <span>{run.baseRef}</span>
        <span aria-label="so với" className="font-sans text-muted">
          ←
        </span>
        <span>{run.headRef === "WORKING_TREE" ? "thay đổi chưa commit" : run.headRef}</span>
      </h1>
      <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-muted">
        <StatusText status={run.status} />
        <span className="font-mono text-[13px]">
          {short(run.baseCommit)} ← {short(run.headCommit)}
        </span>
        <span>{when(run.createdAt)}</span>
      </p>
      {run.error && (
        <p role="alert" className="mt-3 max-w-3xl rounded-md border border-pencil/40 bg-sheet p-3 text-sm text-pencil">
          {run.error}
        </p>
      )}
      {done && (
        <nav aria-label="Phần của kết quả" className="mt-6 flex gap-1 overflow-x-auto border-b border-rule">
          {TABS.map(([suffix, label]) => {
            const href = base + suffix;
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
                  active ? "border-ink font-medium" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      )}
    </header>
  );
}
