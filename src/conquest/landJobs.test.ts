import { afterEach, describe, expect, it, vi } from "vitest";
import type { LandmarkModelInput } from "./galaxy3d/landmarks/models";
import type { GenerateOptions } from "./generate";
import { traceProvinces } from "./handmade/trace";
import {
  generateMapOffThread,
  landPreviewOffThread,
  terrainPixelsOffThread,
  traceOffThread,
} from "./landJobs";
import { generateMap } from "./mapStyle";

const maps = Array.from({ length: 12 }, (_, i) => ({
  name: `Map ${i}`,
  width: 4 + i,
  height: 4 + i,
}));

const base: GenerateOptions = {
  seed: 7,
  game: { shortname: "TG" },
  maps,
  nodeCount: 18,
  factionCount: 2,
  skin: "territories",
  layout: "random",
  id: "preview",
  title: "TG Conquest",
};

/** The keys a `for...in` walk of the tree reaches that hold a typed array. */
function enumerableArrays(value: unknown, path = ""): string[] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    ArrayBuffer.isView(child)
      ? [`${path}${key}`]
      : enumerableArrays(child, `${path}${key}.`),
  );
}

describe("map generation off the main thread", () => {
  it("builds the map the generator builds", async () => {
    const now = "2026-01-01T00:00:00.000Z";
    const doc = await generateMapOffThread(base);
    expect({ ...doc, createdAt: now, updatedAt: now }).toEqual(
      generateMap(base, now),
    );
  });

  it("gives a land preview a picture that follows the planet", async () => {
    const desert = await landPreviewOffThread({ ...base, planet: "desert" });
    const ice = await landPreviewOffThread({ ...base, planet: "ice" });
    expect(desert.picture?.image).toHaveLength(512 * 512 * 4);
    expect(desert.picture?.image).not.toEqual(ice.picture?.image);
  });

  it("gives a galaxy preview no picture", async () => {
    const galaxy = await landPreviewOffThread({ ...base, skin: "galaxy" });
    expect(galaxy.picture).toBeNull();
  });

  // React's development build walks a changed prop key by key, and a typed
  // array it can see is walked one element at a time.
  // The pixels include the display erosion, which is part of their cost.
  it("keeps every typed array out of key enumeration", {
    timeout: 30_000,
  }, async () => {
    const preview = await landPreviewOffThread(base);
    expect(enumerableArrays(preview)).toEqual([]);

    const pixels = await terrainPixelsOffThread(generateMap(base));
    expect(enumerableArrays(pixels)).toEqual([]);
    expect(pixels?.height?.data).toHaveLength(512 * 512);
    expect(pixels?.extension?.image.data.length).toBeGreaterThan(0);
  });

  it("answers the same land with the same pixels", {
    timeout: 30_000,
  }, async () => {
    const doc = generateMap(base);
    const first = await terrainPixelsOffThread(doc);
    // The same document read a second time is a new object.
    const again = await terrainPixelsOffThread(structuredClone(doc));
    expect(again).toBe(first);
    const other = await terrainPixelsOffThread(
      generateMap({ ...base, planet: "ice" }),
    );
    expect(other).not.toBe(first);
  });

  it("traces a province image as the tracer does", async () => {
    const data = new Uint8ClampedArray(8 * 4 * 4);
    for (let i = 0; i < 8 * 4; i++) {
      data.set([i % 8 < 4 ? 255 : 0, 0, 9, 255], i * 4);
    }
    const input = {
      image: { data, width: 8, height: 4 },
      colors: ["#ff0009", "#000009"],
    };
    expect(await traceOffThread(input)).toEqual(traceProvinces(input));
  });

  it("has no pixels for a map with no generated land", async () => {
    expect(
      await terrainPixelsOffThread(generateMap({ ...base, skin: "galaxy" })),
    ).toBeUndefined();
  });
});

describe("a job while land is being built", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("does not hold up a trace or the landmarks", async () => {
    // A worker that never answers a land job, and answers a trace at once when
    // it has nothing before it.
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      private busy = false;
      postMessage({ id, job }: { id: number; job: { kind: string } }) {
        if (job.kind === "map") this.busy = true;
        if (!this.busy) this.onmessage?.({ data: { id, result: null } });
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    vi.resetModules();
    const jobs = await import("./landJobs");
    void jobs.generateMapOffThread(base);
    const image = { data: new Uint8ClampedArray(4), width: 1, height: 1 };
    const inTime = (job: Promise<unknown>) =>
      Promise.race([
        job,
        new Promise((resolve) => setTimeout(() => resolve("waited"), 200)),
      ]);
    expect(await inTime(jobs.traceOffThread({ image, colors: [] }))).toBeNull();
    expect(
      await inTime(jobs.landmarkModelsOffThread({} as LandmarkModelInput)),
    ).toBeNull();
  });

  it("fails when no worker can be made, and works once one can", async () => {
    let broken = true;
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor() {
        if (broken) throw new Error("no worker");
      }
      postMessage({ id }: { id: number }) {
        this.onmessage?.({ data: { id, result: null } });
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    vi.resetModules();
    const jobs = await import("./landJobs");
    const input = {} as LandmarkModelInput;
    await expect(jobs.landmarkModelsOffThread(input)).rejects.toThrow(
      "no worker",
    );
    broken = false;
    expect(await jobs.landmarkModelsOffThread(input)).toBeNull();
  });
});
