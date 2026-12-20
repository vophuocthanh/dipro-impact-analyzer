"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AddProject } from "@/features/projects/add-project";
import { api } from "@/lib/api";

export default function Home() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const list = projects.data ?? [];
  return (
    <div className="max-w-4xl">
      <h1 className="text-[28px] leading-9 font-semibold tracking-tight">Trước khi merge, xem thay đổi chạm tới đâu</h1>
      <p className="mt-2 max-w-[62ch] text-muted">
        Chọn một dự án, so sánh hai nhánh. Mỗi chỗ bị ảnh hưởng đi kèm đường phụ thuộc và dòng code làm bằng chứng.
      </p>

      {list.length > 0 && (
        <section className="mt-8" aria-labelledby="projects">
          <h2 id="projects" className="text-lg font-semibold">
            Chọn dự án để phân tích
          </h2>
          <ul className="panel mt-3 divide-y divide-rule overflow-hidden">
            {list.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/projects/${p.id}`}
                  className="grid gap-x-6 gap-y-0.5 px-4 py-3 -outline-offset-2 hover:bg-paper sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                >
                  <span className="min-w-0">
                    <span className="font-medium">{p.name}</span>
                    <span className="block truncate font-mono text-[12.5px] text-muted">{p.path}</span>
                  </span>
                  <span className="text-[13px] text-muted">
                    {p.profile?.frameworks.map((f) => `${f.name} ${f.version}`).join(", ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section id="add" className="mt-10 scroll-mt-6" aria-labelledby="add-title">
        <h2 id="add-title" className="mb-3 text-lg font-semibold">
          Thêm dự án
        </h2>
        <AddProject />
      </section>
    </div>
  );
}
