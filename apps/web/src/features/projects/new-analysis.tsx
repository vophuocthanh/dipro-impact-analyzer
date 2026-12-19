"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";

type Mode = "branches" | "local";

/** P4.3: base/target branch, or uncommitted changes, then start. */
export function NewAnalysis({ projectId }: { projectId: string }) {
  const branches = useQuery({ queryKey: ["branches", projectId], queryFn: () => api.branches(projectId) });
  const names = branches.data?.map((b) => b.name) ?? [];
  const [mode, setMode] = useState<Mode>("branches");
  const [base, setBase] = useState("");
  const [head, setHead] = useState("");
  const qc = useQueryClient();
  const router = useRouter();

  // Defaults once branches load: a main line as base, and as head the most recent branch on a different
  // commit (`origin/dev` next to `dev` would compare a commit with itself).
  const list = branches.data ?? [];
  const mainline = names.find((n) => ["dev", "develop", "main", "master"].includes(n)) ?? names[0] ?? "";
  const baseRef = base || mainline;
  const baseCommit = list.find((b) => b.name === baseRef)?.commit;
  const headRef = head || list.find((b) => b.name !== baseRef && b.commit !== baseCommit)?.name || "";

  const start = useMutation({
    mutationFn: () =>
      api.startAnalysis(projectId, mode === "local" ? { base: "HEAD" } : { base: baseRef, head: headRef }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["analyses", projectId] });
      router.push(`/analyses/${r.analysis.id}`);
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start.mutate();
      }}
      className="rounded-lg border border-rule bg-sheet p-5"
    >
      <fieldset>
        <legend className="text-base font-semibold">Phân tích mới</legend>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" checked={mode === "branches"} onChange={() => setMode("branches")} />
            So sánh hai nhánh
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" checked={mode === "local"} onChange={() => setMode("local")} />
            Thay đổi chưa commit
          </label>
        </div>
      </fieldset>

      {mode === "branches" ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <BranchSelect id="base" label="Nhánh gốc" value={baseRef} onChange={setBase} options={names} />
          <span aria-hidden className="hidden pb-2 text-muted sm:block">
            ←
          </span>
          <BranchSelect id="head" label="Nhánh thay đổi" value={headRef} onChange={setHead} options={names} />
          <p className="text-[13px] text-muted sm:col-span-3">
            So với điểm rẽ nhánh (merge-base), giống như diff của một pull request.
          </p>
        </div>
      ) : (
        <p className="mt-4 text-[13px] text-muted">
          So sánh <span className="font-mono">HEAD</span> với các file đang sửa, kể cả file chưa add.
        </p>
      )}

      {branches.isError && <p className="mt-3 text-sm text-pencil">{branches.error.message}</p>}
      <div className="mt-5 flex items-center gap-3">
        <button className="btn" disabled={start.isPending || (mode === "branches" && (!baseRef || !headRef))}>
          {start.isPending ? "Đang bắt đầu…" : "Bắt đầu phân tích"}
        </button>
        {start.isError && (
          <p role="alert" className="text-sm text-pencil">
            {start.error.message}
          </p>
        )}
      </div>
    </form>
  );
}

function BranchSelect(p: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
}) {
  return (
    <div>
      <label htmlFor={p.id} className="block text-sm font-medium">
        {p.label}
      </label>
      <select id={p.id} className="field mt-1 font-mono" value={p.value} onChange={(e) => p.onChange(e.target.value)}>
        {p.options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </div>
  );
}
