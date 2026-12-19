"use client";
import type { AnalysisResult } from "@dipro/domain";
import Link from "next/link";
import {
  CATEGORY_LABEL,
  CHANGE_LABEL,
  KIND_LABEL,
  LIMIT_LABEL,
  RISK_LEVEL_LABEL,
  splitSymbol,
  STATE_KIND_LABEL,
  TEST_KIND_LABEL,
} from "@/lib/format";

/** P4.4 / M11.2: what changed, what it reaches, and what the analysis could not prove. */
export function Overview({ r, id }: { r: AnalysisResult; id: string }) {
  const direct = r.impactFindings.filter((f) => f.impactType === "direct").length;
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
  return (
    <div className="space-y-12">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-rule bg-rule sm:grid-cols-4">
        <Stat value={r.changedFiles.length} label="file thay đổi" />
        <Stat value={r.changedSymbols.length} label="symbol thay đổi" mark="changed" />
        <Stat
          value={r.impactFindings.length}
          label={`chỗ bị ảnh hưởng, ${direct} trực tiếp`}
          mark="affected"
          href={`/analyses/${id}/impacts`}
        />
        <Stat value={r.affectedRoutes.length} label="route bị ảnh hưởng" mark="affected" />
      </dl>

      {r.hotspots && r.hotspots.length > 0 && (
        <Section
          title="Điểm cần review trước"
          note="Xếp theo điểm rủi ro: thứ tự ưu tiên từ các luật cố định, không phải xác suất có bug."
        >
          <ol className="divide-y divide-rule border-y border-rule">
            {r.hotspots.slice(0, 5).map((h) => (
              <li key={`${h.filePath}:${h.line}`} className="grid gap-1 py-2.5 sm:grid-cols-[minmax(0,22rem)_1fr]">
                <code className="font-mono text-[13px] break-all">
                  {h.filePath}:{h.line}
                </code>
                <span className="text-[13px]">
                  <span className="font-medium">{RISK_LEVEL_LABEL[h.level]}</span>
                  <span className="text-muted">: {h.reasons.join("; ")}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-sm">
            <Link href={`/analyses/${id}/risks`} className="underline underline-offset-4">
              Xem tất cả rủi ro và bằng chứng
            </Link>
          </p>
        </Section>
      )}

      <Section title="Symbol đã thay đổi" note="Điểm bắt đầu của mọi đường ảnh hưởng.">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-rule text-[13px] text-muted">
            <tr>
              <th className="py-2 font-medium">Symbol</th>
              <th className="py-2 font-medium">Thay đổi</th>
              <th className="hidden py-2 font-medium md:table-cell">Phân loại</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {r.changedSymbols.map((s) => (
              <tr key={s.symbolId} className="align-top">
                <td className="py-2.5 pr-4">
                  <span className="mark-changed font-mono text-[13px] font-medium">{splitSymbol(s.symbolId).name}</span>
                  <span className="ml-2 text-[13px] text-muted">{KIND_LABEL[s.kind] ?? s.kind}</span>
                  <div className="mt-0.5 font-mono text-[12px] break-all text-muted">
                    {s.filePath}
                    {s.after ? `:${s.after.startLine}` : s.before ? `:${s.before.startLine}` : ""}
                  </div>
                </td>
                <td className="py-2.5 pr-4 whitespace-nowrap">
                  {s.changes.map((c) => CHANGE_LABEL[c] ?? c).join(", ")}
                </td>
                <td className="hidden py-2.5 md:table-cell">
                  <Categories items={s.categories} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.changedFiles.some((f) => f.categories?.length) && (
          <p className="mt-3 text-sm text-muted">
            File không có symbol:{" "}
            {r.changedFiles
              .filter((f) => f.categories?.length)
              .map((f) => (
                <code key={f.path} className="mr-3 font-mono text-[12px] text-ink">
                  {f.path}
                </code>
              ))}
          </p>
        )}
      </Section>

      <Section title="Route bị ảnh hưởng" note="Trang hoặc API route mà một đường ảnh hưởng chạm tới.">
        {r.affectedRoutes.length === 0 ? (
          <Empty>Không route nào bị ảnh hưởng.</Empty>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule">
            {r.affectedRoutes.map((x) => (
              <li key={`${x.path} ${x.filePath}`} className="grid gap-1 py-2.5 sm:grid-cols-[16rem_minmax(0,1fr)]">
                <span className="mark-affected font-mono text-[13px] font-medium">{x.path}</span>
                <span className="text-[13px] text-muted">
                  {x.kind}, qua <code className="font-mono">{splitSymbol(x.viaSymbolId).name}</code>
                  {x.viaLayout ? <> (layout {x.viaLayout})</> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {r.affectedState && r.affectedState.length > 0 && (
        <Section
          title="State bị ảnh hưởng"
          note="State dùng chung mà thay đổi ghi vào, và những chỗ đọc nó trong vùng ảnh hưởng."
        >
          <ul className="divide-y divide-rule border-y border-rule">
            {r.affectedState.map((s) => (
              <li key={s.store.id} className="grid gap-1 py-2.5 sm:grid-cols-[16rem_minmax(0,1fr)]">
                <span className="text-sm">
                  <span className="font-mono text-[13px] font-medium">{s.store.name}</span>{" "}
                  <span className="text-muted">{STATE_KIND_LABEL[s.store.kind] ?? s.store.kind}</span>
                </span>
                <span className="text-[13px] text-muted">
                  ghi bởi {s.changedBy.map((x) => splitSymbol(x).name).join(", ")}
                  {s.readers.length > 0 && (
                    <>
                      ; đọc bởi{" "}
                      {s.readers.map((x, i) => (
                        <span key={`${x.symbolId}:${x.line}`}>
                          {i > 0 && ", "}
                          <code className="font-mono text-ink">{splitSymbol(x.symbolId).name}</code>
                          {x.fields?.length ? ` (${x.fields.join(", ")})` : ""}
                        </span>
                      ))}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Test liên quan" note="Test chạm tới symbol đã thay đổi, qua import hoặc theo tên file.">
        {r.relatedTests.length === 0 ? (
          <Empty>Không tìm thấy test nào liên quan.</Empty>
        ) : (
          <ul className="space-y-1 text-sm">
            {r.relatedTests.map((t) => (
              <li key={t.filePath}>
                <code className="font-mono text-[13px]">{t.filePath}</code>{" "}
                <span className="text-muted">
                  {t.kind}, {t.via === "import" ? "qua import" : "theo tên file"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {r.untestedSymbols.length > 0 && (
          <p className="mt-3 text-sm">
            <span className="font-medium">Không tìm thấy test liên quan cho: </span>
            {r.untestedSymbols.map((s) => (
              <code key={s} className="mr-2 font-mono text-[12px]">
                {splitSymbol(s).name}
              </code>
            ))}
          </p>
        )}
        {r.testInventory && (
          <p className="mt-3 text-[13px] text-muted">
            Dự án có {r.testInventory.files} file test
            {r.testInventory.files > 0 &&
              ` (${Object.entries(r.testInventory.byKind)
                .map(([k, n]) => `${n} ${TEST_KIND_LABEL[k] ?? k}`)
                .join(", ")})`}
            . Không tìm thấy test liên quan không có nghĩa là chưa có test.
          </p>
        )}
      </Section>

      <Section
        id="limits"
        title="Giới hạn của lần phân tích này"
        note="Những chỗ công cụ không chứng minh được. Không có nghĩa là an toàn: hãy tự kiểm tra."
      >
        {r.limits.length === 0 ? (
          <Empty>Không có giới hạn nào được ghi nhận.</Empty>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule text-sm">
            {r.limits.slice(0, 100).map((l, i) => (
              <li key={i} className="grid gap-1 py-2 sm:grid-cols-[14rem_1fr]">
                <span className="font-medium">{LIMIT_LABEL[l.kind] ?? l.kind}</span>
                <span className="min-w-0 text-muted">
                  <code className="font-mono text-[12px] break-all text-ink">
                    {l.filePath}
                    {l.line ? `:${l.line}` : ""}
                  </code>{" "}
                  {l.detail}
                </span>
              </li>
            ))}
            {r.limits.length > 100 && <li className="py-2 text-muted">và {r.limits.length - 100} mục khác.</li>}
          </ul>
        )}
      </Section>

      <p className="text-[13px] text-muted">
        Đã lập chỉ mục {r.stats.files} file, {r.stats.symbols} symbol, {r.stats.edges} quan hệ trong{" "}
        {(r.stats.durationMs / 1000).toFixed(1)} giây{r.stats.cacheHit ? " (dùng lại chỉ mục đã lưu)" : ""}.
      </p>
    </div>
  );
}

function Stat(p: { value: number; label: string; mark?: "changed" | "affected"; href?: string }) {
  const n = <span className={p.value && p.mark ? `mark-${p.mark}` : ""}>{p.value}</span>;
  // dt before dd in the DOM (list semantics), shown number-first by flex-col-reverse. Only the number links.
  return (
    <div className="flex flex-col-reverse justify-end bg-sheet p-4">
      <dt className="mt-2 text-sm text-muted">{p.label}</dt>
      <dd className="text-3xl leading-none font-semibold tracking-tight">
        {p.href && p.value ? (
          <Link
            href={p.href}
            className="underline decoration-rule decoration-2 underline-offset-8 hover:decoration-ink"
          >
            {n}
          </Link>
        ) : (
          n
        )}
      </dd>
    </div>
  );
}

function Section(p: { id?: string; title: string; note: string; children: React.ReactNode }) {
  const { id, title, note, children } = p;
  return (
    <section id={id} aria-label={title} className="scroll-mt-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-0.5 mb-4 text-sm text-muted">{note}</p>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted">{children}</p>;

function Categories({ items }: { items?: AnalysisResult["changedSymbols"][number]["categories"] }) {
  if (!items?.length) return <span className="text-muted">—</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {items.map((c) => (
        <span
          key={c.rule}
          title={`Luật ${c.rule}${c.line ? `, dòng ${c.line}` : ""}, độ tin cậy ${Math.round(c.confidence * 100)}%`}
          className="rounded border border-rule px-1.5 py-px text-[12px]"
        >
          {CATEGORY_LABEL[c.category] ?? c.category}
        </span>
      ))}
    </span>
  );
}
