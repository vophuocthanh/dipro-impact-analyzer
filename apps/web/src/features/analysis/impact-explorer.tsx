"use client";
import type { ImpactFindingView } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { percent, splitSymbol } from "@/lib/format";
import { Capped, Segmented } from "@/lib/ui";
import { Feedback } from "./feedback";
import { ImpactChain, kindLabel } from "./impact-chain";
import { useAnalysis, useResult } from "./use-analysis";

type Scope = "all" | "direct" | "indirect";
const ROUTES_SHOWN = 5;

/** Groups in reading order: routes first, then what renders them, then the rest. */
const GROUPS: { title: string; test: (f: ImpactFindingView, routes: Set<string>) => boolean }[] = [
  { title: "Trang và route", test: (f, routes) => routes.has(f.affectedSymbolId) },
  { title: "Component", test: (f) => f.affectedKind === "component" },
  { title: "Hook", test: (f) => f.affectedKind === "hook" },
  { title: "Hàm, type và các symbol khác", test: () => true },
];

/** P4.5 / M11.4 */
export function ImpactExplorer({ id }: { id: string }) {
  const run = useAnalysis(id);
  const result = useResult(id);
  const impacts = useQuery({ queryKey: ["impacts", id], queryFn: () => api.impacts(id), staleTime: Infinity });
  const [scope, setScope] = useState<Scope>("all");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const routeVia = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of impacts.data?.affectedRoutes ?? []) {
      // A layout and its error page share one path.
      const paths = m.get(r.viaSymbolId) ?? [];
      if (!paths.includes(r.path)) m.set(r.viaSymbolId, [...paths, r.path]);
    }
    return m;
  }, [impacts.data]);

  if (impacts.isError) return <p className="text-pencil">{impacts.error.message}</p>;
  if (!impacts.data || !run.data) return <p className="text-muted">Đang tải…</p>;
  const all = impacts.data.items;
  const needle = text.trim().toLowerCase();
  const shown = all.filter(
    (f) =>
      (scope === "all" || f.impactType === scope) &&
      (!needle || f.dependencyPath.some((p) => p.toLowerCase().includes(needle))),
  );
  const routes = new Set(routeVia.keys());
  const placed = new Set<ImpactFindingView>();
  const groups = GROUPS.map((g) => {
    const items = shown.filter((f) => !placed.has(f) && g.test(f, routes));
    items.forEach((f) => placed.add(f));
    return { ...g, items };
  }).filter((g) => g.items.length);
  const counts = { all: all.length, direct: all.filter((f) => f.impactType === "direct").length };
  const limits = result.data?.limits.length ?? 0;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Segmented
          label="Phạm vi"
          value={scope}
          onChange={setScope}
          options={[
            ["all", "Tất cả", counts.all],
            ["direct", "Trực tiếp", counts.direct],
            ["indirect", "Gián tiếp", counts.all - counts.direct],
          ]}
        />
        <label className="w-full sm:w-72">
          <span className="sr-only">Lọc theo tên symbol hoặc file</span>
          <input
            className="field"
            placeholder="Lọc theo symbol hoặc file"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      <p className="mt-3 text-[13px] text-muted">Bấm vào một dòng để xem đường phụ thuộc và dòng code chứng minh.</p>
      {impacts.data.total > all.length && (
        <p className="mt-3 text-sm text-muted">
          Đang hiện {all.length} trên {impacts.data.total} chỗ bị ảnh hưởng.
        </p>
      )}
      {limits > 0 && (
        <p className="mt-3 text-sm text-muted">
          Có {limits} chỗ công cụ không chứng minh được, xem ở{" "}
          <Link href={`/analyses/${id}#limits`} className="text-ink underline underline-offset-4">
            Tổng quan
          </Link>
          .
        </p>
      )}

      {groups.length === 0 && (
        <p className="mt-8 text-muted">
          {all.length === 0 ? "Thay đổi này không ảnh hưởng tới symbol nào khác." : "Không có kết quả khớp bộ lọc."}
        </p>
      )}

      {groups.map((g) => (
        <section key={g.title} aria-label={g.title} className="mt-7">
          <h2 className="text-base font-semibold">
            {g.title} <span className="font-normal text-muted">{g.items.length}</span>
          </h2>
          <Capped items={g.items} limit={needle ? Infinity : 15}>
            {(items) => (
              <ul className="panel mt-2 divide-y divide-rule overflow-hidden">
                {items.map((f) => {
                  const key = f.fingerprint + f.dependencyPath.length;
                  const isOpen = open === key;
                  const { name, file } = splitSymbol(f.affectedSymbolId);
                  const via = routeVia.get(f.affectedSymbolId);
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpen(isOpen ? null : key)}
                        className="flex w-full items-baseline gap-3 px-4 py-2 text-left -outline-offset-2 hover:bg-paper"
                      >
                        <span aria-hidden className={`text-muted transition-transform ${isOpen ? "rotate-90" : ""}`}>
                          ›
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-mono text-[13px] font-medium break-all">{name}</span>
                            <span className="text-[12.5px] text-muted">{kindLabel(f.affectedKind)}</span>
                            <span className="truncate font-mono text-[12px] text-muted">{file}</span>
                          </span>
                          {via && (
                            <span className="block font-mono text-[12.5px] break-all">
                              {via.slice(0, ROUTES_SHOWN).join(", ")}
                              {via.length > ROUTES_SHOWN && (
                                <span className="font-sans text-muted"> và {via.length - ROUTES_SHOWN} route khác</span>
                              )}
                            </span>
                          )}
                        </span>
                        <span className="flex items-baseline gap-3 text-[12.5px] whitespace-nowrap text-muted">
                          {f.feedback && <span className="text-ink">{FEEDBACK_SHORT[f.feedback]}</span>}
                          {f.confidence < 1 && (
                            <span title="Độ tin cậy của đường phụ thuộc, không phải mức độ nghiêm trọng">
                              tin cậy {percent(f.confidence)}
                            </span>
                          )}
                          <span>{f.impactType === "direct" ? "trực tiếp" : `cách ${f.depth} bước`}</span>
                        </span>
                      </button>
                      {isOpen && (
                        <div className="space-y-4 border-t border-rule px-4 py-4 sm:pl-10">
                          <ImpactChain f={f} analysisId={id} />
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <Feedback
                              projectId={run.data.projectId}
                              analysisId={id}
                              fingerprint={f.fingerprint}
                              value={f.feedback}
                            />
                            <Link
                              href={`/analyses/${id}/graph?center=${encodeURIComponent(f.affectedSymbolId)}`}
                              className="link text-[13px]"
                            >
                              Xem trong đồ thị
                            </Link>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Capped>
        </section>
      ))}
    </div>
  );
}

const FEEDBACK_SHORT = { correct: "đã xác nhận", not_relevant: "không quan trọng", false_positive: "báo sai" } as const;
