"use client";
import type { RiskFinding, RiskLevel, SourceEvidence } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Snippet } from "@/features/analysis/snippet";
import { api } from "@/lib/api";
import {
  percent,
  reasonLabel,
  RISK_CATEGORY_LABEL,
  RISK_LEVEL_LABEL,
  splitSymbol,
  SUGGESTION_LABEL,
} from "@/lib/format";
import { Capped, Level, Segmented } from "@/lib/ui";

const LEVELS: RiskLevel[] = ["high", "medium", "low", "info"];
/** P5.6 / M11.5: every risk with the rules behind its score, the evidence for each, and what to check. */
export function RiskCenter({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["risks", id], queryFn: () => api.risks(id) });
  const [level, setLevel] = useState<RiskLevel | "all">("all");
  if (q.isError) return <p className="text-pencil">{q.error.message}</p>;
  if (!q.data) return <p className="text-muted">Đang tải rủi ro…</p>;
  const { risks, scoreNote } = q.data;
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
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-xl text-sm text-muted">
          Xếp theo điểm ưu tiên review, cộng từ các luật cố định, tối đa 100.{" "}
          <strong className="font-medium text-ink">Không phải xác suất có bug.</strong>
          <span className="sr-only"> {scoreNote}</span>
        </p>
        <Segmented
          label="Lọc theo mức"
          value={level}
          onChange={setLevel}
          options={[
            ["all", "Tất cả", risks.length] as const,
            ...LEVELS.filter(count).map((l) => [l, RISK_LEVEL_LABEL[l]!, count(l)] as const),
          ]}
        />
      </div>
      <Capped items={shown} limit={20}>
        {(items) => (
          <ul className="panel mt-5 divide-y divide-rule overflow-hidden">
            {items.map((r) => (
              <RiskItem key={r.symbolId} r={r} analysisId={id} startOpen={r === risks[0]} />
            ))}
          </ul>
        )}
      </Capped>
    </div>
  );
}

function RiskItem({ r, analysisId, startOpen }: { r: RiskFinding; analysisId: string; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const { name } = splitSymbol(r.symbolId);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full flex-col gap-x-4 gap-y-1 px-4 py-2.5 text-left -outline-offset-2 hover:bg-paper sm:flex-row sm:items-center"
      >
        <span className="flex shrink-0">
          <Level level={r.level} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="font-mono text-[13.5px] font-medium break-all">{name}</span>
          <span className="ml-2 text-[13px] text-muted">{RISK_CATEGORY_LABEL[r.category] ?? r.category}</span>
          <span className="block truncate text-[13px] text-muted">
            {r.factors.map((f) => reasonLabel(f.reason)).join(". ")}
          </span>
        </span>
        <span className="flex items-center gap-2 text-[13px]" title="Điểm ưu tiên review, không phải xác suất">
          <span aria-hidden className="h-1.5 w-20 bg-rule">
            <span className="block h-full bg-pencil" style={{ width: `${r.score}%` }} />
          </span>
          <span className="w-12 text-right">{r.score}/100</span>
        </span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-rule px-4 py-4 sm:pl-[8.25rem]">
          <p className="max-w-3xl text-sm">
            <span className="font-medium">Nên kiểm tra: </span>
            {SUGGESTION_LABEL[r.category] ?? r.suggestion}
          </p>
          <ul aria-label="Các luật tạo nên điểm" className="max-w-3xl space-y-2 text-[13.5px]">
            {r.factors.map((f) => (
              <li key={f.rule} className="grid grid-cols-[3rem_minmax(0,1fr)]">
                <span className="font-medium" title={`trọng số ${f.weight} × ${f.value}`}>
                  +{f.contribution}
                </span>
                <div>
                  {reasonLabel(f.reason)} <code className="font-mono text-[12px] text-muted">{f.rule}</code>
                  <Evidence analysisId={analysisId} items={f.evidence} />
                </div>
              </li>
            ))}
          </ul>
          {r.dependencyPath && r.dependencyPath.length > 1 && (
            <p className="text-[13px] break-words text-muted">
              Đường xa nhất:{" "}
              {r.dependencyPath.map((id, i) => (
                <span key={id}>
                  {i > 0 && " → "}
                  <code className="font-mono text-ink">{splitSymbol(id).name}</code>
                </span>
              ))}
            </p>
          )}
          <p className="flex flex-wrap gap-x-5 text-[13px]">
            <Link href={`/analyses/${analysisId}/diff?file=${encodeURIComponent(r.filePath)}`} className="link">
              Xem diff
            </Link>
            <span className="text-muted">Độ tin cậy của bằng chứng: {percent(r.confidence)}</span>
          </p>
        </div>
      )}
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
            className="mr-3 text-left font-mono text-[12px] break-all text-muted underline decoration-rule underline-offset-4 hover:text-ink"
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
