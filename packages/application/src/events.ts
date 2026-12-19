import type { AnalysisEvent } from "@dipro/domain";

export type { AnalysisEvent };

/** In-process pub/sub of analysis progress (SSE source). Single process by design (ADR-006). */
export class AnalysisEvents {
  private readonly subs = new Map<string, Set<(e: AnalysisEvent) => void>>();

  publish(id: string, e: AnalysisEvent): void {
    for (const fn of this.subs.get(id) ?? []) fn(e);
  }

  subscribe(id: string, fn: (e: AnalysisEvent) => void): () => void {
    const set = this.subs.get(id) ?? new Set();
    set.add(fn);
    this.subs.set(id, set);
    return () => {
      set.delete(fn);
      if (!set.size) this.subs.delete(id);
    };
  }
}
