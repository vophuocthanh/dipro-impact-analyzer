"use client";
import type { AffectedRoute, AnalysisResult, ChangedSymbol } from "@dipro/domain";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  basename,
  CATEGORY_LABEL,
  CHANGE_LABEL,
  dirname,
  KIND_LABEL,
  LIMIT_LABEL,
  reasonLabel,
  splitSymbol,
  STATE_KIND_LABEL,
  TEST_KIND_LABEL,
} from "@/lib/format";
import { Capped, Level } from "@/lib/ui";
import { Spread } from "./spread";

/** P4.4 / M11.2: what changed, what it reaches, and what the analysis could not prove. */
export function Overview({ r, id }: { r: AnalysisResult; id: string }) {
  if (r.changedFiles.length === 0)
    return (
      <div className="max-w-xl">
        <h2 className="text-lg font-semibold">Không có thay đổi nào</h2>
        <p className="mt-1 text-muted">
          Nhánh thay đổi không có commit nào mà nhánh gốc chưa có, có thể vì nó đã được merge. Chọn nhánh khác ở trang
          dự án.
        </p>
      </div>
    );
  const diffUrl = (file: string) => `/analyses/${id}/diff?file=${encodeURIComponent(file)}`;
  const routes = groupBy(r.affectedRoutes, (x) => x.viaSymbolId);
  return (
    <div className="space-y-8">
      <Spread r={r} />

      <div className="grid gap-x-10 gap-y-10 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {r.hotspots && r.hotspots.length > 0 && (
            <Section
              title="Điểm cần review trước"
              note="Thứ tự ưu tiên tính từ các luật cố định, không phải xác suất có bug."
              action={
                <Link href={`/analyses/${id}/risks`} className="link text-sm">
                  Xem tất cả rủi ro
                </Link>
              }
            >
              <ol className="panel divide-y divide-rule">
                {r.hotspots.slice(0, 5).map((h) => (
                  <li key={h.symbolId} className="flex flex-col gap-x-4 gap-y-1 px-4 py-3 sm:flex-row">
                    <Level level={h.level} />
                    <div className="min-w-0">
                      <span className="font-mono text-[13px] font-medium break-all">
                        {splitSymbol(h.symbolId).name}
                      </span>
                      <p className="text-[13.5px] leading-5">{h.reasons.map(reasonLabel).join(". ")}.</p>
                      <Link href={diffUrl(h.filePath)} className="link font-mono text-[12px] break-all text-muted">
                        {h.filePath}:{h.line}
                      </Link>
                    </div>
                  </li>
                ))}
              </ol>
            </Section>
          )}

          <Section title="Route bị ảnh hưởng" note="Trang hoặc API route mà thay đổi chạm tới, gom theo nơi nó đi qua.">
            {routes.length === 0 ? (
              <Empty>Không route nào bị ảnh hưởng.</Empty>
            ) : (
              <ul className="panel divide-y divide-rule">
                {routes.map(([via, items]) => (
                  <RouteGroup key={via} via={via} items={items} />
                ))}
              </ul>
            )}
          </Section>

          <Section title="Symbol đã thay đổi" note="Gom theo file. File lan đi xa nhất ở trên cùng.">
            <ChangedFiles r={r} diffUrl={diffUrl} />
          </Section>
        </div>

        <aside className="min-w-0 space-y-8 text-sm">
          <Section title="Test liên quan">
            {r.relatedTests.length === 0 ? (
              <Empty>Không tìm thấy test nào liên quan.</Empty>
            ) : (
              <Capped items={r.relatedTests} limit={6}>
                {(shown) => (
                  <ul className="space-y-2">
                    {shown.map((t) => (
                      <li key={t.filePath} title={t.filePath}>
                        <code className="block truncate font-mono text-[12.5px]">{basename(t.filePath)}</code>
                        <span className="text-[12.5px] text-muted">
                          {TEST_KIND_LABEL[t.kind] ?? t.kind}, {t.via === "import" ? "qua import" : "theo tên file"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Capped>
            )}
          </Section>

          {r.untestedSymbols.length > 0 && (
            <Section title={`${r.untestedSymbols.length} symbol chưa thấy test`}>
              <Capped items={r.untestedSymbols} limit={8}>
                {(shown) => (
                  <ul className="space-y-1">
                    {shown.map((s) => (
                      <li key={s} title={s} className="truncate font-mono text-[12.5px]">
                        {splitSymbol(s).name}
                      </li>
                    ))}
                  </ul>
                )}
              </Capped>
              <p className="mt-2 text-[12.5px] leading-5 text-muted">
                {r.testInventory && `Dự án có ${r.testInventory.files} file test. `}
                Không tìm thấy không có nghĩa là chưa có test.
              </p>
            </Section>
          )}

          {r.affectedState && r.affectedState.length > 0 && (
            <Section title="State bị ảnh hưởng">
              <ul className="space-y-3">
                {r.affectedState.map((s) => (
                  <li key={s.store.id}>
                    <span className="font-mono text-[13px] font-medium">{s.store.name}</span>{" "}
                    <span className="text-muted">{STATE_KIND_LABEL[s.store.kind] ?? s.store.kind}</span>
                    <p className="text-[12.5px] leading-5 break-words text-muted">
                      Ghi bởi {s.changedBy.map((x) => splitSymbol(x).name).join(", ")}.
                      {s.readers.length > 0 &&
                        ` Đọc bởi ${s.readers
                          .map(
                            (x) => splitSymbol(x.symbolId).name + (x.fields?.length ? ` (${x.fields.join(", ")})` : ""),
                          )
                          .join(", ")}.`}
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section id="limits" title="Giới hạn của lần phân tích này">
            {r.limits.length === 0 ? (
              <Empty>Không có giới hạn nào được ghi nhận.</Empty>
            ) : (
              <>
                <p className="mb-2 text-[12.5px] leading-5 text-muted">
                  Những chỗ công cụ không chứng minh được. Không có nghĩa là an toàn: hãy tự kiểm tra.
                </p>
                <Capped items={r.limits} limit={5}>
                  {(shown) => (
                    <ul className="space-y-2">
                      {shown.map((l, i) => (
                        <li key={i}>
                          <span className="font-medium">{LIMIT_LABEL[l.kind] ?? l.kind}</span>
                          <code className="block font-mono text-[12px] break-all">
                            {l.filePath}
                            {l.line ? `:${l.line}` : ""}
                          </code>
                          <span className="text-[12.5px] break-words text-muted">{l.detail}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Capped>
              </>
            )}
            <p className="mt-4 border-t border-rule pt-3 text-[12.5px] leading-5 text-muted">
              Đã lập chỉ mục {r.stats.files} file, {r.stats.symbols} symbol, {r.stats.edges} quan hệ trong{" "}
              {(r.stats.durationMs / 1000).toFixed(1)} giây{r.stats.cacheHit ? " (dùng lại chỉ mục đã lưu)" : ""}.
            </p>
          </Section>
        </aside>
      </div>
    </div>
  );
}

/** Routes reached through the same symbol: a shared layout puts dozens of pages here at once. */
function RouteGroup({ via, items }: { via: string; items: AffectedRoute[] }) {
  const { name } = splitSymbol(via);
  const [only] = items;
  if (items.length === 1 && only)
    return (
      <li className="flex flex-wrap items-baseline gap-x-3 px-4 py-2 text-[13px]" title={only.filePath}>
        <span className="font-mono break-all">{only.path}</span>
        <span className="text-muted">
          {only.kind === "page" ? "" : `${only.kind}, `}qua <code className="font-mono">{name}</code>
        </span>
      </li>
    );
  return (
    <li className="px-4 py-3">
      <p className="text-[13px] text-muted">
        {items.length} route, qua <code className="font-mono text-ink">{name}</code>
      </p>
      <Capped items={items} limit={12}>
        {(shown) => (
          <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-0.5">
            {shown.map((x) => (
              <li key={`${x.path} ${x.filePath}`} title={x.filePath} className="font-mono text-[13px] break-all">
                {x.path}
                {x.kind !== "page" && <span className="ml-1 font-sans text-[12px] text-muted">{x.kind}</span>}
              </li>
            ))}
          </ul>
        )}
      </Capped>
    </li>
  );
}

function ChangedFiles({ r, diffUrl }: { r: AnalysisResult; diffUrl: (file: string) => string }) {
  const reach = new Map<string, number>();
  const fileOf = new Map(r.changedSymbols.map((s) => [s.symbolId, s.filePath]));
  for (const f of r.impactFindings) {
    const file = fileOf.get(f.sourceSymbolId);
    if (file) reach.set(file, (reach.get(file) ?? 0) + 1);
  }
  const files = groupBy(r.changedSymbols, (s) => s.filePath).sort(
    ([a], [b]) => (reach.get(b) ?? 0) - (reach.get(a) ?? 0),
  );
  const bare = r.changedFiles.filter((f) => !files.some(([path]) => path === f.path));
  return (
    <>
      {files.length > 0 && (
        <Capped items={files} limit={8}>
          {(shown) => (
            <ul className="panel divide-y divide-rule">
              {shown.map(([path, symbols]) => (
                <li key={path} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <Link href={diffUrl(path)} title={`Xem diff của ${path}`} className="min-w-0 font-mono text-[13px]">
                      <span className="link font-medium break-all">{basename(path)}</span>{" "}
                      <span className="text-[12px] break-all text-muted">{dirname(path)}</span>
                    </Link>
                    <span className="text-[12.5px] whitespace-nowrap text-muted">
                      {reach.get(path) ? `lan tới ${reach.get(path)} chỗ` : "không lan ra ngoài"}
                    </span>
                  </div>
                  <Symbols items={symbols} />
                </li>
              ))}
            </ul>
          )}
        </Capped>
      )}
      {bare.length > 0 && (
        <div className="mt-4 text-sm">
          <p className="text-muted">{bare.length} file đổi mà không có symbol:</p>
          <Capped items={bare} limit={5}>
            {(shown) => (
              <ul>
                {shown.map((f) => (
                  <li key={f.path} className="font-mono text-[12.5px] break-all">
                    {f.path}
                  </li>
                ))}
              </ul>
            )}
          </Capped>
        </div>
      )}
    </>
  );
}

/** Members of an object last: a translation file can change a hundred of them at once. */
function Symbols({ items }: { items: ChangedSymbol[] }) {
  const sorted = [...items].sort((a, b) => Number(a.kind === "property") - Number(b.kind === "property"));
  return (
    <Capped items={sorted} limit={4}>
      {(shown) => (
        <ul className="mt-1.5 space-y-1">
          {shown.map((s) => (
            <li key={s.symbolId} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
              <span className="mark-changed font-mono font-medium break-all">{splitSymbol(s.symbolId).name}</span>
              <span className="text-muted">
                {KIND_LABEL[s.kind] ?? s.kind}, {s.changes.map((c) => CHANGE_LABEL[c] ?? c).join(", ")}
              </span>
              {s.categories?.map((c) => (
                <span
                  key={c.rule}
                  title={`Luật ${c.rule}${c.line ? `, dòng ${c.line}` : ""}, độ tin cậy ${Math.round(c.confidence * 100)}%`}
                  className="rounded border border-rule px-1.5 text-[12px] leading-[18px]"
                >
                  {CATEGORY_LABEL[c.category] ?? c.category}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Capped>
  );
}

function groupBy<T>(items: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of items) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return [...m].sort(([, a], [, b]) => b.length - a.length);
}

function Section(p: { id?: string; title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={p.id} aria-label={p.title} className="scroll-mt-16">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-base font-semibold">{p.title}</h2>
        {p.action}
        {p.note && <p className="w-full text-[13px] text-muted">{p.note}</p>}
      </div>
      {p.children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>;
