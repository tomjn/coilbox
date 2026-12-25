// @vitest-environment happy-dom
/**
 * The place an author marks for the tray, and what choosing and placing a tile there does
 * (issue #6446). The 3D view's gestures have tests of their own.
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
import type { GroundLines, LooseTile } from "./useTileLayer";
import { useTileToolState } from "./useTileToolState";

const seen = vi.hoisted(() => ({
  editing: null as unknown,
  loose: [] as unknown[],
  marks: [] as unknown[],
  /** What the view of a tile waits for. */
  loading: Promise.resolve(),
}));
const edges = vi.hoisted(() => new Map<string, unknown>());

vi.mock("./useTileEditing", () => ({
  useTileEditing: (opts: unknown) => {
    seen.editing = opts;
  },
}));
vi.mock("./useTileLayer", () => ({
  useTileLayer: ({ marks }: { marks: unknown[] }) => {
    seen.marks = marks;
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
  tileEdges: async ({ tile }: { tile: TileInfo }) => edges.get(tile.id),
  shareView: () => {},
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
    const tool = useTileToolState({
      ...{ active: true, handle: null, groundAt: null, folder: "/map" },
      ...{ worldWidth: 1024, worldHeight: 1024, symmetry, doc, library },
      ...{ ground, whyNot: null, match: () => {}, unread: null },
      cutMap: () => ({}) as CutMap,
      change: (next) => {
        setDoc(next);
        return next;
      },
    });
    return { tool, doc };
  });
  await act(async () => {});
  return hook;
}

const run = (change: () => void) => act(async () => change());

beforeEach(() => {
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
});

const slope = { own: true, set: "demo", tile: tiles.get("slope") as TileInfo };
const HALF = { turn: 2, mirror: false };

it("marks an empty square until it is chosen again, and no square with a tile", async () => {
  const { result } = await mount([placed("t1", 0)]);
  await run(() => editing().onMark({ x: 200, z: 10 }));
  expect(result.current.tool.opening).toMatchObject({ column: 1, row: 0 });
  expect(result.current.tool.opening?.isEmpty(0)).toBe(false);
  expect(result.current.tool.opening?.isEmpty(1)).toBe(true);
  expect(editing().marked).toBe(true);
  expect(lines()).toHaveLength(4);
  await run(() => editing().onMark({ x: 10, z: 10 }));
  expect(result.current.tool.opening).toMatchObject({ column: 1, row: 0 });
  await run(() => editing().onMark({ x: 130, z: 100 }));
  expect(result.current.tool.opening).toBeNull();
  await run(() => editing().onMark({ x: 200, z: 10 }));
  await run(() => editing().onClear());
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
