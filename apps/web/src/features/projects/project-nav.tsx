"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";

export function ProjectNav() {
  const [, area, id = ""] = usePathname().split("/");
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  // An analysis belongs to a project: keep that project marked while reading it.
  const run = useQuery({ queryKey: ["analysis", id], queryFn: () => api.analysis(id), enabled: area === "analyses" });
  const current = area === "projects" ? id : area === "analyses" ? run.data?.projectId : undefined;
  return (
    <nav
      aria-label="Dự án"
      className="bg-ink px-4 py-3 text-paper [&_a:focus-visible]:outline-marker md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:py-6"
    >
      <Link href="/" className="inline-block rounded text-base font-semibold tracking-tight">
        <span className="bg-marker px-1 text-ink">DIPRO</span> Impact
      </Link>
      <div className="mt-3 flex items-center gap-1 overflow-x-auto md:mt-8 md:block">
        <h2 className="hidden px-2 text-[13px] text-paper/65 md:block">Dự án</h2>
        <ul className="flex gap-1 md:mt-2 md:block md:space-y-0.5">
          {projects.data?.map((p) => {
            const active = current === p.id;
            return (
              <li key={p.id}>
                <Link
                  href={`/projects/${p.id}`}
                  aria-current={active ? "page" : undefined}
                  title={p.path}
                  className={`block truncate rounded px-2 py-1.5 text-sm ${
                    active ? "bg-paper/15 font-medium" : "text-paper/80 hover:bg-paper/10 hover:text-paper"
                  }`}
                >
                  {p.name}
                </Link>
              </li>
            );
          })}
          {projects.isError && <li className="px-2 text-sm text-marker">{projects.error.message}</li>}
        </ul>
        <Link
          href="/#add"
          className="block shrink-0 rounded px-2 py-1.5 text-sm text-paper/65 hover:bg-paper/10 hover:text-paper md:mt-2"
        >
          + Thêm dự án
        </Link>
      </div>
    </nav>
  );
}
