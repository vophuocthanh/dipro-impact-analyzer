"use client";
import { use } from "react";
import { Overview } from "@/features/analysis/overview";
import { useResult } from "@/features/analysis/use-analysis";

export default function AnalysisOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const result = useResult(id);
  if (result.isError) return <p className="text-pencil">{result.error.message}</p>;
  if (!result.data) return <p className="text-muted">Đang tải kết quả…</p>;
  return <Overview r={result.data} id={id} />;
}
