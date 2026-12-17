/**
 * {@link buildLand} off the main thread. Where there is no `Worker`, which is
 * the test runner, it runs here.
 */
import { type BuiltLand, buildLand, type LandRequest } from "./generatedLand";

interface Waiting {
  resolve: (result: BuiltLand) => void;
  reject: (err: Error) => void;
}

let worker: Worker | undefined;
let lastId = 0;
const waiting = new Map<number, Waiting>();

function landWorker(): Worker {
  if (worker) return worker;
  const made = new Worker(
    new URL("./generatedLand.worker.ts", import.meta.url),
    { type: "module" },
  );
  made.onmessage = (
    event: MessageEvent<{ id: number; result?: BuiltLand; error?: string }>,
  ) => {
    const { id, result, error } = event.data;
    const job = waiting.get(id);
    if (!job) return;
    waiting.delete(id);
    if (result) job.resolve(result);
    else job.reject(new Error(error));
  };
  // The worker itself failed, so nothing it was asked for will come back.
  made.onerror = (event) => {
    const err = new Error(event.message || "the map worker stopped");
    for (const job of waiting.values()) job.reject(err);
    waiting.clear();
    made.terminate();
    worker = undefined;
  };
  worker = made;
  return made;
}

export function buildLandOffThread(job: LandRequest): Promise<BuiltLand> {
  if (typeof Worker === "undefined") {
    return Promise.resolve().then(() => buildLand(job));
  }
  return new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    landWorker().postMessage({ id, job });
  });
}
