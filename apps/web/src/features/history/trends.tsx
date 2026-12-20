"use client";
import type { RecurringSymbol } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { KIND_LABEL, splitSymbol } from "@/lib/format";

/** M06.8 across runs: what keeps being affected, keeps changing, or keeps carrying changes to other code. */
export function Trends({ projectId }: { projectId: string }) {
  const q = useQuery({ queryKey: ["trends", projectId], queryFn: () => api.trends(projectId) });
  if (!q.data || q.data.runs < 2) return null;
  const t = q.data;
  const empty = !t.recurringAffected.length && !t.recurringChanged.length && !t.sharedDependencies.length;
  return (
    <section className="mt-10" aria-labelledby="trends">
      <h2 id="trends" className="text-lg font-semibold">
        Lặp lại qua {t.runs} lần phân tích gần nhất
      </h2>
      {empty ? (
        <p className="mt-2 text-sm text-muted">Chưa có symbol nào xuất hiện ở hai lần phân tích trở lên.</p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-8 md:grid-cols-3">
          <List
            title="Hay bị ảnh hưởng"
            hint="Bị kéo vào vùng ảnh hưởng bởi nhiều thay đổi khác nhau."
            items={t.recurringAffected}
            runs={t.runs}
          />
          <List title="Hay bị sửa" hint="Thay đổi ở nhiều lần phân tích." items={t.recurringChanged} runs={t.runs} />
          <List
            title="Phụ thuộc chung"
            hint="Nằm giữa nhiều chuỗi ảnh hưởng: sửa ở đây lan đi xa."
            items={t.sharedDependencies}
            runs={t.runs}
          />
        </div>
      )}
    </section>
  );
}

function List({ title, hint, items, runs }: { title: string; hint: string; items: RecurringSymbol[]; runs: number }) {
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      <p className="text-[13px] text-muted">{hint}</p>
      {items.length === 0 ? (
        <p className="mt-2 text-[13px] text-muted">Không có.</p>
      ) : (
        <ol className="mt-2 divide-y divide-rule border-y border-rule">
          {items.map((s) => (
            <li key={s.symbolId} className="flex items-baseline gap-3 py-1.5">
              <span className="min-w-0 flex-1">
                <code className="font-mono text-[13px]">{splitSymbol(s.symbolId).name}</code>
                <span className="ml-2 text-[12px] text-muted">{KIND_LABEL[s.kind] ?? s.kind}</span>
                <code className="block truncate font-mono text-[12px] text-muted" title={s.filePath}>
                  {s.filePath}
                </code>
              </span>
              <span className="text-[13px] whitespace-nowrap tabular-nums" title={`${s.runs} trên ${runs} lần`}>
                {s.runs}/{runs}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
