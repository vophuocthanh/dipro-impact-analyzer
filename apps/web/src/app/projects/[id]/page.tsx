"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { use, useState } from "react";
import { Trends } from "@/features/history/trends";
import { NewAnalysis } from "@/features/projects/new-analysis";
import { StatusText } from "@/features/analysis/status";
import { api } from "@/lib/api";
import { short, when } from "@/lib/format";

const ROUTER: Record<string, string> = {
  "next-app": "Next.js App Router",
  "next-pages": "Next.js Pages Router",
  "next-app+pages": "Next.js App + Pages Router",
  "react-router": "React Router",
  none: "Không có router",
};

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const project = useQuery({ queryKey: ["project", id], queryFn: () => api.project(id) });
  const runs = useQuery({
    queryKey: ["analyses", id],
    queryFn: () => api.analyses(id),
    refetchInterval: (q) =>
      q.state.data?.some((r) => r.status === "pending" || r.status === "running") ? 2000 : false,
  });
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (runId: string) =>
    setPicked((p) => (p.includes(runId) ? p.filter((x) => x !== runId) : [...p, runId].slice(-2)));
  if (project.isError) return <p className="text-pencil">{project.error.message}</p>;
  const p = project.data;
  const prof = p?.profile;
  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-semibold tracking-tight">{p?.name ?? "…"}</h1>
      <p className="mt-1 font-mono text-[13px] break-all text-muted">{p?.path}</p>
      {prof && (
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-1 text-sm">
          <Fact term="Framework" value={prof.frameworks.map((f) => `${f.name} ${f.version}`).join(", ") || "—"} />
          <Fact term="Routing" value={ROUTER[prof.router] ?? prof.router} />
          <Fact term="Ngôn ngữ" value={prof.language === "typescript" ? "TypeScript" : "JavaScript"} />
          <Fact term="Test" value={prof.testFrameworks.join(", ") || "Chưa thấy"} />
        </dl>
      )}

      <div className="mt-6">
        <NewAnalysis projectId={id} />
      </div>

      <section className="mt-10" aria-labelledby="history">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="history" className="text-lg font-semibold">
            Lịch sử phân tích
          </h2>
          {picked.length === 2 ? (
            <Link href={`/projects/${id}/compare?a=${picked[0]}&b=${picked[1]}`} className="btn">
              So sánh 2 lần đã chọn
            </Link>
          ) : (
            runs.data &&
            runs.data.filter((r) => r.status === "completed").length > 1 && (
              <p className="text-sm text-muted">Chọn 2 lần đã xong để so sánh.</p>
            )
          )}
        </div>
        {runs.data?.length === 0 && (
          <p className="mt-2 text-sm text-muted">Chưa có lần phân tích nào. Bắt đầu ở form phía trên.</p>
        )}
        {!!runs.data?.length && (
          <div className="panel mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-rule text-[13px] text-muted">
                <tr>
                  <th className="w-10 py-2 pl-4">
                    <span className="sr-only">Chọn để so sánh</span>
                  </th>
                  <th className="py-2 font-medium">So sánh</th>
                  <th className="py-2 font-medium">Trạng thái</th>
                  <th className="hidden py-2 font-medium sm:table-cell">Commit</th>
                  <th className="py-2 pr-4 text-right font-medium">Lúc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {runs.data.map((r) => (
                  <tr key={r.id} className="hover:bg-paper">
                    <td className="py-2.5 pl-4">
                      {r.status === "completed" && (
                        <input
                          type="checkbox"
                          checked={picked.includes(r.id)}
                          onChange={() => toggle(r.id)}
                          aria-label={`Chọn ${r.baseRef} ← ${r.headRef} để so sánh`}
                        />
                      )}
                    </td>
                    <td className="py-2.5">
                      <Link href={`/analyses/${r.id}`} className="link font-mono text-[13px] break-all">
                        {r.baseRef} ← {r.headRef === "WORKING_TREE" ? "chưa commit" : r.headRef}
                      </Link>
                    </td>
                    <td className="py-2.5">
                      <StatusText status={r.status} />
                    </td>
                    <td className="hidden py-2.5 font-mono text-[13px] text-muted sm:table-cell">
                      {short(r.baseCommit)} ← {short(r.headCommit)}
                    </td>
                    <td className="py-2.5 pr-4 text-right whitespace-nowrap text-muted">{when(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Trends projectId={id} />
    </div>
  );
}

function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted">{term}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
