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
      className="border-b-[1.5px] border-ink/15 bg-[#ece5d8] px-4 py-3 md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:border-r-[1.5px] md:border-b-0 md:py-6"
    >
      <Link
        href="/"
        className="inline-flex items-center gap-2 rounded-full font-mono text-[15px] font-bold tracking-tight"
      >
        <span className="raised rounded-md bg-marker px-1.5 py-px">DIPRO</span> Impact
      </Link>
      <div className="mt-3 flex items-center gap-1 overflow-x-auto md:mt-8 md:block">
        <h2 className="hidden px-2 text-[12px] font-medium text-muted md:block">Dự án</h2>
        <ul className="flex gap-1 md:mt-2 md:block md:space-y-0.5">
          {projects.data?.map((p) => {
            const active = current === p.id;
            return (
              <li key={p.id}>
                <Link
                  href={`/projects/${p.id}`}
                  aria-current={active ? "page" : undefined}
                  title={p.path}
                  className={`block truncate rounded-full px-3 py-1.5 font-mono text-[13px] ${
                    active ? "raised bg-sheet font-semibold" : "text-ink/75 hover:bg-sheet/70 hover:text-ink"
                  }`}
                >
                  {p.name}
                </Link>
              </li>
            );
          })}
          {projects.isError && <li className="px-2 text-sm text-pencil">{projects.error.message}</li>}
        </ul>
        <Link
          href="/#add"
          className="block shrink-0 rounded-full px-3 py-1.5 font-mono text-[13px] text-muted hover:bg-sheet/70 hover:text-ink md:mt-3"
        >
          + Thêm dự án
        </Link>
      </div>
    </nav>
  );
}
