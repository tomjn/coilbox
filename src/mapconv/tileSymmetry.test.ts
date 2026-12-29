/** Make symmetric and Fill the map on a map with terrain tiles (issue #6643). */

import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import { fillMap } from "./fillMap";
import {
  emptyMapDoc,
  type MapDoc,
  type MapFeature,
  type MapPatch,
  type PlacedTile,
} from "./mapDoc";
import {
  type KeepRule,
  type KeepSide,
  mirrorDoc,
  sidesOf,
} from "./mirrorPlaced";
import { heightsOf } from "./playability";
import {
  copyFolds,
  type NamedSymmetry,
  SYMMETRIES,
  type Symmetry,
} from "./symmetry";
import { placeTile, type TileWorld } from "./tileEdits";
import { TileHeights, type TileRelief } from "./tileHeights";
import { turnedRelief } from "./tilePictures";
import {
  CLOCKWISE,
  placeOf,
  sameWay,
  sides,
  type TileWay,
  UNTURNED,
  wayOf,
} from "./tileTurn";

const MAP = 1024;
const KINDS = SYMMETRIES.filter((kind) => kind !== "none");
const SIDES = KINDS.flatMap((kind) =>
  sidesOf(kind).map((keep) => [kind, keep] as const),
);

const info = (
  id: string,
  sizeX: number,
  sizeZ: number,
  more: Partial<TileInfo> = {},
): TileInfo => ({
  ...{ id, name: id, world: "Demo", sizeX, sizeZ, features: [] },
  ...{ baseHeight: 5, lowest: 0, highest: 40, source: "", licence: "" },
  ...more,
});
const tree = (x: number, z: number): MapFeature => ({
  ...{ name: "tree", x, z, rot: 30 },
});
const small = info("small", 128, 128);
const long = info("long", 256, 128);
const wood = info("wood", 256, 128, {
  features: [tree(40, 24), tree(200, 90)],
});
const level = (size: number) =>
  ["a", "b", "c"].map((id) =>
    info(`${id}${size}`, size, size, { group: `level${size}` }),
  );
const grass = info("grass", 256, 128, { group: "grass" });
const all = [
  ...[small, long, wood, grass],
  ...[128, 256, 384, 512].flatMap(level),
];
const infoOf = (id: string) => all.find((one) => one.id === id);

const world = (symmetry: Symmetry = "none"): TileWorld => ({
  ...{ width: MAP, height: MAP, symmetry },
  find: (_, id) => {
    const tile = infoOf(id);
    return tile && { tile, markPictures: {} };
  },
  sizeOf: (placed) => sides(infoOf(placed.tile) ?? long, wayOf(placed)),
});
const ruleOf = (symmetry: NamedSymmetry, keep: KeepSide["keep"]): KeepRule => ({
  ...{ symmetry, keep, worldWidth: MAP, worldHeight: MAP },
});

const place = (
  doc: MapDoc,
  tile: TileInfo,
  x: number,
  z: number,
  way: TileWay = UNTURNED,
) => placeTile(doc, { set: "demo", tile, at: { x, z }, way }, world()).doc;

/** Ground that is alike no two ways round. */
const relief = ({ sizeX, sizeZ }: TileInfo): TileRelief => {
  const columns = sizeX / 8 + 1;
  const words = Uint16Array.from(
    { length: columns * (sizeZ / 8 + 1) },
    (_, at) => (at * 7919 + 13) % 65536,
  );
  return { words, columns, lowest: 0, highest: 40 };
};
const reliefs = new Map(all.map((tile) => [tile.id, relief(tile)]));

/** The places where a sample and one of its images are apart. */
function apart(doc: MapDoc, kind: Symmetry) {
  const side = MAP / 8 + 1;
  const words = new Uint16Array(side * side);
  const ground = heightsOf({ words, width: side, height: side }, -60, 100);
  const laid = (doc.tiles ?? []).map((tile) => ({
    ...{ x: tile.x, z: tile.z, height: tile.height },
    ...world().sizeOf(tile),
    relief: turnedRelief(reliefs.get(tile.tile) as TileRelief, wayOf(tile)),
  }));
  const out = new TileHeights(ground, 32).update(laid);
  const at = ({ x, z }: { x: number; z: number }) =>
    out.words[(z / 8) * side + x / 8];
  const found: { x: number; z: number }[] = [];
  for (let z = 0; z <= MAP; z += 8)
    for (let x = 0; x <= MAP; x += 8)
      if (
        copyFolds(kind, MAP, MAP).some(
          (fold) => Math.abs(at({ x, z }) - at(fold({ x, z }))) > 1,
        )
      )
        found.push({ x, z });
  return found;
}

/** Whether a place, or one of its images, is on a tile that reaches over an axis or within
 *  the 32 elmos that its joins are blended over. */
function nearTiles(
  tiles: readonly PlacedTile[],
  kind: Symmetry,
  at: { x: number; z: number },
) {
  const folds = copyFolds(kind, MAP, MAP);
  return [at, ...folds.map((fold) => fold(at))].some(({ x, z }) =>
    tiles.some((tile) => {
      const { sizeX, sizeZ } = world().sizeOf(tile);
      return (
        x >= tile.x - 32 &&
        x <= tile.x + sizeX + 32 &&
        z >= tile.z - 32 &&
        z <= tile.z + sizeZ + 32
      );
    }),
  );
}

describe("a map of tiles that is made symmetric", () => {
  // In every quarter, over each other, turned, and one that hangs over the edge.
  let layout = place(emptyMapDoc(), long, 128, 0);
  layout = place(layout, long, 256, 0, CLOCKWISE);
  layout = place(layout, wood, 640, 0);
  layout = place(layout, small, 0, 384);
  layout = place(layout, long, -128, 640);
  layout = place(layout, wood, 640, 768, CLOCKWISE);
  layout = place(layout, small, 896, 640);

  it.each(SIDES)("has equal heights on all sides, %s, %s", (kind, keep) => {
    const made = mirrorDoc(layout, ruleOf(kind, keep), world());
    expect(made.tiles?.length).toBeGreaterThan(1);
    expect(new Set(made.tiles?.map(({ id }) => id)).size).toBe(
      made.tiles?.length,
    );
    expect(apart(made, kind)).toEqual([]);
    // The features of the tiles are where those are, one of each.
    const { features } = made;
    const ids = new Set(made.tiles?.map(({ id }) => id));
    expect(features.every(({ tile }) => ids.has(tile ?? ""))).toBe(true);
    for (const feature of features)
      for (const fold of copyFolds(kind, MAP, MAP)) {
        const to = fold(feature);
        expect(
          features.filter(
            ({ x, z }) => Math.abs(x - to.x) < 1 && Math.abs(z - to.z) < 1,
          ),
        ).toHaveLength(1);
      }
  });

  it.each(SIDES)(
    "leaves a tile over the axis, and is alike away from it, %s, %s",
    (kind, keep) => {
      // Round the middle of the map, which every axis goes through, but not in its middle.
      const doc = place(layout, long, 448, 448);
      const made = mirrorDoc(doc, ruleOf(kind, keep), world());
      const own = made.tiles?.filter(({ x, z }) => x === 448 && z === 448);
      expect(own).toHaveLength(1);
      const off = apart(made, kind);
      expect(off.filter((at) => !nearTiles(own ?? [], kind, at))).toEqual([]);
    },
  );

  it("copies a tile over one of two axes across the other", () => {
    const doc = place(emptyMapDoc(), long, 448, 128);
    const made = mirrorDoc(doc, ruleOf("bothMirrors", "northWest"), world());
    expect(made.tiles?.map(({ x, z }) => [x, z])).toEqual([
      [448, 128],
      [448, 768],
    ]);
    // It goes with the other half, whichever side of its own axis its middle is on.
    const south = mirrorDoc(doc, ruleOf("bothMirrors", "southEast"), world());
    expect(south.tiles).toEqual([]);
  });

  it("does not bring back a feature that the author took from a tile", () => {
    const doc = place(emptyMapDoc(), wood, 0, 0);
    const taken: MapDoc = {
      ...doc,
      tiles: doc.tiles?.map((tile) => ({ ...tile, taken: [0] })),
      features: [
        ...doc.features.filter(({ tileFeature }) => tileFeature !== 0),
        tree(60, 60),
      ],
    };
    const made = mirrorDoc(taken, ruleOf("eastWest", "west"), world());
    expect(made.tiles?.map(({ taken }) => taken)).toEqual([[0], [0]]);
    expect(
      made.features.map(({ x, tile }) => [Math.round(x), tile]).sort(),
    ).toEqual(
      [
        [60, undefined],
        [964, undefined],
        [200, "t1"],
        [824, made.tiles?.[1].id],
      ].sort(),
    );
  });

  it("copies the features of a tile that cannot be read", () => {
    const doc = place(emptyMapDoc(), wood, 0, 0);
    const blind = { ...world(), find: () => undefined };
    const made = mirrorDoc(doc, ruleOf("eastWest", "west"), blind);
    const copy = made.tiles?.[1].id;
    expect(made.features.map(({ x, tile }) => [x, tile])).toEqual([
      [40, "t1"],
      [984, copy],
      [200, "t1"],
      [824, copy],
    ]);
  });

  it("leaves a tile alone where nothing says how large it is", () => {
    const doc = place(emptyMapDoc(), long, 640, 0);
    const lost: Pick<TileWorld, "find" | "sizeOf"> = {
      find: () => undefined,
      sizeOf: () => ({ sizeX: 128, sizeZ: 128, guessed: true }),
    };
    const made = mirrorDoc(doc, ruleOf("eastWest", "west"), lost);
    expect(made.tiles).toEqual(doc.tiles);
  });

  it("leaves no hole in the ground of a Fill that did not know the axis", () => {
    const doc = fillMap(
      emptyMapDoc(),
      { set: "demo", tiles: level(384) },
      world(),
    );
    for (const [kind, keep] of SIDES) {
      const { tiles = [] } = mirrorDoc(doc, ruleOf(kind, keep), world());
      expect(tiles.every(({ fill }) => fill)).toBe(true);
      for (let z = 64; z < MAP; z += 128)
        for (let x = 64; x < MAP; x += 128)
          expect(
            tiles.some(
              (tile) =>
                x > tile.x &&
                x < tile.x + 384 &&
                z > tile.z &&
                z < tile.z + 384,
            ),
          ).toBe(true);
    }
  });

  it.each(SIDES)(
    "is the same once more where Fill did not know the axis, %s, %s",
    (kind, keep) => {
      const filled = fillMap(
        emptyMapDoc(),
        { set: "demo", tiles: level(384) },
        world(),
      );
      const lies = ({ tiles = [] }: MapDoc) =>
        tiles
          .map(({ id: _, ...tile }) =>
            JSON.stringify([tile, wayOf(tile as never)]),
          )
          .sort();
      const rule = ruleOf(kind, keep);
      const once = mirrorDoc(filled, rule, world());
      expect(new Set(lies(once)).size).toBe(once.tiles?.length);
      const twice = mirrorDoc(once, rule, world());
      expect(twice.tiles).toHaveLength(once.tiles?.length ?? 0);
      expect(mirrorDoc(twice, rule, world()).tiles).toHaveLength(
        once.tiles?.length ?? 0,
      );
    },
  );
});

describe("the patches of a map that is made symmetric", () => {
  const patch = (id: string, x: number, z: number, angle = 0): MapPatch => ({
    ...{ id, name: id, picture: `${id}.png`, x, z, angle },
    ...{ sizeX: 200, sizeZ: 100, blend: 16 },
  });
  const mirror = (
    kind: NamedSymmetry,
    keep: KeepSide["keep"],
    ...of: MapPatch[]
  ) =>
    mirrorDoc({ ...emptyMapDoc(), patches: of }, ruleOf(kind, keep), world())
      .patches ?? [];

  it("have their copies on top of them, and those of the other side go", () => {
    const [own, copy, ...more] = mirror(
      "eastWest",
      "west",
      patch("a", 200, 300, 20),
      patch("b", 800, 300),
    );
    expect(more).toEqual([]);
    expect(own).toEqual(patch("a", 200, 300, 20));
    expect(copy).toMatchObject({ x: 824, z: 300, angle: 340, mirror: true });
    expect(copy.id).not.toBe(own.id);
  });

  it("stay alone over the axis, whichever side they are more on", () => {
    const over = patch("a", 540, 300);
    expect(mirror("eastWest", "west", over)).toEqual([over]);
    expect(mirror("eastWest", "east", over)).toEqual([over]);
    const both = mirror("bothMirrors", "northWest", over);
    expect(both.map(({ x, z }) => [x, z])).toEqual([
      [540, 300],
      [540, 724],
    ]);
    expect(mirror("bothMirrors", "southWest", over)).toEqual([]);
  });
});

describe("Fill the map with a symmetry", () => {
  const fill = (kind: Symmetry, tiles: TileInfo[], way = UNTURNED) =>
    fillMap(emptyMapDoc(), { set: "demo", tiles, way }, world(kind));
  const isDiagonal = (kind: Symmetry) =>
    kind === "diagonal" || kind === "otherDiagonal";
  /** The tiles that reach over a diagonal, which no grid can keep clear of it. */
  const over = (doc: MapDoc, kind: Symmetry) =>
    (doc.tiles ?? []).filter((tile) => {
      const { sizeX, sizeZ } = world().sizeOf(tile);
      const [west, east] = [tile.x, tile.x + sizeX];
      const [low, high] =
        kind === "diagonal"
          ? [tile.z, tile.z + sizeZ]
          : [MAP - tile.z - sizeZ, MAP - tile.z];
      return isDiagonal(kind) && west < high && low < east;
    });

  it.each(
    KINDS.flatMap((kind) => [128, 256, 384, 512].map((size) => [kind, size])),
  )("gives equal heights on all sides, %s, tiles of %i", (kind, size) => {
    const symmetry = kind as Symmetry;
    const doc = fill(symmetry, level(size as number));
    const off = apart(doc, symmetry);
    const crossing = over(doc, symmetry);
    if (!isDiagonal(symmetry)) expect(off).toEqual([]);
    expect(off.filter((at) => !nearTiles(crossing, symmetry, at))).toEqual([]);
    // Every tile has a square on the map, and none lies over another.
    const covered = new Set<string>();
    for (const { x, z } of doc.tiles ?? []) {
      expect(covered.has(`${x} ${z}`)).toBe(false);
      covered.add(`${x} ${z}`);
      expect(Math.max(x, z)).toBeLessThan(MAP);
      expect(Math.min(x, z)).toBeGreaterThan(-(size as number));
    }
  });

  it.each(KINDS)("does so with a tile that is not square, %s", (kind) => {
    const doc = fill(kind, [grass], CLOCKWISE);
    const off = apart(doc, kind);
    if (!isDiagonal(kind)) expect(off).toEqual([]);
    expect(off.filter((at) => !nearTiles(over(doc, kind), kind, at))).toEqual(
      [],
    );
  });

  it.each(KINDS)("has no two alike side by side off the axis, %s", (kind) => {
    const alone = info("alone", 256, 256, { group: "alone" });
    const oblong = info("oblong", 256, 128, { group: "oblong" });
    /** Which stored corner each end of a side shows. */
    const ends = (tile: PlacedTile, corners: [number, number][]) => {
      const way = wayOf(tile);
      const last = { x: 1, z: 1 };
      return corners.map(([x, z]) => {
        const from = [0, 1].flatMap((x) => [0, 1].map((z) => ({ x, z })));
        const stored = from.find((one) => {
          const to = placeOf(one, last, way);
          return to.x === x && to.z === z;
        });
        return `${stored?.x} ${stored?.z}`;
      });
    };
    for (const [tile, ways] of [
      [alone, [UNTURNED]],
      [oblong, [UNTURNED, CLOCKWISE]],
    ] as const)
      for (const way of ways)
        for (let side = 1; side <= 12; side++) {
          const map = side * MAP;
          const on = {
            ...world(kind),
            ...{ width: map, height: map },
            find: () => ({ tile, markPictures: {} }),
            sizeOf: (one: PlacedTile) => sides(tile, wayOf(one)),
          };
          const turns = copyFolds(kind, 2, 2).length > 0;
          const quarter = isDiagonal(kind) || kind === "quarterTurn";
          // Its copies have another shape, so they do not meet it side by side.
          if (turns && quarter && tile === oblong) continue;
          const { tiles = [] } = fillMap(
            emptyMapDoc(),
            { set: "demo", tiles: [tile], way },
            on,
          );
          const at = new Map(tiles.map((one) => [`${one.x} ${one.z}`, one]));
          const { sizeX, sizeZ } = sides(tile, way);
          const imagesOf = ({ x, z }: PlacedTile) =>
            copyFolds(kind, map, map).map((fold) => {
              const to = fold({ x: x + sizeX / 2, z: z + sizeZ / 2 });
              return `${to.x - sizeX / 2} ${to.z - sizeZ / 2}`;
            });
          const bad = tiles.filter((one) => {
            const own = new Set(imagesOf(one));
            const beside = (
              key: string,
              mine: [number, number][],
              its: [number, number][],
            ) => {
              const next = at.get(key);
              if (!next || own.has(key)) return false;
              const [a, b] = [ends(one, mine), ends(next, its)];
              return a.join() === b.join() || sameWay(wayOf(one), wayOf(next));
            };
            return (
              beside(
                `${one.x + sizeX} ${one.z}`,
                [
                  [1, 0],
                  [1, 1],
                ],
                [
                  [0, 0],
                  [0, 1],
                ],
              ) ||
              beside(
                `${one.x} ${one.z + sizeZ}`,
                [
                  [0, 1],
                  [1, 1],
                ],
                [
                  [0, 0],
                  [1, 0],
                ],
              )
            );
          });
          expect(bad).toEqual([]);
        }
  });

  it("lays the tile as the author has it on the first side alone", () => {
    const lit = info("lit", 256, 256, { paintedLight: true });
    const { tiles = [] } = fill("centre", [lit], CLOCKWISE);
    for (const tile of tiles)
      expect(wayOf(tile)).toEqual(
        tile.x < MAP / 2 ? CLOCKWISE : { turn: 3, mirror: false },
      );
  });

  it("is what it was without one, and the same each time", () => {
    const plain = fill("none", level(256));
    expect(plain.tiles).toHaveLength(16);
    const again = fillMap(
      fill("eastWest", level(256)),
      { set: "demo", tiles: level(256) },
      world(),
    );
    const lies = ({ tiles }: MapDoc) =>
      tiles?.map(({ id: _, ...tile }) => tile);
    expect(lies(again)).toEqual(lies(plain));
  });
});

describe("a ring", () => {
  it("gives tiles no copies, and changes nothing else about them", () => {
    const put = (kind: Symmetry) =>
      placeTile(
        emptyMapDoc(),
        { set: "demo", tile: wood, at: { x: 0, z: 0 } },
        world(kind),
      ).doc;
    expect(put("ring4")).toEqual(put("none"));
  });

  it("is filled as a map with no symmetry", () => {
    const fill = (kind: Symmetry, tile: TileInfo) =>
      fillMap(emptyMapDoc(), { set: "demo", tiles: [tile] }, world(kind));
    for (const tile of [level(384)[0], grass])
      expect(fill("ring5", tile)).toEqual(fill("none", tile));
  });
});
