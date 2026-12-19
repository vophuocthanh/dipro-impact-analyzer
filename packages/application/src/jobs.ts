import type { JobRunnerPort } from "./ports.ts";

type Job = { id: string; run: (signal: AbortSignal) => Promise<void>; controller: AbortController };

/** In-process FIFO runner with bounded concurrency. Jobs do not survive a restart (runs become `interrupted`). */
export class InProcessJobRunner implements JobRunnerPort {
  private readonly queue: Job[] = [];
  private readonly running = new Map<string, Job>();
  private readonly concurrency: number;
  /** Resolves when nothing is queued or running (tests, graceful shutdown). */
  private idleWaiters: (() => void)[] = [];

  constructor(concurrency = 1) {
    this.concurrency = Math.max(1, concurrency);
  }

  enqueue(id: string, run: Job["run"]): void {
    this.queue.push({ id, run, controller: new AbortController() });
    this.pump();
  }

  cancel(id: string): boolean {
    const i = this.queue.findIndex((j) => j.id === id);
    if (i >= 0) {
      const [job] = this.queue.splice(i, 1);
      job!.controller.abort();
      // A queued job still runs its own body so it can record `cancelled`; its signal is already aborted.
      void job!.run(job!.controller.signal).catch(() => undefined);
      return true;
    }
    const job = this.running.get(id);
    job?.controller.abort();
    return !!job;
  }

  position(id: string): number | null {
    if (this.running.has(id)) return 0;
    const i = this.queue.findIndex((j) => j.id === id);
    return i < 0 ? null : i + 1;
  }

  queued(): number {
    return this.queue.length;
  }

  idle(): Promise<void> {
    return this.running.size || this.queue.length ? new Promise((r) => this.idleWaiters.push(r)) : Promise.resolve();
  }

  private pump(): void {
    while (this.running.size < this.concurrency && this.queue.length) {
      const job = this.queue.shift()!;
      this.running.set(job.id, job);
      void job
        .run(job.controller.signal)
        .catch(() => undefined) // the job records its own failure
        .finally(() => {
          this.running.delete(job.id);
          this.pump();
          if (!this.running.size && !this.queue.length) for (const w of this.idleWaiters.splice(0)) w();
        });
    }
  }
}
