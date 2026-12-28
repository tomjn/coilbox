import { workerJobs } from "@/lib/workerJobs";
import type { ConquestChallengeSettings } from "./challenge";
import type { ForestPlantInput } from "./galaxy3d/forest3d/plant";
import type { LandmarkModelInput } from "./galaxy3d/landmarks/models";
import type { TerrainPixels } from "./galaxy3d/terrainLoad";
import type { GenerateOptions } from "./generate";
import type { TraceInput } from "./handmade/trace";
import {
  eachTypedArray,
  type LandJob,
  type LandJobResults,
  type LandPreview,
  runLandJob,
} from "./landJob";
import type { RegenerateEnv } from "./mapStyle";
import type { GalaxyDoc } from "./model";
import { generatedLandKey } from "./territories";

/**
 * Map generation off the main thread. Each call posts a job to a worker and
 * resolves with its result, so the page keeps drawing while land is built. A
 * worker does one job at a time, in the order they came.
 * Where there is no `Worker`, which is the test runner, the job runs here.
 */

/** One worker, made when it is first needed, and the jobs it was given. */
function newLane() {
  return workerJobs(
    () =>
      new Worker(new URL("./landJob.worker.ts", import.meta.url), {
        type: "module",
      }),
  );
}

const landLane = newLane();
/**
 * Traces have a worker of their own. Operations plants the forests of maps it
 * has no picture of in the background, which was seen to hold the worker for
 * over 30 seconds, and a hand-made map somebody opens must not wait for that.
 */
const traceLane = newLane();
/** Landmarks too, for the same reason: every map somebody opens waits for them. */
const landmarkLane = newLane();

/**
 * Take the typed arrays in a job's result out of key enumeration. A result
 * goes to a component as a prop, and React's development build walks changed
 * props key by key for its performance timeline. A typed array is walked one
 * element at a time, which for a map's pixels is seconds on the main thread.
 * Every reader reaches the arrays by name, which this leaves alone.
 */
function hideTypedArrays<T>(result: T): T {
  eachTypedArray(result, (holder, key, array) => {
    Object.defineProperty(holder, key, { value: array, enumerable: false });
  });
  return result;
}

function run<K extends LandJob["kind"]>(
  job: Extract<LandJob, { kind: K }>,
  lane = landLane,
): Promise<LandJobResults[K]> {
  const done =
    typeof Worker === "undefined"
      ? Promise.resolve().then(() => runLandJob(job) as LandJobResults[K])
      : lane<LandJobResults[K]>(job);
  return done.then(hideTypedArrays);
}

/** {@link generateMap}, off the main thread. */
export const generateMapOffThread = (opts: GenerateOptions) =>
  run({ kind: "map", opts });

/** A map for the setup form to show, with the picture of its land. */
export const landPreviewOffThread = (
  opts: GenerateOptions,
): Promise<LandPreview> => run({ kind: "preview", opts });

/** {@link regenerateGalaxy}, off the main thread. */
export const regenerateOffThread = (
  galaxy: GalaxyDoc,
  env: RegenerateEnv,
  seed: number,
) => run({ kind: "regenerate", galaxy, env, seed });

/** {@link galaxyFromChallenge}, off the main thread. */
export const challengeGalaxyOffThread = (
  settings: ConquestChallengeSettings,
  env: Pick<GenerateOptions, "maps" | "names">,
  id: string,
) => run({ kind: "challenge", settings, env, id });

/** {@link plantMapForest}, off the main thread. */
export const plantForestOffThread = (input: ForestPlantInput) =>
  run({ kind: "forest", input });

/** {@link buildLandmarkModels}, off the main thread. */
export const landmarkModelsOffThread = (input: LandmarkModelInput) =>
  run({ kind: "landmarks", input }, landmarkLane);

/** {@link traceWithinLimit}, off the main thread. */
export const traceOffThread = (input: TraceInput) =>
  run({ kind: "trace", input }, traceLane);

let lastPixels:
  | { key: string; pixels: Promise<TerrainPixels | undefined> }
  | undefined;

/**
 * {@link generatedTerrainPixels}, off the main thread. Undefined for a
 * document whose land is not generated. The last answer is kept, so a page
 * that asks again for the same land, as it does when the document is loaded a
 * second time, gets the same object and does not rebuild its scene.
 */
export function terrainPixelsOffThread(
  doc: GalaxyDoc,
): Promise<TerrainPixels | undefined> {
  const key = generatedLandKey(doc);
  if (key === null) return Promise.resolve(undefined);
  if (lastPixels?.key !== key) {
    const pixels = run({ kind: "pixels", doc });
    lastPixels = { key, pixels };
    // A failure is not kept, so the next ask tries again.
    pixels.catch(() => {
      if (lastPixels?.pixels === pixels) lastPixels = undefined;
    });
  }
  return lastPixels.pixels;
}
