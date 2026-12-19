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

      <section className="mt-10" aria-labelledby="add">
        <h2 id="add" className="sr-only">
          Thêm dự án
        </h2>
        <AddProject />
      </section>

      {list.length > 0 && (
        <section className="mt-12" aria-labelledby="projects">
          <h2 id="projects" className="text-lg font-semibold">
            Dự án đã thêm
          </h2>
          <ul className="mt-3 divide-y divide-rule border-y border-rule">
            {list.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/projects/${p.id}`}
                  className="grid gap-1 py-3 hover:bg-sheet sm:grid-cols-[14rem_1fr] sm:gap-4"
                >
                  <span className="font-medium">{p.name}</span>
                  <span className="truncate font-mono text-[13px] text-muted">{p.path}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
