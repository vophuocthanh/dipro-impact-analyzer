// Runs one engine operation off the main thread: indexing is synchronous and would block the HTTP server.
import { parentPort, workerData } from "node:worker_threads";
import { analyze, loadGraph, reindex } from "@dipro/analysis-engine";
import type { WorkerRequest } from "./engine-adapter.ts";

const { req, cancelFlag } = workerData as { req: WorkerRequest; cancelFlag: Int32Array };
const post = (m: unknown) => parentPort!.postMessage(m);

try {
  const value =
    req.op === "analyze"
      ? await analyze({ ...req.input, cancelFlag, onProgress: (stage) => post({ type: "progress", stage }) })
      : req.op === "graph"
        ? await loadGraph(req.input)
        : await reindex(req.input);
  post({ type: "done", value });
} catch (e) {
  post({
    type: "error",
    name: e instanceof Error ? e.name : "Error",
    message: e instanceof Error ? e.message : String(e),
  });
}
