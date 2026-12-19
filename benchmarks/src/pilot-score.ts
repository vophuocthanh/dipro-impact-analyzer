/**
 * Gate V1 score (plan §5.3) from the labeled pilot sheets. Exit code 1 when a threshold fails or a sheet still
 * has unreviewed items. Usage: pnpm pilot:score
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Sheet, SheetItem } from "./pilot.ts";

const dir = join(import.meta.dirname, "..", "pilot", "sheets");
const sheets = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Sheet);

export function score(items: SheetItem[]) {
  const tp = items.filter((i) => i.tool && i.truth === true).length;
  const fp = items.filter((i) => i.tool && i.truth === false).length;
  const fn = items.filter((i) => !i.tool && i.truth === true).length;
  return {
    tp,
    fp,
    fn,
    precision: tp + fp ? tp / (tp + fp) : 1,
    recall: tp + fn ? tp / (tp + fn) : 1,
    open: items.filter((i) => i.truth === null).length,
  };
}

const ok = sheets.filter((s) => !s.crash);
const all = ok.flatMap((s) => s.items);
const total = score(all);
const comp = score(all.filter((i) => i.kind === "component"));
const route = score(all.filter((i) => i.kind === "route"));
const findings = ok.reduce((n, s) => n + s.metrics.findings, 0);
const noEvidence = ok.reduce((n, s) => n + s.metrics.findingsWithoutEvidence, 0);
const constructs = ok.reduce((n, s) => n + s.metrics.unsupportedConstructs, 0);
const silent = ok.flatMap((s) => s.metrics.unsupportedNotInLimits.map((f) => `${s.project}@${s.commit} ${f}`));
const missing = ok.flatMap((s) => s.metrics.changedFilesMissing.map((f) => `${s.project}@${s.commit} ${f}`));
const extra = ok.flatMap((s) => s.metrics.changedFilesExtra.map((f) => `${s.project}@${s.commit} ${f}`));
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : 0);
const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]! : 0);
// §5.3 performance targets are for a ~1,000-file repository: the largest one in the corpus stands in for it.
const big = ok.filter((s) => s.metrics.indexedFiles >= 500);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

const rows: [string, string, string, boolean][] = [
  [
    "Changed file detection",
    "100%",
    missing.length + extra.length ? `${missing.length} sót, ${extra.length} thừa` : "100%",
    !missing.length && !extra.length,
  ],
  [
    "Impact component+route: recall",
    "≥ 90%",
    `${pct(total.recall)} (TP ${total.tp}, FN ${total.fn})`,
    total.recall >= 0.9,
  ],
  [
    "Impact component+route: precision",
    "≥ 75%",
    `${pct(total.precision)} (TP ${total.tp}, FP ${total.fp})`,
    total.precision >= 0.75,
  ],
  [
    "Construct không hỗ trợ có trong limits",
    "100%",
    constructs ? `${constructs - silent.length}/${constructs}` : "không gặp",
    !silent.length,
  ],
  ["Finding có evidence file:line", "100%", `${findings - noEvidence}/${findings}`, noEvidence === 0],
  ["Crash", "0", String(sheets.length - ok.length), ok.length === sheets.length],
  [
    `Hiệu năng repo ~${median(big.map((s) => s.metrics.indexedFiles))} file: lần đầu / cache`,
    "≤ 30s / ≤ 5s",
    `tối đa ${(max(big.map((s) => s.metrics.coldMs)) / 1000).toFixed(1)}s / ${(max(big.map((s) => s.metrics.warmMs)) / 1000).toFixed(1)}s`,
    max(big.map((s) => s.metrics.coldMs)) <= 30_000 && max(big.map((s) => s.metrics.warmMs)) <= 5_000,
  ],
];
const pass = rows.every((r) => r[3]) && total.open === 0;

const misses = all.filter((i) => !i.tool && i.truth === true);
const wrong = all.filter((i) => i.tool && i.truth === false);
const md = [
  `# Gate V1: kết quả pilot`,
  ``,
  `${sheets.length} commit thật (${[...new Set(sheets.map((s) => s.project))].join(", ")}), ${all.length} mục được so sánh. Người gán nhãn: ${[...new Set(sheets.map((s) => s.labeler ?? "chưa"))].join(", ")}.`,
  total.open ? `\n**Còn ${total.open} mục chưa gán nhãn: chưa kết luận được.**\n` : ``,
  `| Chỉ số (§5.3) | Ngưỡng | Kết quả | |`,
  `| --- | --- | --- | --- |`,
  ...rows.map(([a, b, c, d]) => `| ${a} | ${b} | ${c} | ${d ? "đạt" : "**không đạt**"} |`),
  ``,
  `Tách theo loại: component recall ${pct(comp.recall)} / precision ${pct(comp.precision)}; route recall ${pct(route.recall)} / precision ${pct(route.precision)}.`,
  `RSS cao nhất ${max(ok.map((s) => s.metrics.rssPeakMB))} MB. Thời gian lần đầu (trung vị) ${(median(ok.map((s) => s.metrics.coldMs)) / 1000).toFixed(1)}s.`,
  ``,
  `**Gate V1: ${pass ? "ĐẠT" : "CHƯA ĐẠT"}**`,
  ``,
  `## Tool bỏ sót (${misses.length})`,
  ...misses.map((i) => `- ${i.key}: ${i.note ?? ""}`),
  ``,
  `## Tool báo thừa (${wrong.length})`,
  ...wrong.map((i) => `- ${i.key}: ${i.note ?? ""}`),
  ...(missing.length || extra.length
    ? [``, `## File thay đổi lệch`, ...missing.map((m) => `- sót ${m}`), ...extra.map((m) => `- thừa ${m}`)]
    : []),
  ...(silent.length ? [``, `## Construct không hỗ trợ không có trong limits`, ...silent.map((m) => `- ${m}`)] : []),
  ``,
  `## Từng commit`,
  ``,
  `| Commit | File | Mục | Recall | Precision | Lần đầu | Cache |`,
  `| --- | --- | --- | --- | --- | --- | --- |`,
  ...sheets.map((s) => {
    if (s.crash) return `| ${s.project}@${s.commit} | | CRASH: ${s.crash} | | | | |`;
    const x = score(s.items);
    return `| ${s.project}@${s.commit} | ${s.files} | ${s.items.length} | ${pct(x.recall)} | ${pct(x.precision)} | ${(s.metrics.coldMs / 1000).toFixed(1)}s | ${(s.metrics.warmMs / 1000).toFixed(2)}s |`;
  }),
  ``,
].join("\n");
writeFileSync(join(import.meta.dirname, "..", "reports", "gate-v1.md"), md);
console.log(md.split("\n## Tool bỏ sót")[0]);
process.exit(pass ? 0 : 1);
