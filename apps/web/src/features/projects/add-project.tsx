"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";

export function AddProject() {
  const [path, setPath] = useState("");
  const qc = useQueryClient();
  const router = useRouter();
  const add = useMutation({
    mutationFn: () => api.addProject(path.trim()),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      router.push(`/projects/${p.id}`);
    },
  });
  return (
    <form
      className="max-w-2xl"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <label htmlFor="project-path" className="block text-sm font-medium">
        Đường dẫn tới repository trên máy
      </label>
      <p id="project-path-hint" className="mt-1 text-sm text-muted">
        Thư mục chứa <code className="font-mono text-[13px]">package.json</code> của dự án React/Next.js. Repo chỉ được
        đọc, không bị sửa.
      </p>
      <div className="mt-3 flex gap-2">
        <input
          id="project-path"
          aria-describedby="project-path-hint"
          className="field font-mono"
          placeholder="/Users/ban/du-an/web"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          required
        />
        <button className="btn shrink-0" disabled={add.isPending || !path.trim()}>
          {add.isPending ? "Đang quét…" : "Thêm dự án"}
        </button>
      </div>
      {add.isError && (
        <p role="alert" className="mt-2 text-sm text-pencil">
          {add.error.message}
        </p>
      )}
    </form>
  );
}
