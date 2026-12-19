"use client";
import type { RiskFinding, RiskLevel, SourceEvidence } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Snippet } from "@/features/analysis/snippet";
import { api } from "@/lib/api";
import { percent, RISK_CATEGORY_LABEL, RISK_LEVEL_LABEL, splitSymbol } from "@/lib/format";

const LEVELS: RiskLevel[] = ["high", "medium", "low", "info"];
/** The red pencil marks how hard to look: solid for high, dashed for medium, a plain rule below that. */
const EDGE: Record<RiskLevel, string> = {
  high: "border-l-4 border-pencil",
  medium: "border-l-4 border-dashed border-pencil",
  low: "border-l-4 border-rule",
  info: "border-l-4 border-transparent",
};

/** P5.6 / M11.5: every risk with the rules behind its score, the evidence for each, and what to check. */
export function RiskCenter({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["risks", id], queryFn: () => api.risks(id) });
  const [level, setLevel] = useState<RiskLevel | "all">("all");
  if (q.isError) return <p className="text-pencil">{q.error.message}</p>;
  if (!q.data) return <p className="text-muted">Đang tải rủi ro…</p>;
  const { risks, hotspots, scoreNote } = q.data;
  if (!risks.length)
    return (
      <div className="max-w-xl">
        <h2 className="text-lg font-semibold">Không có rủi ro nào được ghi nhận</h2>
        <p className="mt-1 text-sm text-muted">
          Không luật nào khớp với thay đổi này, hoặc lần phân tích được chạy trước khi có Risk Engine. Phân tích lại để
          tính rủi ro.
        </p>
      </div>
    );
  const count = (l: RiskLevel) => risks.filter((r) => r.level === l).length;
  const shown = level === "all" ? risks : risks.filter((r) => r.level === level);

  return (
    <div className="space-y-10">
      <p className="max-w-3xl text-sm text-muted">
        Điểm rủi ro là thứ tự ưu tiên khi review, cộng từ các luật cố định (trọng số × mức khớp, tối đa 100).{" "}
        <strong className="font-medium text-ink">Không phải xác suất có bug.</strong>
        <span className="sr-only"> {scoreNote}</span>
      </p>

      {hotspots.length > 0 && (
        <section aria-label="Điểm cần review trước">
          <h2 className="text-lg font-semibold">Điểm cần review trước</h2>
          <ol className="mt-3 divide-y divide-rule border-y border-rule">
            {hotspots.map((h, i) => (
              <li key={`${h.filePath}:${h.line}`} className="grid gap-1 py-2.5 sm:grid-cols-[2rem_minmax(0,22rem)_1fr]">
                <span className="text-muted tabular-nums">{i + 1}.</span>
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
        </section>
      )}

      <section aria-label="Tất cả rủi ro">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Tất cả rủi ro</h2>
          <div role="radiogroup" aria-label="Lọc theo mức" className="flex flex-wrap gap-1 text-sm">
            {(["all", ...LEVELS] as const).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={level === l}
                onClick={() => setLevel(l)}
                className={`rounded px-2.5 py-1 ${level === l ? "bg-ink text-sheet" : "text-muted hover:text-ink"}`}
              >
                {l === "all" ? `Tất cả ${risks.length}` : `${RISK_LEVEL_LABEL[l]} ${count(l)}`}
              </button>
            ))}
          </div>
        </div>
        <ul className="mt-4 space-y-3">
          {shown.map((r) => (
            <RiskItem key={r.symbolId} r={r} analysisId={id} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function RiskItem({ r, analysisId }: { r: RiskFinding; analysisId: string }) {
  const { name } = splitSymbol(r.symbolId);
  return (
    <li className={`rounded-r-lg bg-sheet py-3 pr-4 pl-4 ${EDGE[r.level]}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-[14px] font-medium">{name}</span>
        <span className="text-sm">
          {RISK_LEVEL_LABEL[r.level]}, {RISK_CATEGORY_LABEL[r.category] ?? r.category}
        </span>
        <span className="ml-auto text-sm text-muted tabular-nums" title="Điểm ưu tiên review, không phải xác suất">
          {r.score}/100, tin cậy {percent(r.confidence)}
        </span>
      </div>
      <code className="mt-0.5 block font-mono text-[12px] break-all text-muted">
        {r.filePath}:{r.line}
      </code>

      <table className="mt-3 w-full text-left text-[13px]">
        <caption className="sr-only">Các luật tạo nên điểm</caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Luật</th>
            <th className="py-1 pr-3 font-normal">Lý do</th>
            <th className="py-1 text-right font-normal">Điểm</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule border-t border-rule">
          {r.factors.map((f) => (
            <tr key={f.rule} className="align-top">
              <td className="py-1.5 pr-3 font-mono text-[12px] whitespace-nowrap">{f.rule}</td>
              <td className="py-1.5 pr-3">
                {f.reason}
                <Evidence analysisId={analysisId} items={f.evidence} />
              </td>
              <td
                className="py-1.5 text-right whitespace-nowrap tabular-nums"
                title={`trọng số ${f.weight} × ${f.value}`}
              >
                +{f.contribution}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {r.dependencyPath && r.dependencyPath.length > 1 && (
        <p className="mt-2 text-[13px] text-muted">
          Đường xa nhất:{" "}
          {r.dependencyPath.map((id, i) => (
            <span key={id}>
              {i > 0 && " → "}
              <code className="font-mono text-ink">{splitSymbol(id).name}</code>
            </span>
          ))}
        </p>
      )}
      <p className="mt-2 text-[13px]">
        <span className="font-medium">Nên kiểm tra: </span>
        {r.suggestion}
      </p>
    </li>
  );
}

/** file:line links that open the code around the evidence, read from git only when asked. */
function Evidence({ analysisId, items }: { analysisId: string; items: SourceEvidence[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="mt-1">
      {items.map((e) => {
        const key = `${e.filePath}:${e.line}`;
        return (
          <button
            key={key}
            onClick={() => setOpen(open === key ? null : key)}
            aria-expanded={open === key}
            className="mr-3 font-mono text-[12px] text-muted underline decoration-rule underline-offset-4 hover:text-ink"
          >
            {key}
          </button>
        );
      })}
      {open && (
        <div className="mt-1 rounded border border-rule bg-paper">
          <Snippet
            analysisId={analysisId}
            path={open.slice(0, open.lastIndexOf(":"))}
            line={Number(open.slice(open.lastIndexOf(":") + 1))}
          />
        </div>
      )}
    </div>
  );
}
