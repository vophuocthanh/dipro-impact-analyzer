"use client";
import { useQuery } from "@tanstack/react-query";
import { use, type ReactNode } from "react";
import { AnalysisHeader } from "@/features/analysis/analysis-header";
import { Progress } from "@/features/analysis/progress";
import { useAnalysis } from "@/features/analysis/use-analysis";
import { api } from "@/lib/api";

export default function AnalysisLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const run = useAnalysis(id);
  const project = useQuery({
    queryKey: ["project", run.data?.projectId],
    queryFn: () => api.project(run.data!.projectId),
    enabled: !!run.data,
  });
  if (run.isError) return <p className="text-pencil">{run.error.message}</p>;
  if (!run.data) return <p className="text-muted">Đang tải…</p>;
  const r = run.data;
  const unfinished = r.status === "pending" || r.status === "running";
  return (
    <div className="max-w-6xl">
      <AnalysisHeader run={r} projectName={project.data?.name} />
      <div className="mt-6">
        {unfinished ? (
          <Progress id={id} initialStage={r.stage} />
        ) : r.status === "completed" ? (
          children
        ) : (
          <p className="text-sm text-muted">Không có kết quả cho lần phân tích này. Bắt đầu lại từ trang dự án.</p>
        )}
      </div>
    </div>
  );
}
