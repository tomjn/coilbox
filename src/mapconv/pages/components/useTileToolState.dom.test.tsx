// @vitest-environment happy-dom
/**
 * The place an author marks for the tray, and what choosing and placing a tile there does
 * (issue #6446), and the height it gets (issue #6654). The 3D view's gestures have tests of
 * their own.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { TileEdges, TileInfo } from "../../bindings";
import { emptyMapDoc, type MapDoc, type PlacedTile } from "../../mapDoc";
import type { Symmetry } from "../../symmetry";
import type { CutMap } from "../../tileCut";
import { sides, wayOf } from "../../tileTurn";
import type { ProjectTiles } from "../../useProjectTiles";
import type { TileEditing } from "./useTileEditing";
import type { GroundLines, LooseTile, OutlinedTile } from "./useTileLayer";
import { useTileToolState } from "./useTileToolState";

const seen = vi.hoisted(() => ({
  editing: null as unknown,
  loose: [] as unknown[],
  marks: [] as unknown[],
  outlined: [] as unknown[],
  /** What the view of a tile waits for. */
  loading: Promise.resolve(),
}));
const edges = vi.hoisted(() => new Map<string, unknown>());
/** The edges that have been asked for and have come. */
const read = vi.hoisted(() => new Map<string, unknown>());
/** Called with each change to the document, also once the hook is gone. */
const changed = vi.hoisted(() => vi.fn());
/** What the copying of an installed tile waits for. */
const copying = vi.hoisted(() => ({ until: Promise.resolve() }));

vi.mock("./useTileEditing", () => ({
  useTileEditing: (opts: unknown) => {
    seen.editing = opts;
  },
}));
vi.mock("./useTileLayer", () => ({
  useTileLayer: (opts: { marks: unknown[]; outlined: unknown[] }) => {
    seen.marks = opts.marks;
    seen.outlined = opts.outlined;
    return {
      loose: (tiles: unknown[]) => {
        seen.loose = tiles;
      },
    };
  },
}));
vi.mock("./useTileSets", () => ({
  useTileSets: () => ({
    installed: { sets: [], error: null, refresh: async () => {} },
    maker: {},
  }),
}));
vi.mock("../../tilePictures", () => ({
  tileView: async () => {
    await seen.loading;
    return { relief: { words: new Uint16Array(4), columns: 2 } };
  },
  turnedView: (view: object, way: object) => ({ ...view, way }),
  tileEdges: async ({ tile }: { tile: TileInfo }) => {
    const own = await edges.get(tile.id);
    read.set(tile.id, own);
    return own;
  },
  readTileEdges: ({ tile }: { tile: TileInfo }) => read.get(tile.id),
  shareView: () => {},
}));

vi.mock("../../bindings", async (original) => ({
  ...(await original<typeof import("../../bindings")>()),
  mcCopyTile: async ({ tile }: { tile: string }) => {
    await copying.until;
    return { set: "demo", tile: tiles.get(tile), markPictures: {} };
  },
}));

const editing = () => seen.editing as TileEditing;
const loose = () => seen.loose as LooseTile[];
const lines = () => (seen.marks as GroundLines[]).flatMap((one) => one.lines);

const info = (id: string): TileInfo =>
  ({
    ...{ id, name: id, world: "Demo", sizeX: 128, sizeZ: 128 },
    ...{ baseHeight: 0, lowest: 0, highest: 100, features: [] },
  }) as unknown as TileInfo;
const tiles = new Map(["flat", "slope"].map((id) => [id, info(id)]));

/** A tile of one square at `height` for each place from its west side. */
const edgesOf = (height: (x: number) => number): TileEdges => ({
  sizeX: 128,
  sizeZ: 128,
  heights: [0, 1, 2, 3].flatMap((side) =>
    Array.from({ length: 17 }, (_, n) => {
      const at = side === 0 ? 0 : side === 1 ? 128 : n * 8;
      return [height(at), height(at)];
    }).flat(),
  ),
  colours: Array(4 * 8 * 3).fill(100),
});

const placed = (id: string, x: number, height = 64): PlacedTile => ({
  ...{ id, set: "demo", tile: "flat", x, z: 0, height },
  ...{ sizeX: 128, sizeZ: 128 },
});
const library = {
  ready: true,
  version: 1,
  find: (_: string, id: string) => {
    const tile = tiles.get(id);
    return tile && { tile, markPictures: {} };
  },
  sizeOf: (tile: PlacedTile) => sides({ sizeX: 128, sizeZ: 128 }, wayOf(tile)),
  nameOf: (set: string, tile: string) => ({ set, tile }),
  setOf: () => ({ name: "Demo", settings: null }),
  faultOf: () => null,
  all: [],
  add: () => {},
} as unknown as ProjectTiles;
const ground = { step: 1, viewOf: () => undefined, faults: [] };

async function mount(start: PlacedTile[], symmetry: Symmetry = "none") {
  const hook = renderHook(() => {
    const [doc, setDoc] = useState<MapDoc>({ ...emptyMapDoc(), tiles: start });
    const [steps, setSteps] = useState(0);
    const tool = useTileToolState({
      ...{ active: true, handle: null, groundAt: null, folder: "/map" },
      ...{ worldWidth: 1024, worldHeight: 1024, symmetry, doc, library },
      ...{ ground, whyNot: null, match: () => {}, unread: null },
      cutMap: () => ({}) as CutMap,
      change: (next) => {
        changed();
        setDoc(next);
        setSteps((steps) => steps + 1);
        return next;
      },
    });
    return { tool, doc, steps, setDoc };
  });
  await act(async () => {});
  return hook;
}

/** A promise, and what settles it. */
function later<T>() {
  let settle = (_: T) => {};
  let fail = (_: Error) => {};
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

const run = (change: () => void) => act(async () => change());

beforeEach(() => {
  changed.mockClear();
  read.clear();
  edges.set(
    "flat",
    edgesOf(() => 0),
  );
  edges.set(
    "slope",
    edgesOf((x) => x / 2),
  );
});
afterEach(() => {
  cleanup();
  seen.loose = [];
  seen.loading = Promise.resolve();
  copying.until = Promise.resolve();
});

const slope = { own: true, set: "demo", tile: tiles.get("slope") as TileInfo };
const HALF = { turn: 2, mirror: false };

it("marks an empty square until it is chosen again, and no square with a tile", async () => {
  const { result } = await mount([placed("t1", 0)]);
  await run(() => editing().onMark({ x: 200, z: 10 }));
  expect(result.current.tool.opening).toMatchObject({ column: 1, row: 0 });
  expect(result.current.tool.opening?.isEmpty(0)).toBe(false);
  expect(result.current.tool.opening?.isEmpty(1)).toBe(true);
  expect(lines()).not.toEqual([]);
  expect(lines()).toHaveLength(4);
  await run(() => editing().onMark({ x: 10, z: 10 }));
  expect(result.current.tool.opening).toMatchObject({ column: 1, row: 0 });
  await run(() => editing().onMark({ x: 130, z: 100 }));
  expect(result.current.tool.opening).toBeNull();
  await run(() => editing().onMark({ x: 200, z: 10 }));
  await run(() => editing().onEscape());
  expect(result.current.tool.opening).toBeNull();
});

it("marks nothing while a piece is chosen to cut", async () => {
  const { result } = await mount([]);
  await run(() => editing().onMark({ x: 200, z: 10 }));
  await run(() => result.current.tool.cut.setOn(true));
  expect(result.current.tool.opening).toBeNull();
  expect(editing().active).toBe(false);
});

it("takes what Fill put down for empty", async () => {
  const { result } = await mount([{ ...placed("t1", 0), fill: true }]);
  await run(() => editing().onMark({ x: 10, z: 10 }));
  expect(result.current.tool.opening).toMatchObject({ column: 0, row: 0 });
});

it("shows a chosen tile turned where it fits, and a click there places it so", async () => {
  // The slope goes up to the east, so it joins this one only once it is turned.
  const { result } = await mount([placed("t1", 0)]);
  await run(() => editing().onMark({ x: 200, z: 10 }));
  await run(() => result.current.tool.choose(slope, HALF));
  expect(loose()).toMatchObject([{ x: 128, z: 0, view: { way: HALF } }]);

  // It follows the pointer, and goes back on the marked square and off the map.
  await run(() => editing().onHover({ x: 600, z: 600 }));
  expect(loose()).toMatchObject([{ x: 512, z: 512, view: { way: HALF } }]);
  await run(() => editing().onHover(null));
  expect(loose()).toMatchObject([{ x: 128, z: 0 }]);

  await run(() => editing().onPlace({ x: 250, z: 120 }));
  const { doc, tool } = result.current;
  expect(doc.tiles?.at(-1)).toMatchObject({ x: 128, z: 0, turn: 2 });
  expect(tool.opening).toBeNull();
  expect(lines()).toEqual([]);
});

it("shows it once it is loaded", async () => {
  let loaded = () => {};
  seen.loading = new Promise((resolve) => {
    loaded = resolve;
  });
  const { result } = await mount([placed("t1", 0)]);
  await run(() => editing().onMark({ x: 200, z: 10 }));
  await run(() => result.current.tool.choose(slope));
  await run(() => editing().onHover({ x: 600, z: 600 }));
  await run(() => editing().onHover(null));
  expect(loose()).toEqual([]);
  await run(() => loaded());
  expect(loose()).toMatchObject([{ x: 128, z: 0 }]);
});

it("keeps a tile at the mark while it is turned", async () => {
  const { result } = await mount([placed("t1", 0)]);
  await run(() => editing().onMark({ x: 200, z: 10 }));
  await run(() => result.current.tool.choose(slope));
  await run(() => result.current.tool.turnChosen({ turn: 1, mirror: false }));
  expect(loose()).toMatchObject([{ x: 128, z: 0, view: { way: { turn: 1 } } }]);
});

it("marks a join that does not fit until the tile is at the height to match", async () => {
  const { result } = await mount([placed("t1", 0), placed("t2", 128, 99)]);
  expect(result.current.tool.joins).toHaveLength(1);
  expect(lines()).toHaveLength(1);
  expect(result.current.tool.canMatchHeight).toBe(false);
  await run(() => result.current.tool.select(["t2"]));
  expect(result.current.tool.canMatchHeight).toBe(true);
  await run(() => result.current.tool.matchHeight());
  expect(result.current.doc.tiles?.[1].height).toBe(64);
  expect(result.current.tool.joins).toEqual([]);
  expect(result.current.tool.canMatchHeight).toBe(false);
});

it("moves the copy of a tile too, and does not match a tile to it", async () => {
  // The two in the middle are each other's copies.
  const row = [
    placed("t1", 256),
    placed("t2", 384, 99),
    { ...placed("t3", 512, 99), mirror: true },
    placed("t4", 640),
  ];
  const { result } = await mount(row, "eastWest");
  await run(() => result.current.tool.select(["t2"]));
  await run(() => result.current.tool.matchHeight());
  expect(result.current.doc.tiles?.map(({ height }) => height)).toEqual([
    64, 64, 64, 64,
  ]);
  cleanup();
  const pair = await mount(row.slice(1, 3), "eastWest");
  await run(() => pair.result.current.tool.select(["t2"]));
  expect(pair.result.current.tool.canMatchHeight).toBe(false);
});

it("marks what is selected, its copies with Mirror on, and what a click would place", async () => {
  const pair = [placed("t1", 256), { ...placed("t2", 640), mirror: true }];
  const round = () =>
    (seen.outlined as OutlinedTile[]).map(({ mark, x }) => [mark, x]);
  const marked = () =>
    (seen.marks as GroundLines[]).flatMap(({ mark, lines }) =>
      lines.length > 0 ? [mark] : [],
    );
  const { result } = await mount(pair, "eastWest");
  expect(round()).toEqual([]);
  await run(() => result.current.tool.select(["t1"]));
  expect(round()).toEqual([
    ["copy", 640],
    ["selected", 256],
  ]);
  await run(() => editing().onMark({ x: 10, z: 500 }));
  expect(marked()).toEqual(["copy", "selected"]);
  const flat = { own: true, set: "demo", tile: tiles.get("flat") as TileInfo };
  await run(() => result.current.tool.choose(flat));
  await run(() => editing().onHover({ x: 64, z: 300 }));
  expect(round()).toEqual([]);
  expect(loose().map(({ copy }) => copy)).toEqual([false, true]);
  cleanup();
  const alone = await mount(pair);
  await run(() => alone.result.current.tool.select(["t1"]));
  expect(round()).toEqual([["selected", 256]]);
});

it("fills only once the edges of a tile with no group are read, and turns it only where they fit", async () => {
  const flat = { own: true, set: "demo", tile: tiles.get("flat") as TileInfo };
  const fill = async (read: TileEdges) => {
    let arrive = (_: TileEdges) => {};
    edges.set(
      "flat",
      new Promise<TileEdges>((resolve) => {
        arrive = resolve;
      }),
    );
    const { result } = await mount([]);
    await run(() => result.current.tool.choose(flat));
    expect(result.current.tool.canFill).toBeNull();
    await run(() => result.current.tool.fill());
    expect(result.current.doc.tiles).toEqual([]);
    await run(() => arrive(read));
    expect(result.current.tool.canFill).toBe(true);
    await run(() => result.current.tool.fill());
    expect(result.current.doc.tiles).toHaveLength(64);
    cleanup();
    return new Set(result.current.doc.tiles?.map((tile) => tile.turn ?? 0));
  };
  const even = edgesOf(() => 0);
  expect((await fill(even)).size).toBe(4);
  // West and east in another colour than north and south.
  const colours = even.colours.map((part, n) => (n < 2 * 24 ? part : 200));
  expect(await fill({ ...even, colours })).toEqual(new Set([0]));
});

const level = { own: true, set: "demo", tile: tiles.get("flat") as TileInfo };
const heights = (doc: MapDoc) => doc.tiles?.map(({ height }) => height);

it("shows a tile at the height it is then placed at, and again when that changes", async () => {
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onHover({ x: 600, z: 600 }));
  expect(loose()).toMatchObject([{ x: 512, height: 0 }]);
  await run(() => editing().onHover({ x: 200, z: 10 }));
  expect(loose()).toMatchObject([{ x: 128, height: 64 }]);
  await run(() => result.current.tool.select(["t1"]));
  await run(() => result.current.tool.setHeight(90));
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onHover({ x: 200, z: 10 }));
  expect(loose()).toMatchObject([{ x: 128, height: 90 }]);
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  expect(heights(result.current.doc)).toEqual([90, 90]);
  expect(result.current.tool.joins).toEqual([]);
});

it("shows it at the stored height until its edges are read", async () => {
  const slow = later<TileEdges>();
  edges.set("slope", slow.promise);
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.choose(slope));
  await run(() => editing().onHover({ x: 200, z: 10 }));
  expect(loose()).toMatchObject([{ x: 128, height: 0 }]);
  await run(() => slow.settle(edgesOf((x) => x / 2)));
  expect(loose()).toMatchObject([{ x: 128, height: 64 }]);
});

it("places a tile and its copy at one height, in one step", async () => {
  const { result } = await mount(
    [placed("t1", 0), { ...placed("t2", 896), mirror: true }],
    "eastWest",
  );
  const before = result.current.steps;
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onHover({ x: 200, z: 10 }));
  expect(loose()).toMatchObject([
    { x: 128, height: 64 },
    { x: 768, height: 64 },
  ]);
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  expect(heights(result.current.doc)).toEqual([64, 64, 64, 64]);
  expect(result.current.steps).toBe(before + 1);
});

it("puts the second of two quick tiles at the height of the first", async () => {
  const copy = later<void>();
  copying.until = copy.promise;
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.choose({ ...level, own: false }));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  // This one is the project's own, and it waits for the other all the same.
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onPlace({ x: 300, z: 10 }));
  expect(heights(result.current.doc)).toEqual([64]);
  expect(result.current.tool.busy).toBe(true);
  await run(() => copy.settle());
  expect(result.current.doc.tiles).toMatchObject([
    { x: 0, height: 64 },
    { x: 128, height: 64 },
    { x: 256, height: 64 },
  ]);
  expect(result.current.tool.busy).toBe(false);
});

it("waits for the edges of a tile before it lands", async () => {
  const slow = later<TileEdges>();
  edges.set("slope", slow.promise);
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.choose(slope));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onPlace({ x: 10, z: 200 }));
  expect(result.current.tool.busy).toBe(true);
  await run(() => result.current.tool.choose(null));
  expect(loose()).toMatchObject([
    { x: 128, z: 0 },
    { x: 0, z: 128 },
  ]);
  expect(result.current.doc.tiles).toHaveLength(1);
  await run(() => slow.settle(edgesOf((x) => x / 2)));
  expect(result.current.doc.tiles).toMatchObject([
    { tile: "flat", x: 0, height: 64 },
    { tile: "slope", x: 128, height: 64 },
    { tile: "flat", x: 0, z: 128, height: 64 },
  ]);
  expect(loose()).toEqual([]);
});

it("places a tile whose edges cannot be read at its stored height", async () => {
  const broken = later<TileEdges>();
  edges.set("slope", broken.promise);
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.choose(slope));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  await run(() => broken.fail(new Error("damaged")));
  expect(heights(result.current.doc)).toEqual([64, 0]);
  expect(result.current.tool.busy).toBe(false);
});

it("changes nothing once the page is gone, whatever a tile waited for", async () => {
  const slow = later<TileEdges>();
  edges.set("slope", slow.promise);
  const first = await mount([placed("t1", 0)]);
  await run(() => first.result.current.tool.choose(slope));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  expect(first.result.current.tool.busy).toBe(true);
  first.unmount();
  await run(() => slow.settle(edgesOf((x) => x / 2)));
  expect(changed).not.toHaveBeenCalled();

  const copy = later<void>();
  copying.until = copy.promise;
  const second = await mount([placed("t1", 0)]);
  await run(() => second.result.current.tool.choose({ ...level, own: false }));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  // This one waits for the other, and not for the disk.
  await run(() => second.result.current.tool.choose(level));
  await run(() => editing().onPlace({ x: 300, z: 10 }));
  second.unmount();
  await run(() => copy.settle());
  expect(changed).not.toHaveBeenCalled();
});

it("leaves the height of a tile that is moved, dragged or turned, and Fill at the stored one", async () => {
  const { result } = await mount([placed("t1", 0), placed("t2", 512, 99)]);
  await run(() => result.current.tool.select(["t2"]));
  await run(() => editing().onMove({ x: -384, z: 0 }, new Set(["t2"])));
  expect(result.current.doc.tiles?.[1]).toMatchObject({ x: 128, height: 99 });
  await run(() => result.current.tool.move({ z: 128 }));
  await run(() => result.current.tool.turn(HALF));
  expect(heights(result.current.doc)).toEqual([64, 99]);
  await run(() => result.current.tool.choose(level));
  await run(() => result.current.tool.fill());
  const filled = result.current.doc.tiles?.filter((tile) => tile.fill) ?? [];
  expect(new Set(filled.map(({ height }) => height))).toEqual(new Set([0]));
  expect(filled).toHaveLength(64);
});

const selected = (tool: { selected: PlacedTile[] }) =>
  tool.selected.map(({ id }) => id);

it("selects the tile it placed last once it is put down, also one still on its way", async () => {
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.select(["t1"]));
  await run(() => result.current.tool.choose(level));
  expect(selected(result.current.tool)).toEqual([]);
  // Nothing has been placed with it.
  await run(() => editing().onEscape());
  expect(selected(result.current.tool)).toEqual([]);

  const copy = later<void>();
  copying.until = copy.promise;
  await run(() => result.current.tool.choose({ ...level, own: false }));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  await run(() => editing().onEscape());
  expect(result.current.tool.chosen).toBeNull();
  expect(selected(result.current.tool)).toEqual([]);
  await run(() => copy.settle());
  expect(selected(result.current.tool)).toEqual(["t2"]);
});

it("leaves alone what the author did while a tile was on its way", async () => {
  const copy = later<void>();
  copying.until = copy.promise;
  const { result } = await mount([placed("t1", 0)]);
  await run(() => result.current.tool.choose({ ...level, own: false }));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  await run(() => editing().onSelect(["t1"]));
  expect(result.current.tool.chosen).toBeNull();
  await run(() => copy.settle());
  expect(result.current.doc.tiles).toHaveLength(2);
  expect(selected(result.current.tool)).toEqual(["t1"]);
});

it("puts a tile down for what is dragged or boxed on the map, and not for an empty box", async () => {
  const { result } = await mount([placed("t1", 0), placed("t2", 512)]);
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onHover({ x: 600, z: 600 }));
  await run(() => editing().onSelect([]));
  expect(result.current.tool.chosen).toBe(level);
  await run(() => editing().onSelect(["t1", "t2"]));
  expect(result.current.tool.chosen).toBeNull();
  expect(selected(result.current.tool)).toEqual(["t1", "t2"]);
  expect(loose()).toEqual([]);
});

it("selects nothing with the id of a tile that an undo took away", async () => {
  const { result } = await mount([]);
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  const [{ id }] = result.current.doc.tiles ?? [];
  await run(() => result.current.setDoc({ ...result.current.doc, tiles: [] }));
  await run(() => result.current.tool.fill());
  expect(result.current.doc.tiles?.map((tile) => tile.id)).toContain(id);
  await run(() => editing().onEscape());
  expect(selected(result.current.tool)).toEqual([]);

  // Nor one that was selected.
  await run(() => result.current.tool.select([id]));
  const { doc } = result.current;
  await run(() => result.current.setDoc({ ...doc, tiles: [] }));
  await run(() => result.current.setDoc(doc));
  expect(selected(result.current.tool)).toEqual([]);
});

it("puts a tile down for another project, and does not select the last one", async () => {
  const { result } = await mount([]);
  await run(() => result.current.tool.choose(level));
  await run(() => editing().onPlace({ x: 200, z: 10 }));
  // The page does this for a new folder.
  await run(() => result.current.tool.select([]));
  expect(result.current.tool.chosen).toBeNull();
  expect(selected(result.current.tool)).toEqual([]);
});
