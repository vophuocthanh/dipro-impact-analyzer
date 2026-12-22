import type { AnalysisResult } from "@dipro/domain";

const LAST_STEP = 5; // steps this far or further share a column
const MAX_DOTS = 240;

/**
 * The shape of the change: one square per symbol, from what was edited (marker) through each dependency step
 * (pencil, fading with distance) to the routes users open (ink).
 */
export function Spread({ r }: { r: AnalysisResult }) {
  const steps = new Map<number, number>();
  for (const f of r.impactFindings) {
    const d = Math.min(f.depth, LAST_STEP);
    steps.set(d, (steps.get(d) ?? 0) + 1);
  }
  const deeper = r.impactFindings.some((f) => f.depth > LAST_STEP);
  const columns = [
    { label: "symbol đã đổi", n: r.changedSymbols.length, color: "var(--color-marker)", opacity: 1 },
    ...[...steps]
      .sort(([a], [b]) => a - b)
      .map(([d, n]) => ({
        label:
          d === 1 ? "dùng trực tiếp" : d === LAST_STEP ? `cách ${d} bước${deeper ? " trở lên" : ""}` : `cách ${d} bước`,
        n,
        color: "var(--color-pencil)",
        opacity: 1 - (d - 1) * 0.17,
      })),
    { label: "route bị ảnh hưởng", n: r.affectedRoutes.length, color: "var(--color-ink)", opacity: 1 },
  ];
  const per = Math.max(1, Math.ceil(Math.max(...columns.map((c) => c.n)) / MAX_DOTS));
  return (
    <section data-tour="spread" aria-label="Thay đổi lan tới đâu" className="panel p-5">
      <h2 className="text-lg leading-7 font-bold">
        {r.changedSymbols.length} symbol đổi trong {r.changedFiles.length} file,{" "}
        {r.impactFindings.length
          ? `lan tới ${r.impactFindings.length} chỗ khác và ${r.affectedRoutes.length} route`
          : "không lan tới chỗ nào khác"}
      </h2>
      <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:flex lg:gap-3">
        {columns.map((c) => (
          <li
            key={c.label}
            className="min-w-0 flex-1 rounded-xl border-[1.5px] border-l-[5px] border-ink/20 bg-paper/50 px-3.5 py-3"
            style={{ borderLeftColor: c.color }}
          >
            <div>
              <p className="text-[12.5px] leading-5 text-muted">{c.label}</p>
              <p className="font-mono text-[26px] leading-9 font-bold tracking-tight">{c.n}</p>
            </div>
            <div aria-hidden className="mt-1.5 flex flex-wrap content-start gap-[3px]" style={{ opacity: c.opacity }}>
              {Array.from({ length: Math.ceil(c.n / per) }, (_, i) => (
                <span key={i} className="size-[7px] rounded-[2px]" style={{ background: c.color }} />
              ))}
            </div>
          </li>
        ))}
      </ol>
      {per > 1 && <p className="mt-3 text-[12.5px] text-muted">Mỗi ô vuông là {per} mục.</p>}
    </section>
  );
}
