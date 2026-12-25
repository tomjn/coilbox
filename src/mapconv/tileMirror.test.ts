import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import { deleteFeatures, moveFeatures } from "./featureEdits";
import { fillMap } from "./fillMap";
import { emptyMapDoc, type MapDoc, type MapFeature } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { heightsOf } from "./playability";
import { copyFolds, SYMMETRIES, type Symmetry } from "./symmetry";
import type { BlendWidth } from "./tileBlend";
import {
  deleteTiles,
  draggedTiles,
  moveTiles,
  placeTile,
  raiseSome,
  restackTiles,
  setTileHeight,
  type TileWorld,
  tileCopies,
  turnTiles,
  withAuthorsFeatures,
} from "./tileEdits";
import { TileHeights, type TileRelief } from "./tileHeights";
import { turnedRelief } from "./tilePictures";
import {
  CLOCKWISE,
  combined,
  placeOf,
  SYMMETRY_WAYS,
  sides,
  type TileWay,
  UNTURNED,
  WEST_TO_EAST,
  wayOf,
} from "./tileTurn";

const KINDS = SYMMETRIES.filter((kind) => kind !== "none");
const MAP = 1024;

const info = (
  id: string,
  sizeX: number,
  sizeZ: number,
  features: MapFeature[] = [],
): TileInfo => ({
  ...{ id, name: id, world: "Demo", sizeX, sizeZ, features },
  ...{ baseHeight: 5, lowest: 0, highest: 40, source: "", licence: "" },
});
const tree = (x: number, z: number, rot = 0): MapFeature => ({
  ...{ name: "tree", x, z, rot },
});
const long = info("long", 256, 128);
const small = info("small", 128, 128);
/** Its features are inside it, on a line of the grid in it, and on its west edge. */
const wood = info("wood", 256, 128, [
  tree(40, 24, 30),
  { ...tree(128, 64), name: "pine" },
  { ...tree(0, 64), name: "bush" },
]);
/** Land in the west and sea in the east. */
const shore = info("shore", 128, 128);
const coast = info("coast", 128, 256);
const large = info("large", 256, 256);
const all = [long, small, wood, shore, coast, large];

const world = (symmetry: Symmetry): TileWorld => ({
  ...{ width: MAP, height: MAP, symmetry },
  find: (_, id) => {
    const tile = all.find((one) => one.id === id);
    return tile && { tile, markPictures: {} };
  },
  sizeOf: (placed) =>
    sides(all.find((one) => one.id === placed.tile) ?? small, wayOf(placed)),
});

const place = (
  doc: MapDoc,
  tile: TileInfo,
  x: number,
  z: number,
  on: TileWorld,
  way: TileWay = UNTURNED,
) => placeTile(doc, { set: "demo", tile, at: { x, z }, way }, on).doc;
/** The document with one of its tiles on top a second time, as t9, which an older coilbox
 *  could place. */
const doubled = (doc: MapDoc, of: string): MapDoc => ({
  ...doc,
  tiles: doc.tiles?.concat(
    doc.tiles
      .filter((tile) => tile.id === of)
      .map((tile) => ({ ...tile, id: "t9" })),
  ),
});
const ids = (...list: string[]) => new Set(list);
const lies = (doc: MapDoc) =>
  doc.tiles?.map(({ id, x, z, height, turn = 0, mirror = false }) => ({
    ...{ id, x, z, height, turn, mirror },
  }));

const folds = (kind: Symmetry) => copyFolds(kind, MAP, MAP);

describe("the ways of a symmetry", () => {
  it.each(KINDS)("are what it does to a place on a tile, %s", (kind) => {
    const size = { sizeX: 256, sizeZ: 128 };
    const at = { x: 128, z: 512 };
    expect(SYMMETRY_WAYS[kind]).toHaveLength(folds(kind).length);
    for (const mirror of [false, true])
      for (const turn of [0, 1, 2, 3]) {
        const way = { turn, mirror };
        const copies = tileCopies(
          { ...at, way },
          sides(size, way),
          world(kind),
        );
        expect(copies).toHaveLength(folds(kind).length);
        folds(kind).forEach((fold, n) => {
          const on = (tile: { x: number; z: number; way: TileWay }) => {
            const last = { x: size.sizeX, z: size.sizeZ };
            const { x, z } = placeOf({ x: 40, z: 8 }, last, tile.way);
            return { x: tile.x + x, z: tile.z + z };
          };
          expect(on(copies[n])).toEqual(fold(on({ ...at, way })));
        });
      }
  });
});

/** Ground that is alike no two ways round. */
const relief = ({ id, sizeX, sizeZ }: TileInfo): TileRelief => {
  const columns = sizeX / 8 + 1;
  const words = new Uint16Array(columns * (sizeZ / 8 + 1));
  words.forEach((_, at) => {
    words[at] = (at * 7919 + 13) % 65536;
  });
  if (id !== "shore" && id !== "coast")
    return { words, columns, lowest: 0, highest: 40 };
  words.forEach((word, at) => {
    const [x, z] = [at % columns, Math.floor(at / columns)];
    // The shore slants, so that no edge of it is the same from both ends.
    words[at] = word / 8 + (x + z / 3 < 9 ? 50000 : 0);
  });
  return { words, columns, lowest: -50, highest: 40 };
};
const reliefs = new Map(all.map((tile) => [tile.id, relief(tile)]));

/** The samples of the map, with the tiles where the document has them. */
function samples(doc: MapDoc, on: TileWorld, blend: BlendWidth) {
  const side = MAP / 8 + 1;
  const words = new Uint16Array(side * side);
  const ground = heightsOf({ words, width: side, height: side }, -60, 100);
  const laid = (doc.tiles ?? []).map((tile) => ({
    ...{ x: tile.x, z: tile.z, height: tile.height },
    ...on.sizeOf(tile),
    relief: turnedRelief(reliefs.get(tile.tile) as TileRelief, wayOf(tile)),
  }));
  const out = new TileHeights(ground, blend).update(laid);
  return (x: number, z: number) => out.words[(z / 8) * side + x / 8];
}

/** The places where a sample and one of its images are apart. */
function apart(doc: MapDoc, kind: Symmetry, blend: BlendWidth) {
  const at = samples(doc, world(kind), blend);
  const found: { x: number; z: number }[] = [];
  let ground = 0;
  for (let z = 0; z <= MAP; z += 8)
    for (let x = 0; x <= MAP; x += 8) {
      if (at(x, z) > 0) ground++;
      const same = folds(kind).every((fold) => {
        const to = fold({ x, z });
        return Math.abs(at(x, z) - at(to.x, to.z)) <= 1;
      });
      if (!same) found.push({ x, z });
    }
  expect(ground).toBeGreaterThan(500);
  return found;
}

/** Tiles over each other, over the edge of the map, and one that meets its own copy. */
function layout(kind: Symmetry): MapDoc {
  const on = world(kind);
  // Clear of the line from the north west to the south east.
  const z = kind === "diagonal" ? 640 : 256;
  let doc = place(emptyMapDoc(), long, 128, z, on);
  // Over half of the first one, turned.
  doc = place(doc, long, 256, z, on, CLOCKWISE);
  doc = place(doc, long, -128, z + 128, on, WEST_TO_EAST);
  doc = place(doc, small, 0, z, on);
  // A copy after half a turn has the whole of this one's east side.
  return kind === "centre"
    ? place(doc, long, 384, 384, on, CLOCKWISE)
    : place(doc, small, 384, z + 128, on);
}

/** Whether a place is where a tile and its own copy meet. Not blended, the later one has
 *  it, and that is not the same one on each side. */
const ownJoin = (kind: Symmetry, { x, z }: { x: number; z: number }) =>
  (kind === "centre" && x === 512 && z >= 384 && z <= 640) ||
  (kind === "quarterTurn" &&
    ((x === 512 && z >= 384 && z <= 640) ||
      (z === 512 && x >= 384 && x <= 640)));

describe("both sides of a map", () => {
  it.each(KINDS)("have equal heights once blended, %s", (kind) => {
    const doc = layout(kind);
    expect(doc.tiles).toHaveLength(5 * (folds(kind).length + 1));
    expect(apart(doc, kind, 32)).toEqual([]);
  });

  it.each([UNTURNED, CLOCKWISE, WEST_TO_EAST])(
    "have them where the land of a tile meets the sea of its copy, %o",
    (way) => {
      for (const kind of ["centre", "quarterTurn"] as const) {
        const tile = kind === "centre" ? coast : shore;
        const doc = place(emptyMapDoc(), tile, 384, 384, world(kind), way);
        const ring = folds(kind).length + 1;
        expect(doc.tiles).toHaveLength(ring);
        for (const blend of [16, 64] as const)
          expect(apart(doc, kind, blend)).toEqual([]);
      }
    },
  );

  it("have them where copies touch at a corner alone", () => {
    const on = world("diagonal");
    const doc = place(emptyMapDoc(), shore, 384, 512, on);
    const more = place(doc, small, 256, 512, on);
    expect(more.tiles).toHaveLength(4);
    expect(apart(more, "diagonal", 32)).toEqual([]);
  });

  it("have them where a tile was put on the copy of another", () => {
    const on = world("eastWest");
    const first = place(emptyMapDoc(), coast, 128, 256, on);
    const beside = place(first, shore, 256, 256, on);
    // Over the tiles beside it, where the copy is under them.
    const doc = doubled(beside, "t2");
    expect(doc.tiles).toHaveLength(5);
    expect(apart(doc, "eastWest", 32)).toEqual([]);
  });

  it.each(KINDS)(
    "have them unblended, but where a tile meets its copy, %s",
    (kind) => {
      const off = apart(layout(kind), kind, 0);
      expect(off.filter((at) => !ownJoin(kind, at))).toEqual([]);
    },
  );
});

describe("placing with a symmetry", () => {
  it("puts the copies after the tile, each with an id of its own", () => {
    const on = world("quarterTurn");
    const first = place(emptyMapDoc(), long, 128, 0, on);
    const { doc, id } = placeTile(
      first,
      { set: "demo", tile: small, at: { x: 0, z: 256 } },
      on,
    );
    expect(id).toBe("t5");
    const flat = { height: 5, mirror: false };
    expect(lies(doc)).toEqual([
      { ...flat, id: "t1", x: 128, z: 0, turn: 0 },
      { ...flat, id: "t2", x: 896, z: 128, turn: 1 },
      { ...flat, id: "t3", x: 640, z: 896, turn: 2 },
      { ...flat, id: "t4", x: 0, z: 640, turn: 3 },
      { ...flat, id: "t5", x: 0, z: 256, turn: 0 },
      { ...flat, id: "t6", x: 640, z: 0, turn: 1 },
      { ...flat, id: "t7", x: 896, z: 640, turn: 2 },
      { ...flat, id: "t8", x: 256, z: 896, turn: 3 },
    ]);
    // The size in the file stays that of the stored tile.
    expect(doc.tiles?.[1]).toMatchObject({ sizeX: 256, sizeZ: 128 });
  });

  it.each(KINDS)(
    "puts the copies at the height the tile is given, %s",
    (kind) => {
      // In the middle of the map they touch the tile or each other.
      for (const at of [
        { x: 128, z: 256 },
        { x: 384, z: 384 },
      ]) {
        const { doc } = placeTile(
          emptyMapDoc(),
          { set: "demo", tile: small, at, height: 69 },
          world(kind),
        );
        expect(doc.tiles?.map(({ height }) => height)).toEqual(
          Array(
            tileCopies({ ...at, way: UNTURNED }, small, world(kind)).length + 1,
          ).fill(69),
        );
      }
    },
  );

  it("adds no copy where the same one shows already", () => {
    const off = world("none");
    const on = world("eastWest");
    const there = place(emptyMapDoc(), small, 896, 0, off, WEST_TO_EAST);
    expect(place(there, small, 0, 0, on).tiles).toHaveLength(2);
    // It is under another, so it does not show.
    const hidden = place(there, long, 768, 0, off);
    expect(place(hidden, small, 0, 0, on).tiles).toHaveLength(4);
  });

  it.each(KINDS)(
    "leaves a tile that reaches over the axis alone, %s",
    (kind) => {
      const middle = info("middle", 256, 256);
      const on = { ...world(kind), sizeOf: () => middle };
      expect(place(emptyMapDoc(), middle, 384, 384, on).tiles).toHaveLength(1);
    },
  );

  it.each(KINDS)("adds nothing on the same tile, %s", (kind) => {
    const on = world(kind);
    const put = (doc: MapDoc, over: object = {}) => {
      const at = { x: 128, z: 256 };
      return placeTile(doc, { set: "demo", tile: small, at, ...over }, on);
    };
    const { doc } = put(emptyMapDoc());
    const again = put(doc);
    expect(again.doc).toBe(doc);
    // The one that is there is selected.
    expect(again.id).toBe("t1");
    const more = folds(kind).length + 1;
    const count = (next: { doc: MapDoc }) => next.doc.tiles?.length;
    expect(count(put(doc, { height: 40 }))).toBe(2 * more);
    expect(count(put(doc, { way: CLOCKWISE }))).toBe(2 * more);
    const other = put(doc, { tile: shore });
    expect(count(other)).toBe(2 * more);
    // It is covered, so the author does not see it there.
    expect(count(put(other.doc))).toBe(3 * more);
  });

  it.each(["none", ...KINDS] as const)(
    "makes a tile from Fill the author's where the same one is put on it, %s",
    (kind) => {
      const on = world(kind);
      const filled = fillMap(
        emptyMapDoc(),
        { set: "demo", tiles: [small] },
        on,
      );
      const at = { x: 128, z: 256 };
      const own = filled.tiles?.find(({ x, z }) => x === at.x && z === at.z);
      const way = wayOf(own as never);
      const put = (doc: MapDoc) =>
        placeTile(doc, { set: "demo", tile: small, at, way }, on);
      const { doc, id } = put(filled);
      expect(id).toBe(own?.id);
      const isTheirs = (doc: MapDoc) =>
        doc.tiles?.filter(({ fill }) => !fill).map(({ x, z }) => `${x} ${z}`);
      const images = tileCopies({ ...at, way }, small, on);
      const all = [at, ...images].map(({ x, z }) => `${x} ${z}`);
      expect(isTheirs(doc)?.sort()).toEqual([...all].sort());
      expect(doc.tiles).toHaveLength(filled.tiles?.length ?? 0);
      expect(put(doc).doc).toBe(doc);
      // The next Fill leaves them.
      const again = fillMap(doc, { set: "demo", tiles: [small] }, on);
      expect(isTheirs(again)?.sort()).toEqual([...all].sort());
    },
  );

  it("fills the map with no copies", () => {
    const doc = fillMap(
      emptyMapDoc(),
      { set: "demo", tiles: [small] },
      world("centre"),
    );
    expect(doc.tiles).toHaveLength(64);
  });
});

describe("editing with a symmetry", () => {
  const on = world("eastWest");
  const pair = place(emptyMapDoc(), long, 0, 0, on);

  it("moves, raises and deletes the copy too, and nothing with Mirror off", () => {
    const off = world("none");
    const moved = moveTiles(pair, ids("t1"), { x: 128, z: 256 }, on);
    expect(lies(moved)?.[1]).toMatchObject({ id: "t2", x: 640, z: 256 });
    const high = setTileHeight(moved, "t2", 30.25, on);
    expect(lies(high)?.map(({ height }) => height)).toEqual([30.25, 30.25]);
    const raised = raiseSome(high, ids("t1"), -0.1, on);
    expect(lies(raised)?.map(({ height }) => height)).toEqual([30.15, 30.15]);
    expect(deleteTiles(raised, ids("t2"), on).tiles).toEqual([]);
    // One moved with Mirror off is no copy any more.
    const own = moveTiles(raised, ids("t2"), { x: 0, z: 128 }, off);
    const { tiles } = moveTiles(own, ids("t1"), { x: 0, z: 128 }, on);
    expect(tiles?.[1]).toBe(own.tiles?.[1]);
    expect(deleteTiles(own, ids("t1"), on).tiles).toHaveLength(1);
  });

  it("moves two that are both selected as they are dragged", () => {
    const by = { x: 128, z: 128 };
    const both = moveTiles(pair, ids("t1", "t2"), by, on);
    expect(lies(both)?.map(({ x }) => x)).toEqual([128, 896]);
  });

  it("changes both of two copies in a place with the one tile they are of", () => {
    const two = doubled(pair, "t2");
    const by = { x: 0, z: 128 };
    const down = moveTiles(two, ids("t1"), by, on);
    expect(lies(down)?.map(({ z }) => z)).toEqual([128, 128, 128]);
    const high = raiseSome(two, ids("t1"), 8, on);
    expect(lies(high)?.map(({ height }) => height)).toEqual([13, 13, 13]);
    expect(deleteTiles(two, ids("t1"), on).tiles).toEqual([]);
  });

  it("adds nothing where tiles on both sides are selected", () => {
    const by = { x: 0, z: 128 };
    for (const of of ["t1", "t2"]) {
      const two = doubled(pair, of);
      const all = moveTiles(two, ids("t1", "t2", "t9"), by, on);
      expect(lies(all)?.map(({ z }) => z)).toEqual([128, 128, 128]);
      expect(moveTiles(two, ids("t1", "t2"), by, on).tiles).toHaveLength(3);
    }
  });

  it("puts a new copy under or over the one that stays, as its tile is", () => {
    // t1 is the copy of the two on the other side.
    const two = doubled(pair, "t2");
    const order = (id: string) =>
      raiseSome(two, ids(id), 8, on).tiles?.map((tile) => [
        tile.x,
        tile.height,
      ]);
    expect(order("t2")).toEqual([
      [768, 13],
      [0, 13],
      [0, 5],
      [768, 5],
    ]);
    expect(order("t9")).toEqual([
      [0, 5],
      [768, 5],
      [768, 13],
      [0, 13],
    ]);
  });

  describe.each(["eastWest", "bothMirrors", "quarterTurn"] as const)(
    "a tile that lies on the same tile, which alone has copies, %s",
    (kind) => {
      const on = world(kind);
      const first = place(emptyMapDoc(), small, 128, 256, on);
      const copies = folds(kind).length;
      const doc = doubled(first, "t1");
      const without = (doc: MapDoc, id: string) =>
        doc.tiles?.filter((tile) => tile.id !== id);

      it.each(["t1", "t9"])("keeps them for the other one, %s", (id) => {
        const by = { x: 128, z: 0 };
        expect(deleteTiles(doc, ids(id), on).tiles).toEqual(without(doc, id));
        const moved = moveTiles(doc, ids(id), by, on);
        // The one that moves has copies of its own from then on.
        expect(moved.tiles).toHaveLength(2 * (copies + 1));
        expect(moved.tiles).toEqual(
          expect.arrayContaining(without(doc, id) ?? []),
        );
        const back = moveTiles(moved, ids(id), { x: -128, z: 0 }, on);
        expect(back.tiles).toHaveLength(2 * (copies + 1));
        expect(deleteTiles(moved, ids(id), on).tiles).toHaveLength(copies + 1);
        const turned = turnTiles(doc, ids(id), CLOCKWISE, on);
        expect(turned.tiles).toHaveLength(2 * (copies + 1));
        expect(draggedTiles(doc, ids(id), by, on)).toHaveLength(copies + 1);
      });

      it("changes them when both are changed", () => {
        const both = ids("t1", "t9");
        expect(deleteTiles(doc, both, on).tiles).toEqual([]);
        const high = raiseSome(doc, both, 8, on);
        expect(high.tiles?.every(({ height }) => height === 13)).toBe(true);
      });

      it("is stacked alike on both sides", () => {
        const covered = place(doc, shore, 128, 256, on);
        const front = restackTiles(covered, ids("t9"), "front", on);
        expect(front.tiles).toHaveLength(3 * (copies + 1));
        const at = { x: 128, z: 256, way: UNTURNED };
        for (const { x: west, z: north } of tileCopies(at, small, on))
          expect(
            front.tiles?.findLast(({ x, z }) => x === west && z === north)
              ?.tile,
          ).toBe("small");
      });
    },
  );

  it("moves the top copy with the top one of two whole pairs", () => {
    const between = place(pair, large, 0, 0, on);
    const two = place(between, long, 0, 0, on);
    const top = moveTiles(two, ids("t5"), { x: 0, z: 256 }, on);
    expect(lies(top)?.map(({ z }) => z)).toEqual([0, 0, 0, 0, 256, 256]);
    const low = moveTiles(two, ids("t1"), { x: 0, z: 256 }, on);
    expect(lies(low)?.map(({ z }) => z)).toEqual([256, 256, 0, 0, 0, 0]);
  });

  it("takes the copy away over the axis and gives it back off it", () => {
    const over = moveTiles(pair, ids("t1"), { x: 384, z: 0 }, on);
    expect(lies(over)?.map(({ id }) => id)).toEqual(["t1"]);
    const back = moveTiles(over, ids("t1"), { x: -128, z: 0 }, on);
    expect(lies(back)?.map(({ x, mirror }) => [x, mirror])).toEqual([
      [256, false],
      [512, true],
    ]);
    // Past the axis, it and its copy have changed sides.
    const past = moveTiles(back, ids("t1"), { x: 384, z: 0 }, on);
    expect(lies(past)?.map(({ x }) => x)).toEqual([640, 128]);
  });

  it("does not give a copy the features that were taken from the tile", () => {
    const doc = place(emptyMapDoc(), wood, 384, 0, on);
    expect(doc.tiles).toHaveLength(1);
    const taken = {
      ...doc,
      tiles: doc.tiles?.map((tile) => ({ ...tile, taken: [0] })),
      features: doc.features.filter(({ name }) => name !== "tree"),
    };
    const moved = moveTiles(taken, ids("t1"), { x: -256, z: 0 }, on);
    expect(moved.tiles).toHaveLength(2);
    expect(moved.features.some(({ name }) => name === "tree")).toBe(false);
  });

  it.each(KINDS)(
    "turns a tile and its copies, and four turns end where they began, %s",
    (kind) => {
      const on = world(kind);
      const doc = place(emptyMapDoc(), long, 128, 512, on);
      let round = doc;
      for (let n = 1; n <= 4; n++) {
        round = turnTiles(round, ids("t1"), CLOCKWISE, on);
        const [tile, ...copies] = round.tiles ?? [];
        const { x, z } = tile;
        const places = tileCopies(
          { x, z, way: wayOf(tile) },
          on.sizeOf(tile),
          on,
        );
        expect(
          copies.map((one) => ({ x: one.x, z: one.z, way: wayOf(one) })),
        ).toEqual(places);
        expect(copies.map(wayOf)).toEqual(
          SYMMETRY_WAYS[kind].map((way) => combined(wayOf(tile), way)),
        );
      }
      expect(round.tiles).toEqual(doc.tiles);
    },
  );

  it("stacks each tile with its copy beside it", () => {
    const off = world("none");
    // t1 and t2, then t3 and its copy t4, then one over all.
    const doc = place(place(pair, small, 128, 0, on), small, 512, 512, off);
    const order = (doc: MapDoc) => doc.tiles?.map(({ id }) => id);
    expect(order(restackTiles(doc, ids("t1"), "front", on))).toEqual([
      "t3",
      "t4",
      "t5",
      "t1",
      "t2",
    ]);
    expect(order(restackTiles(doc, ids("t4", "t5"), "back", on))).toEqual([
      "t3",
      "t4",
      "t5",
      "t1",
      "t2",
    ]);
    // Not beside each other before.
    const mixed = {
      ...doc,
      tiles: [0, 2, 1, 3, 4].map((n) => (doc.tiles ?? [])[n]),
    };
    expect(order(restackTiles(mixed, ids("t1", "t3"), "front", on))).toEqual([
      "t5",
      "t1",
      "t2",
      "t3",
      "t4",
    ]);
  });

  it("answers the dragged tiles before their copies", () => {
    const by = { x: 128, z: 0 };
    const dragged = draggedTiles(pair, ids("t2"), { x: -128, z: 0 }, on);
    expect(dragged.map(({ id, x }) => [id, x])).toEqual([
      ["t2", 640],
      ["t1", 128],
    ]);
    expect(draggedTiles(pair, ids("t1"), by, world("none"))).toHaveLength(1);
    expect(moveTiles(pair, ids("t1"), by, on).tiles).toEqual([
      ...draggedTiles(pair, ids("t1"), by, on),
    ]);
  });
});

describe("the features of tiles and their copies", () => {
  const spots = (doc: MapDoc) =>
    doc.features
      .map(({ name, x, z, rot }) => `${name} ${x} ${z} ${rot % 360}`)
      .sort();

  it.each(KINDS)("are where the symmetry puts them, %s", (kind) => {
    const on = world(kind);
    const doc = place(emptyMapDoc(), wood, 128, 512, on);
    const count = folds(kind).length + 1;
    expect(doc.features).toHaveLength(3 * count);
    const places = new Set(doc.features.map(({ x, z }) => `${x} ${z}`));
    for (const { x, z } of doc.features)
      for (const fold of folds(kind)) {
        const to = fold({ x, z });
        expect(places.has(`${to.x} ${to.z}`)).toBe(true);
      }
  });

  it("are on both sides where a tile covers one side of the line they are on", () => {
    const on = world("eastWest");
    const doc = place(emptyMapDoc(), wood, 128, 128, on);
    const pines = (doc: MapDoc) =>
      doc.features.filter(({ name }) => name === "pine").map(({ x }) => x);
    for (const x of [128, 256]) {
      const half = place(doc, small, x, 128, on);
      expect(half.tiles).toHaveLength(4);
      expect(pines(half).sort()).toEqual([256, 768]);
    }
    const covered = place(doc, long, 128, 128, on);
    expect(pines(covered)).toEqual([]);
  });

  it("stand once on the axis, and come back when one tile goes", () => {
    const on = world("eastWest");
    const off = world("none");
    const bushes = (doc: MapDoc) =>
      spots(doc).filter((one) => one.startsWith("bush"));
    const doc = place(emptyMapDoc(), wood, 512, 0, on);
    expect(bushes(doc)).toHaveLength(1);
    expect(bushes(deleteTiles(doc, ids("t1"), off))).toHaveLength(1);
    expect(bushes(deleteTiles(doc, ids("t2"), off))).toHaveLength(1);
    // Moved off the axis there are two, and moved back there is one.
    const away = moveTiles(doc, ids("t1"), { x: 128, z: 0 }, on);
    expect(bushes(away)).toHaveLength(2);
    const back = moveTiles(away, ids("t1"), { x: -128, z: 0 }, on);
    expect(spots(back)).toEqual(spots(doc));
  });

  it("do not come back on the axis once the author has moved or deleted them", () => {
    const on = world("eastWest");
    const doc = place(emptyMapDoc(), wood, 512, 0, on);
    const own: MirrorRule = {
      ...{ symmetry: "none", worldWidth: MAP, worldHeight: MAP },
      on: false,
    };
    const bush = doc.features.findIndex(({ name }) => name === "bush");
    const bushes = (doc: MapDoc) =>
      doc.features.filter(({ name }) => name === "bush").map(({ x }) => x);
    for (const [edit, left] of [
      [deleteFeatures(doc.features, [bush], own), []],
      [moveFeatures(doc.features, [bush], { x: 24, z: 0 }, own), [536]],
    ] as const) {
      const { features } = edit;
      let next = withAuthorsFeatures(doc, { ...doc, features });
      expect(bushes(next)).toEqual(left);
      // Any edit of a tile works out which features there are.
      next = place(next, small, 0, 896, on);
      expect(bushes(next)).toEqual(left);
      next = raiseSome(next, ids("t2"), 10, on);
      expect(bushes(next)).toEqual(left);
      // The other features of both tiles are as they were.
      expect(next.features).toHaveLength(4 + left.length);
      // A tile put on top of the two brings its own.
      next = place(next, wood, 512, 0, world("none"));
      expect(bushes(next).filter((x) => x === 512)).toHaveLength(1);
    }
  });
});

describe("a tile on a map with both mirrors", () => {
  const four = world("bothMirrors");
  const lie = (doc: MapDoc) =>
    doc.tiles?.map((tile) => [tile.x, tile.z, wayOf(tile)]) ?? [];
  const add = (x: number, z: number, tile = long) =>
    placeTile(emptyMapDoc(), { set: "demo", tile, at: { x, z } }, four);
  const [ACROSS, DOWN, BOTH] = SYMMETRY_WAYS.bothMirrors;

  it("has a copy across each axis that it does not reach over", () => {
    expect(lie(add(128, 128).doc)).toEqual([
      [128, 128, UNTURNED],
      [640, 128, ACROSS],
      [128, 768, DOWN],
      [640, 768, BOTH],
    ]);
    // In the middle of the top, and a little to the west of that.
    for (const x of [384, 512 - 128])
      expect(lie(add(x, 0).doc)).toEqual([
        [x, 0, UNTURNED],
        [x, 896, DOWN],
      ]);
    const tall = placeTile(
      emptyMapDoc(),
      { set: "demo", tile: long, at: { x: 128, z: 384 }, way: CLOCKWISE },
      four,
    );
    expect(lie(tall.doc)).toEqual([
      [128, 384, CLOCKWISE],
      [768, 384, combined(CLOCKWISE, ACROSS)],
    ]);
    const middle = placeTile(
      emptyMapDoc(),
      { set: "demo", tile: large, at: { x: 384, z: 384 } },
      four,
    );
    expect(lie(middle.doc)).toHaveLength(1);
  });

  it("takes its copies along over an axis, to the other and off again", () => {
    const { doc, id } = placeTile(
      emptyMapDoc(),
      { set: "demo", tile: wood, at: { x: 384, z: 0 }, way: CLOCKWISE },
      four,
    );
    // It is 128 wide as it lies, and ends at the axis.
    expect(lie(doc)).toHaveLength(4);
    const ids = new Set([id]);
    const over = turnTiles(doc, ids, CLOCKWISE, four);
    expect(lie(over)).toHaveLength(2);
    const [own, copy] = over.tiles ?? [];
    expect([copy.x, copy.z]).toEqual([own.x, MAP - own.z - 128]);
    // The copy brings the features of its tile.
    expect(over.features.filter((one) => one.tile === copy.id)).toHaveLength(3);
    // Off this axis to the other one, on its short side.
    const side = turnTiles(
      moveTiles(over, ids, { x: -256, z: 384 - own.z }, four),
      ids,
      CLOCKWISE,
      four,
    );
    expect(lie(side)).toHaveLength(2);
    const [, across] = side.tiles ?? [];
    const [stands] = side.tiles ?? [];
    expect([across.x, across.z]).toEqual([MAP - stands.x - 128, stands.z]);
    expect(wayOf(across)).toEqual(combined(wayOf(stands), ACROSS));
    const off = moveTiles(side, ids, { x: 0, z: -stands.z }, four);
    expect(lie(off)).toHaveLength(4);
    for (const { id } of side.tiles ?? [])
      expect(deleteTiles(side, new Set([id]), four).tiles).toEqual([]);
    expect(deleteTiles(off, ids, four)).toMatchObject({
      tiles: [],
      features: [],
    });
  });

  it("goes straight from over one axis to over the other", () => {
    const { doc, id } = add(384, 0, large);
    expect(lie(doc)).toEqual([
      [384, 0, UNTURNED],
      [384, 768, DOWN],
    ]);
    const copy = doc.tiles?.[1].id;
    const moved = moveTiles(doc, new Set([id]), { x: -384, z: 384 }, four);
    expect(lie(moved)).toEqual([
      [0, 384, UNTURNED],
      [768, 384, ACROSS],
    ]);
    expect(moved.tiles?.[1].id).toBe(copy);
  });
});
