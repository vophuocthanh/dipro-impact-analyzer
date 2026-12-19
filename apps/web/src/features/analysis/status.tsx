import type { AnalysisStatus } from "@dipro/domain";
import { STATUS_LABEL } from "@/lib/format";

const TONE: Record<AnalysisStatus, string> = {
  pending: "text-muted",
  running: "text-ink",
  completed: "text-ok",
  failed: "text-pencil",
  cancelled: "text-muted",
  interrupted: "text-pencil",
};

/** Text, not a colour-only chip: status stays readable without colour. */
export function StatusText({ status }: { status: AnalysisStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-medium ${TONE[status]}`}>
      <span aria-hidden className={`size-1.5 rounded-full bg-current ${status === "running" ? "animate-pulse" : ""}`} />
      {STATUS_LABEL[status]}
    </span>
  );
}
