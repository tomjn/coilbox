/**
 * {@link buildLand} off the main thread. Where there is no `Worker`, which is
 * the test runner, it runs here.
 */
import { workerJobs } from "@/lib/workerJobs";
import { type BuiltLand, buildLand, type LandRequest } from "./generatedLand";

const send = workerJobs(
  () =>
    new Worker(new URL("./generatedLand.worker.ts", import.meta.url), {
      type: "module",
    }),
);

export function buildLandOffThread(job: LandRequest): Promise<BuiltLand> {
  if (typeof Worker === "undefined") {
    return Promise.resolve().then(() => buildLand(job));
  }
  return send(job);
}
