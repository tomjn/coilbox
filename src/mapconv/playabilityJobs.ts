import { type Decks, type DecksJob, decks } from "./decks";
import { type SpotJob, spotFaults } from "./extractorSpots";
import { type FeatureJob, featuresOf, type MadeFeatures } from "./featureRules";
import {
  cutOffStarts,
  measurePlayability,
  type Playability,
  type PlayabilityJob,
  type ReachJob,
} from "./playability";
import { type ShoreJob, shoreNear } from "./shore";
import {
  type CompareJob,
  type Comparison,
  compareStarts,
} from "./startComparison";
import {
  paintTerrain,
  type TerrainJob,
  type TerrainPicture,
} from "./terrainLayers";
import { type Weathered, type WeatherJob, weather } from "./weather";

/**
 * One job on a worker of its own, because a large map is seconds of
 * arithmetic. Where there is no `Worker`, which is the test runner, it runs
 * here. The signal stops the worker, so a page that moves on to another map or
 * game does not wait for the last one.
 */
function offThread<J, R>(
  job: J,
  here: (job: J) => R,
  start: () => Worker,
  signal?: AbortSignal,
): Promise<R> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("measuring stopped", "AbortError"));
  }
  if (typeof Worker === "undefined") {
    return Promise.resolve().then(() => here(job));
  }
  return new Promise((resolve, reject) => {
    const worker = start();
    const stop = () => {
      worker.terminate();
      reject(new DOMException("measuring stopped", "AbortError"));
    };
    signal?.addEventListener("abort", stop, { once: true });
    worker.onmessage = (
      event: MessageEvent<{ result?: R; error?: string }>,
    ) => {
      signal?.removeEventListener("abort", stop);
      worker.terminate();
      const { result, error } = event.data;
      if (result) resolve(result);
      else reject(new Error(error ?? "the measuring worker failed"));
    };
    worker.onerror = (event) => {
      signal?.removeEventListener("abort", stop);
      worker.terminate();
      reject(new Error(event.message || "the measuring worker stopped"));
    };
    worker.postMessage(job);
  });
}

/** {@link measurePlayability} off the main thread. */
export function measureOffThread(
  job: PlayabilityJob,
  signal?: AbortSignal,
): Promise<Playability> {
  return offThread(
    job,
    measurePlayability,
    () =>
      new Worker(new URL("./playability.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link paintTerrain} off the main thread. */
export function paintOffThread(
  job: TerrainJob,
  signal?: AbortSignal,
): Promise<TerrainPicture> {
  return offThread(
    job,
    paintTerrain,
    () =>
      new Worker(new URL("./terrainLayers.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link spotFaults} off the main thread. */
export function spotFaultsOffThread(
  job: SpotJob,
  signal?: AbortSignal,
): Promise<ReturnType<typeof spotFaults>> {
  return offThread(
    job,
    spotFaults,
    () =>
      new Worker(new URL("./extractorSpots.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link cutOffStarts} off the main thread. */
export function reachOffThread(
  job: ReachJob,
  signal?: AbortSignal,
): Promise<ReturnType<typeof cutOffStarts>> {
  return offThread(
    job,
    cutOffStarts,
    () =>
      new Worker(new URL("./reach.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link compareStarts} off the main thread. */
export function compareOffThread(
  job: CompareJob,
  signal?: AbortSignal,
): Promise<Comparison> {
  return offThread(
    job,
    compareStarts,
    () =>
      new Worker(new URL("./startComparison.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link shoreNear} off the main thread. */
export function shoreOffThread(
  job: ShoreJob,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  return offThread(
    job,
    shoreNear,
    () =>
      new Worker(new URL("./shore.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link weather} off the main thread. */
export function weatherOffThread(
  job: WeatherJob,
  signal?: AbortSignal,
): Promise<Weathered> {
  return offThread(
    job,
    weather,
    () =>
      new Worker(new URL("./weather.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link decks} off the main thread. */
export function decksOffThread(
  job: DecksJob,
  signal?: AbortSignal,
): Promise<Decks> {
  return offThread(
    job,
    decks,
    () =>
      new Worker(new URL("./decks.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}

/** {@link featuresOf} off the main thread. */
export function featuresOffThread(
  job: FeatureJob,
  signal?: AbortSignal,
): Promise<MadeFeatures> {
  return offThread(
    job,
    featuresOf,
    () =>
      new Worker(new URL("./featureRules.worker.ts", import.meta.url), {
        type: "module",
      }),
    signal,
  );
}
