// @vitest-environment happy-dom
/** Each source of the land says that it is still reading in the same render as what it reads has
 *  changed (issue #7426). Compile writes what the rules of Automatic features make of it. */
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  const waits: (() => void)[] = [];
  return {
    waits,
    /** Answers with `value` once the test lets it. */
    later: <T,>(value: T) =>
      new Promise<T>((resolve) => {
        waits.push(() => resolve(value));
      }),
  };
});
vi.mock("./bindings", () => ({
  mcConvertHeightmap: () => m.later({ path: "/m/made.png", stamp: "1" }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map(() => null),
  }),
  mcImageGrid: () => m.later({ file: "grid" }),
  mcReadPatchHeights: () => m.later({ file: "patch", columns: 2, rows: 2 }),
  mcProjectTiles: () => m.later({ sets: [] }),
}));
vi.mock("./imageCache", async () => ({
  getImageInfo: () => m.later({ width: 129, height: 129 }),
  getHeightWords: async () => ({
    ...{ width: 129, height: 129, words: new Uint16Array(129 * 129) },
  }),
  invalidateImage: (await import("./imageFiles")).imageMoved,
}));

const { useHeightSource } = await import("./heightSource");
const { imageMoved } = await import("./imageFiles");
const { useImageMetalGrid } = await import("./metalGrid");
const { useSourceHeights } = await import("./sourceHeights");
const { usePatchHeights } = await import("./usePatchHeights");
const { useProjectTiles } = await import("./useProjectTiles");
const { usePictures } = await import("./useReadPictures");
const { useTileGround } = await import("./useTileGround");

beforeEach(() => {
  m.waits.length = 0;
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
});
/** Lets all that is asked for be answered. */
const answer = () =>
  act(async () => {
    for (const go of m.waits.splice(0)) go();
  });

/** Runs a hook and answers whether it is reading now, and after its props change. */
function reads<P>(use: (props: P) => { reading?: boolean }, initialProps: P) {
  const hook = renderHook(use, { initialProps });
  const reading = () => hook.result.current.reading === true;
  const done = async () => {
    await waitFor(async () => {
      await answer();
      expect(reading()).toBe(false);
    });
  };
  return { reading, done, rerender: hook.rerender };
}

it("the heightmap, when its file, the range or No clamp changes", async () => {
  const first = { low: "0", high: "400", noclamp: false };
  const { reading, done, rerender } = reads(
    ({ low, high, noclamp }: typeof first) =>
      useSourceHeights("/m/h.png", low, high, {
        ...{ worldWidth: 1024, worldHeight: 1024, noclamp },
      }),
    first,
  );
  expect(reading()).toBe(true);
  await done();
  for (const next of [
    { ...first, low: "10" },
    { ...first, low: "10", high: "300" },
    { ...first, low: "10", high: "300", noclamp: true },
  ]) {
    rerender(next);
    expect(reading()).toBe(true);
    await done();
  }
  act(() => imageMoved("/m/h.png"));
  expect(reading()).toBe(true);
  await done();
});

it("a heightmap that is converted, and one that is looked at again", async () => {
  const { reading, done, rerender } = reads(
    ({ side, version }: { side: number; version: number }) =>
      useHeightSource(
        ...(["/m/h.r16", { width: side, height: side }, "nearest"] as const),
        ...(["/m", version, () => {}] as const),
      ),
    { side: 1024, version: 0 },
  );
  expect(reading()).toBe(true);
  await done();
  rerender({ side: 1024, version: 1 });
  expect(reading()).toBe(true);
  await done();
  rerender({ side: 2048, version: 1 });
  expect(reading()).toBe(true);
  await done();
});

it("the metal map, when its file changes, and not where there is none", async () => {
  const { reading, done } = reads(
    () => useImageMetalGrid("/m/metal.png", 2, 4),
    undefined,
  );
  expect(reading()).toBe(true);
  await done();
  act(() => imageMoved("/m/metal.png"));
  expect(reading()).toBe(true);
  await done();
  const none = reads(() => useImageMetalGrid(undefined, 2, 4), undefined);
  expect(none.reading()).toBe(false);
});

it("the pictures and the heightmaps of patches", async () => {
  const pictures = reads(
    ({ revision }: { revision: string }) =>
      usePictures({
        ...{ folder: "/m", paths: PATHS, revision },
        read: async () => m.later({}),
      }),
    { revision: "1" },
  );
  expect(pictures.reading()).toBe(true);
  await pictures.done();
  pictures.rerender({ revision: "2" });
  expect(pictures.reading()).toBe(true);
  await pictures.done();

  const heights = reads(
    ({ revision }: { revision: string }) =>
      usePatchHeights({
        ...{ folder: "/m", revision, patches: PATCHES, ground: null },
        pictures: new Map(),
      }),
    { revision: "1" },
  );
  expect(heights.reading()).toBe(true);
  await heights.done();
  heights.rerender({ revision: "2" });
  expect(heights.reading()).toBe(true);
  await heights.done();
});
const PATHS = ["a.png"];
const PATCHES = [
  {
    ...{ id: "p", name: "p", picture: "a.png", heights: "h.png" },
    ...{ x: 0, z: 0, sizeX: 64, sizeZ: 64, angle: 0, blend: 0 },
  },
];

it("the terrain tiles, until each is loaded or known to be broken", async () => {
  const one = { id: "1", set: "s", tile: "t", x: 0, z: 0, height: 0 };
  const lists = [[], [one], [one, { ...one, id: "2" }]];
  const { reading, done, rerender } = reads(
    ({ nth, revision }: { nth: number; revision: string }) => {
      const library = useProjectTiles("/m", revision);
      return useTileGround({
        ...{ folder: "/m", tiles: lists[nth], library, blend: 0 },
        ...{ author: null, worldWidth: 1024, worldHeight: 1024 },
      });
    },
    { nth: 1, revision: "1" },
  );
  expect(reading()).toBe(true);
  await done();
  rerender({ nth: 2, revision: "1" });
  expect(reading()).toBe(true);
  await done();
  rerender({ nth: 2, revision: "2" });
  expect(reading()).toBe(true);
  await done();
  rerender({ nth: 0, revision: "2" });
  expect(reading()).toBe(false);
});
