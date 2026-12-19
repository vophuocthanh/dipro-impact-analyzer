"use client";
import type { AiEvidence, AiInsights, AiPriority } from "@dipro/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Snippet } from "@/features/analysis/snippet";
import { api } from "@/lib/api";
import { splitSymbol, when } from "@/lib/format";

const PRIORITY_LABEL: Record<AiPriority, string> = { high: "Cao", medium: "Trung bình", low: "Thấp" };

/** Phase 6: AI-inferred summary, behavior changes, test plan, checklist and comment drafts, each tied to evidence. */
export function InsightsView({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["insights", id], queryFn: () => api.insights(id) });
  const gen = useMutation({
    mutationFn: () => api.generateInsights(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["insights", id] }),
  });
  if (q.isError) return <p className="text-pencil">{q.error.message}</p>;
  if (!q.data) return <p className="text-muted">Đang tải…</p>;
  const { enabled, model, insights } = q.data;

  if (!insights)
    return (
      <div className="max-w-2xl space-y-4">
        <h2 className="text-lg font-semibold">Nhận định AI cho thay đổi này</h2>
        <p className="text-sm text-muted">
          AI viết tóm tắt, thay đổi hành vi, kịch bản test, checklist review và bản nháp comment, dựa trên kết quả phân
          tích ở các tab khác. Mỗi nhận định phải trỏ tới bằng chứng trong kết quả đó; nhận định không có bằng chứng bị
          loại.
        </p>
        <p className="text-sm text-muted">
          Gửi đi: tên file, tên symbol, loại thay đổi và rủi ro. Code chỉ được gửi khi dự án tắt{" "}
          <code className="font-mono text-ink">redactSource</code>. File{" "}
          <code className="font-mono text-ink">.env</code> và dòng trông giống secret không bao giờ được gửi.
        </p>
        {enabled ? (
          <>
            <button
              onClick={() => gen.mutate()}
              disabled={gen.isPending}
              className="rounded bg-ink px-4 py-2 text-sm text-sheet disabled:opacity-60"
            >
              {gen.isPending ? "Đang tạo, có thể mất một phút…" : `Tạo nhận định (${model})`}
            </button>
            {gen.isError && (
              <p role="alert" className="text-sm text-pencil">
                {gen.error.message}
              </p>
            )}
          </>
        ) : (
          <p className="rounded border border-rule bg-sheet px-4 py-3 text-sm">
            AI đang tắt. Mọi chức năng phân tích khác vẫn dùng bình thường. Để bật, chạy API với{" "}
            <code className="font-mono">DIPRO_AI=claude</code> sau khi đăng nhập bằng{" "}
            <code className="font-mono">ant auth login</code> (hoặc đặt{" "}
            <code className="font-mono">ANTHROPIC_API_KEY</code>
            ).
          </p>
        )}
      </div>
    );

  return <Insights id={id} i={insights} />;
}

function Insights({ id, i }: { id: string; i: AiInsights }) {
  const ev = new Map(i.evidence.map((e) => [e.id, e]));
  return (
    <div className="space-y-10">
      <p className="max-w-3xl border-l-4 border-dashed border-rule pl-3 text-sm text-muted">
        <strong className="font-medium text-ink">AI-inferred</strong>, cần người đọc lại trước khi dùng. {i.model},{" "}
        {when(i.generatedAt)}.{" "}
        {i.sourceSent ? "Có gửi code đã lọc secret." : "Không gửi code, chỉ gửi tên và phân loại."}{" "}
        {i.claims.rejected > 0 &&
          `Đã loại ${i.claims.rejected}/${i.claims.total} nhận định vì bằng chứng không có trong kết quả phân tích.`}
        {i.omitted.budget > 0 && ` ${i.omitted.budget} mục không được gửi vì vượt giới hạn token.`}
      </p>

      {i.summary && (
        <section aria-label="Tóm tắt">
          <h2 className="text-lg font-semibold">Tóm tắt</h2>
          <p className="mt-2 max-w-3xl">{i.summary}</p>
          <Evidence analysisId={id} ids={i.summaryEvidence} ev={ev} />
        </section>
      )}

      {i.behaviorChanges.length > 0 && (
        <section aria-label="Thay đổi hành vi">
          <h2 className="text-lg font-semibold">Thay đổi hành vi</h2>
          <ul className="mt-3 space-y-4">
            {i.behaviorChanges.map((b) => (
              <li key={b.symbolId} className="max-w-3xl">
                <code className="font-mono text-[14px] font-medium">{splitSymbol(b.symbolId).name}</code>
                <dl className="mt-1 grid gap-x-4 gap-y-1 text-[14px] sm:grid-cols-[7rem_1fr]">
                  <dt className="text-muted">Trước</dt>
                  <dd>{b.previous}</dd>
                  <dt className="text-muted">Sau</dt>
                  <dd>{b.current}</dd>
                  <dt className="text-muted">Ảnh hưởng</dt>
                  <dd>{b.impact}</dd>
                </dl>
                <Evidence analysisId={id} ids={b.evidence} ev={ev} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Kế hoạch test">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Kế hoạch test</h2>
          {i.testScenarios.length > 0 && (
            <p className="text-sm">
              Xuất:{" "}
              <a className="underline underline-offset-4" href={api.testPlanUrl(id, "md")} download>
                Markdown
              </a>{" "}
              ·{" "}
              <a className="underline underline-offset-4" href={api.testPlanUrl(id, "csv")} download>
                CSV
              </a>
            </p>
          )}
        </div>
        {i.testScenarios.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Không có kịch bản nào có đủ bằng chứng.</p>
        ) : (
          <ol className="mt-3 divide-y divide-rule border-y border-rule">
            {i.testScenarios.map((t) => (
              <li key={t.id} className="py-3">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3">
                    <span className="font-mono text-[13px] text-muted">{t.id}</span>
                    <span className="font-medium">{t.title}</span>
                    <span className="ml-auto text-sm">{PRIORITY_LABEL[t.priority]}</span>
                  </summary>
                  <div className="mt-2 max-w-3xl space-y-2 pl-1 text-[14px]">
                    <p>
                      <span className="text-muted">Mục tiêu: </span>
                      {t.objective}
                    </p>
                    {t.preconditions.length > 0 && (
                      <div>
                        <p className="text-muted">Điều kiện trước:</p>
                        <ul className="list-disc pl-5">
                          {t.preconditions.map((p) => (
                            <li key={p}>{p}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div>
                      <p className="text-muted">Các bước:</p>
                      <ol className="list-decimal pl-5">
                        {t.steps.map((s, n) => (
                          <li key={n}>{s}</li>
                        ))}
                      </ol>
                    </div>
                    <p>
                      <span className="text-muted">Kết quả mong đợi: </span>
                      {t.expected}
                    </p>
                    <Evidence analysisId={id} ids={t.evidence} ev={ev} />
                  </div>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>

      {i.checklist.length > 0 && (
        <section aria-label="Checklist review">
          <h2 className="text-lg font-semibold">Checklist review</h2>
          <ul className="mt-3 max-w-3xl space-y-2">
            {i.checklist.map((c) => (
              <li key={c.text}>
                <label className="flex gap-2">
                  <input type="checkbox" className="mt-1" />
                  <span>{c.text}</span>
                </label>
                <div className="pl-6">
                  <Evidence analysisId={id} ids={c.evidence} ev={ev} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {i.commentDrafts.length > 0 && (
        <section aria-label="Bản nháp comment">
          <h2 className="text-lg font-semibold">Bản nháp comment</h2>
          <p className="mt-1 text-sm text-muted">Chỉ để bạn cân nhắc. Công cụ không gửi comment nào đi.</p>
          <ul className="mt-3 max-w-3xl space-y-4">
            {i.commentDrafts.map((c) => (
              <li key={`${c.filePath}:${c.line}:${c.body}`} className="rounded-lg bg-sheet px-4 py-3">
                <code className="font-mono text-[12px] text-muted">
                  {c.filePath}:{c.line}
                </code>
                <p className="mt-1 whitespace-pre-line">{c.body}</p>
                <CopyButton text={c.body} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true))}
      className="mt-2 text-sm text-muted underline underline-offset-4 hover:text-ink"
    >
      {done ? "Đã chép" : "Chép nội dung"}
    </button>
  );
}

/** The evidence a claim cites: file:line buttons that open the code, read from git only when asked. */
function Evidence({ analysisId, ids, ev }: { analysisId: string; ids: string[]; ev: Map<string, AiEvidence> }) {
  const [open, setOpen] = useState<AiEvidence | null>(null);
  const items = ids.map((x) => ev.get(x)).filter((e) => e !== undefined);
  if (!items.length) return null;
  return (
    <div className="mt-1">
      <span className="text-[12px] text-muted">Bằng chứng: </span>
      {items.map((e) => (
        <button
          key={e.id}
          onClick={() => setOpen(open?.id === e.id ? null : e)}
          aria-expanded={open?.id === e.id}
          className="mr-3 font-mono text-[12px] text-muted underline decoration-rule underline-offset-4 hover:text-ink"
        >
          {e.filePath}:{e.startLine}
        </button>
      ))}
      {open && (
        <div className="mt-1 rounded border border-rule bg-paper">
          <Snippet analysisId={analysisId} path={open.filePath} line={open.startLine} />
        </div>
      )}
    </div>
  );
}
