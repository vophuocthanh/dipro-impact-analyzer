"use client";
import type { ComparedSymbol, Route } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { api } from "@/lib/api";
import { KIND_LABEL, RISK_LEVEL_LABEL, short, splitSymbol, when } from "@/lib/format";
import { Capped } from "@/lib/ui";

/** M06.8 / M11.9: what a later run finds that an earlier one did not, and the reverse. */
export function Comparison({ a, b }: { a: string; b: string }) {
  const q = useQuery({ queryKey: ["compare", a, b], queryFn: () => api.compare(a, b) });
  if (q.isError) return <p className="text-pencil">{q.error.message}</p>;
  if (!q.data) return <p className="text-muted">Đang so sánh…</p>;
  const c = q.data;
  const label = (r: typeof c.earlier) =>
    `${r.baseRef} ← ${r.headRef === "WORKING_TREE" ? "chưa commit" : r.headRef} (${short(r.headCommit)})`;
  return (
    <div className="space-y-5">
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[6rem_1fr]">
        <dt className="text-muted">Trước</dt>
        <dd>
          <Link href={`/analyses/${c.earlier.id}`} className="font-mono underline-offset-4 hover:underline">
            {label(c.earlier)}
          </Link>{" "}
          <span className="text-muted">{when(c.earlier.createdAt)}</span>
        </dd>
        <dt className="text-muted">Sau</dt>
        <dd>
          <Link href={`/analyses/${c.later.id}`} className="font-mono underline-offset-4 hover:underline">
            {label(c.later)}
          </Link>{" "}
          <span className="text-muted">{when(c.later.createdAt)}</span>
        </dd>
      </dl>

      <Section title="Vùng ảnh hưởng" unchanged={c.affected.unchanged}>
        <Symbols title="Mới xuất hiện" items={c.affected.added} mark="added" />
        <Symbols title="Không còn" items={c.affected.removed} mark="removed" />
      </Section>

      <Section title="Route bị ảnh hưởng" unchanged={c.routes.unchanged}>
        <Routes title="Mới xuất hiện" items={c.routes.added} mark="added" />
        <Routes title="Không còn" items={c.routes.removed} mark="removed" />
      </Section>

      <Section title="Rủi ro" unchanged={null}>
        <Plain
          title="Mới xuất hiện"
          mark="added"
          items={c.risks.added.map((r) => `${splitSymbol(r.symbolId).name}: ${RISK_LEVEL_LABEL[r.level]}, ${r.score}`)}
        />
        <Plain
          title="Không còn"
          mark="removed"
          items={c.risks.removed.map((r) => `${splitSymbol(r.symbolId).name}: ${RISK_LEVEL_LABEL[r.level]}`)}
        />
        <Plain
          title="Đổi mức"
          mark="added"
          items={c.risks.levelChanged.map(
            (r) => `${splitSymbol(r.symbolId).name}: ${RISK_LEVEL_LABEL[r.from]} → ${RISK_LEVEL_LABEL[r.to]}`,
          )}
        />
      </Section>

      <Section title="Symbol thay đổi" unchanged={c.changedSymbols.unchanged}>
        <Plain title="Chỉ có ở lần sau" mark="added" items={c.changedSymbols.added.map((id) => splitSymbol(id).name)} />
        <Plain
          title="Chỉ có ở lần trước"
          mark="removed"
          items={c.changedSymbols.removed.map((id) => splitSymbol(id).name)}
        />
      </Section>
    </div>
  );
}

/** Added in yellow marker, removed struck through in red pencil: the same marks the rest of the dashboard uses. */
const MARK = { added: "bg-marker/35", removed: "line-through decoration-pencil" } as const;

function Section({
  title,
  unchanged,
  children,
}: {
  title: string;
  unchanged: number | null;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="panel p-5">
      <h2 className="text-base font-semibold">
        {title}
        {unchanged !== null && <span className="ml-2 text-sm font-normal text-muted">{unchanged} giữ nguyên</span>}
      </h2>
      <div className="mt-3 grid gap-6 md:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">{children}</div>
    </section>
  );
}

function Symbols({ title, items, mark }: { title: string; items: ComparedSymbol[]; mark: keyof typeof MARK }) {
  return (
    <Plain
      title={title}
      mark={mark}
      items={items.map((s) => `${splitSymbol(s.symbolId).name} (${KIND_LABEL[s.kind] ?? s.kind})`)}
      files={items.map((s) => s.filePath)}
    />
  );
}

function Routes({ title, items, mark }: { title: string; items: Route[]; mark: keyof typeof MARK }) {
  return <Plain title={title} mark={mark} items={items.map((r) => r.path)} files={items.map((r) => r.filePath)} />;
}

function Plain({
  title,
  items,
  files,
  mark,
}: {
  title: string;
  items: string[];
  files?: string[];
  mark: keyof typeof MARK;
}) {
  return (
    <div>
      <h3 className="text-sm font-medium">
        {title} <span className="text-muted tabular-nums">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="mt-1 text-[13px] text-muted">Không có.</p>
      ) : (
        <Capped items={items.map((text, i) => ({ text, file: files?.[i] }))} limit={8}>
          {(shown) => (
            <ul className="mt-1 space-y-1 text-[13px]">
              {shown.map(({ text, file }, i) => (
                <li key={i}>
                  <span className={`font-mono break-all ${MARK[mark]}`}>{text}</span>
                  {file && <code className="block font-mono text-[12px] break-all text-muted">{file}</code>}
                </li>
              ))}
            </ul>
          )}
        </Capped>
      )}
    </div>
  );
}
