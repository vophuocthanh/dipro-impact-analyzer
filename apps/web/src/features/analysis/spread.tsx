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
    <section aria-label="Thay đổi lan tới đâu" className="panel p-5">
      <h2 className="text-lg leading-7 font-semibold">
        {r.changedSymbols.length} symbol đổi trong {r.changedFiles.length} file,{" "}
        {r.impactFindings.length
          ? `lan tới ${r.impactFindings.length} chỗ khác và ${r.affectedRoutes.length} route`
          : "không lan tới chỗ nào khác"}
      </h2>
      <ol className="mt-5 flex flex-col gap-3 md:flex-row md:gap-5">
        {columns.map((c) => (
          <li
            key={c.label}
            className="grid flex-1 grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 border-t-2 border-ink pt-2 md:block"
          >
            <div>
              <p className="text-2xl leading-8 font-semibold tracking-tight">{c.n}</p>
              <p className="text-[13px] leading-5 text-muted">{c.label}</p>
            </div>
            <div
              aria-hidden
              className="mt-2 flex flex-wrap content-start gap-[3px] md:mt-3"
              style={{ opacity: c.opacity }}
            >
              {Array.from({ length: Math.ceil(c.n / per) }, (_, i) => (
                <span key={i} className="size-[7px]" style={{ background: c.color }} />
              ))}
            </div>
          </li>
        ))}
      </ol>
      {per > 1 && <p className="mt-3 text-[12.5px] text-muted">Mỗi ô vuông là {per} mục.</p>}
    </section>
  );
}
