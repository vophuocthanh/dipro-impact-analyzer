"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";

export function ProjectNav() {
  const pathname = usePathname();
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  return (
    <nav aria-label="Dự án" className="border-b border-rule bg-sheet px-4 py-5 md:border-r md:border-b-0">
      <Link href="/" className="block text-[15px] font-semibold tracking-tight">
        DIPRO Impact
      </Link>
      <p className="mt-0.5 text-[13px] text-muted">Thay đổi này ảnh hưởng tới đâu</p>
      <h2 className="mt-6 text-[13px] font-medium text-muted">Dự án</h2>
      <ul className="mt-2 space-y-0.5">
        {projects.data?.map((p) => {
          const active = pathname === `/projects/${p.id}`;
          return (
            <li key={p.id}>
              <Link
                href={`/projects/${p.id}`}
                aria-current={active ? "page" : undefined}
                className={`block truncate rounded px-2 py-1.5 text-sm ${active ? "bg-paper font-medium" : "hover:bg-paper"}`}
              >
                {p.name}
              </Link>
            </li>
          );
        })}
        {projects.isError && <li className="px-2 text-sm text-pencil">{projects.error.message}</li>}
      </ul>
      <Link
        href="/"
        className="mt-3 inline-block px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
      >
        Thêm dự án
      </Link>
    </nav>
  );
}
