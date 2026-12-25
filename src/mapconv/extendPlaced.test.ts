import { describe, expect, it } from "vitest";
import type { Extension, ExtensionWay, TileInfo } from "./bindings";
import { extendDoc, extendStartRows } from "./extendPlaced";
import { EXTENSION_WAYS, extended } from "./extendSides";
import {
  emptyMapDoc,
  type MapDoc,
  type MapPatch,
  type MapPoint,
  type PlacedTile,
} from "./mapDoc";
import { patchCorners } from "./patchEdits";
import { SIDES } from "./resizeSides";
import { withTiles } from "./tileEdits";
import { sides, wayOf } from "./tileTurn";

const SIZE = { width: 1024, height: 2048 };
const wood: TileInfo = {
  id: "wood",
  name: "wood",
  world: "Demo",
  sizeX: 512,
  sizeZ: 256,
  baseHeight: 5,
  lowest: 0,
  highest: 0,
  features: [
    { name: "tree", x: 64.25, z: 64.5, rot: 90 },
    { name: "tree", x: 448, z: 200, rot: 0 },
  ],
  source: "",
  licence: "",
};
const library = {
  find: (_set: string, id: string) =>
    id === "wood" ? { tile: wood, markPictures: {} } : undefined,
  sizeOf: (tile: PlacedTile) => ({
    ...sides(wood, wayOf(tile)),
    ...(tile.tile === "lost" && { guessed: true }),
  }),
};
const tile = (id: string, x: number, z: number, over = {}): PlacedTile => ({
  ...{ id, set: "demo", tile: "wood", x, z, height: 7 },
  ...over,
});
const patch = (id: string, over: Partial<MapPatch> = {}): MapPatch => ({
  ...{ id, name: id, picture: "a.png", x: 300, z: 700 },
  ...{ sizeX: 300, sizeZ: 200, angle: 30, blend: 16 },
  ...over,
});
const withFeatures = (doc: MapDoc, tiles: PlacedTile[]) =>
  withTiles(doc, tiles, { ...library, ...SIZE });
const east = (way: ExtensionWay, gap: number): Extension => ({
  side: "east",
  way,
  gap,
});
const extend = (doc: MapDoc, extension: Extension) =>
  extendDoc(doc, extension, SIZE, library);
const places = (all: readonly MapPoint[]) => all.map(({ x, z }) => [x, z]);

describe("what is placed on a map that is extended with a copy", () => {
  const marks = [{ picture: "p", x: 8, z: -6 }];
  const doc: MapDoc = {
    ...emptyMapDoc(),
    symmetry: "diagonal",
    metalSpots: [{ x: 100, z: 200, metal: 2, marks }],
    features: [{ name: "geovent", x: 300, z: 400, rot: 30, marks }],
    groundMarks: [{ picture: "p", x: 50, z: 60 }],
    startBoxes: [
      {
        nameLong: "West",
        nameShort: "W",
        startPoints: [{ x: 10, z: 20 }],
        boxes: [
          [
            { x: 0, z: 0 },
            { x: 90, z: 0 },
            { x: 90, z: 50 },
          ],
        ],
      },
    ],
  };

  it.each([
    ["mirrored", (x: number, z: number) => [3072 - x, z], 330, [-8, -6]],
    ["turned", (x: number, z: number) => [3072 - x, 2048 - z], 210, [-8, 6]],
    ["repeated", (x: number, z: number) => [x + 2048, z], 30, [8, -6]],
  ] as const)("is %s to the east", (way, at, rot, mark) => {
    const { doc: next } = extend(doc, east(way, 2));
    // The author's own stays as it is, and first.
    expect(next.metalSpots[0]).toEqual(doc.metalSpots[0]);
    expect(next.features[0]).toEqual(doc.features[0]);
    expect(next.startBoxes[0]).toEqual(doc.startBoxes[0]);
    const turned = [{ picture: "p", x: mark[0], z: mark[1] }];
    const place = (x: number, z: number) => {
      const [toX, toZ] = at(x, z);
      return { x: toX, z: toZ };
    };
    expect(next.metalSpots.slice(1)).toEqual([
      { ...place(100, 200), metal: 2, marks: turned },
    ]);
    expect(next.features.slice(1)).toEqual([
      { name: "geovent", ...place(300, 400), rot, marks: turned },
    ]);
    expect(next.groundMarks?.slice(1)).toEqual([
      { picture: "p", ...place(50, 60) },
    ]);
    const names = {
      mirrored: { nameLong: "North east", nameShort: "NE" },
      turned: { nameLong: "South east", nameShort: "SE" },
      repeated: { nameLong: "North", nameShort: "N" },
    };
    expect(next.startBoxes.slice(1)).toEqual([
      {
        ...names[way],
        startPoints: [place(10, 20)],
        boxes: [[place(0, 0), place(90, 0), place(90, 50)]],
      },
    ]);
    const symmetry = {
      mirrored: "eastWest",
      turned: "centre",
      repeated: "none",
    };
    expect(next.symmetry).toBe(symmetry[way]);
  });

  it.each(
    SIDES.flatMap((side) =>
      EXTENSION_WAYS.map((way): Extension => ({ side, way, gap: 2 })),
    ),
  )(
    "has tiles and patches to the $side, $way, where the ground is",
    (extension) => {
      const { own, copy, resized } = extended(extension, SIZE);
      const tiles = [
        tile("t1", 128, 256, { taken: [1], fill: true }),
        tile("t2", 512, 1024, { turn: 1, mirror: true, height: 9 }),
      ];
      const before = withFeatures(
        {
          ...emptyMapDoc(),
          patches: [patch("a"), patch("b", { mirror: true })],
        },
        tiles,
      );
      const { doc: next, notes } = extend(before, extension);
      expect(notes.over).toEqual({ tiles: 0, patches: 0 });
      expect(next.tiles).toHaveLength(4);
      const [first, second, ...originals] = next.tiles ?? [];
      expect(originals).toEqual(
        tiles.map((one) => ({ ...one, x: one.x + own.x, z: one.z + own.z })),
      );
      // Ids of their own, and all else of the tile's.
      expect(new Set(next.tiles?.map(({ id }) => id)).size).toBe(4);
      expect(first).toMatchObject({ height: 7, taken: [1], fill: true });
      expect(second.height).toBe(9);
      for (const [n, copied] of [first, second].entries()) {
        const was = library.sizeOf(originals[n]);
        const is = library.sizeOf(copied);
        const corners = [
          copy.at(originals[n]),
          copy.at({
            x: originals[n].x + was.sizeX,
            z: originals[n].z + was.sizeZ,
          }),
        ];
        expect(copied.x).toBe(Math.min(...corners.map(({ x }) => x)));
        expect(copied.z).toBe(Math.min(...corners.map(({ z }) => z)));
        expect(copied.x + is.sizeX).toBe(
          Math.max(...corners.map(({ x }) => x)),
        );
        expect(copied.z % 128).toBe(0);
      }
      // Each feature of a tile has its copy, which is the copied tile's.
      expect(next.features).toHaveLength(6);
      const own3 = next.features.filter((one) =>
        originals.some(({ id }) => id === one.tile),
      );
      expect(own3).toHaveLength(3);
      for (const one of own3) {
        const at = copy.at(one);
        const twin = next.features.find(
          ({ x, z }) => Math.hypot(x - at.x, z - at.z) < 0.01,
        );
        expect([first.id, second.id]).toContain(twin?.tile);
      }
      // The page puts features right for a new size, and there is nothing left for it to do.
      const again = withTiles(next, next.tiles ?? [], {
        ...library,
        ...resized.to,
      });
      expect(again).toEqual(next);

      expect(next.patches).toHaveLength(4);
      const [copyA, copyB, ownA, ownB] = next.patches ?? [];
      expect([ownA.id, ownB.id]).toEqual(["a", "b"]);
      expect(new Set([copyA.id, copyB.id, "a", "b"]).size).toBe(4);
      const near = (a: MapPoint[], b: MapPoint[]) =>
        a.every((one) =>
          b.some((to) => Math.hypot(one.x - to.x, one.z - to.z) < 0.01),
        );
      expect(near(patchCorners(ownA).map(copy.at), patchCorners(copyA))).toBe(
        true,
      );
      expect(near(patchCorners(ownB).map(copy.at), patchCorners(copyB))).toBe(
        true,
      );
    },
  );

  it("has one of each at the join, and two where there is a gap", () => {
    const edge = { x: 1023.8, z: 100 };
    const onEdge: MapDoc = {
      ...emptyMapDoc(),
      metalSpots: [
        { ...edge, metal: 2 },
        { x: 1020, z: 300, metal: 2 },
      ],
      features: [
        { name: "tree", ...edge, rot: 0 },
        // Another thing where the copy of the first lands.
        { name: "rock", x: 0, z: 1948, rot: 0 },
      ],
      groundMarks: [{ picture: "p", ...edge }],
    };
    const joined = extend(onEdge, east("mirrored", 0)).doc;
    expect(joined.metalSpots.map(({ x }) => x)).toEqual([1023.8, 1020, 1028]);
    expect(joined.features.map(({ x }) => x)).toEqual([1023.8, 0, 2048]);
    expect(joined.groundMarks).toHaveLength(1);
    // One that was off the map can be where a copy lands, far from the join.
    const off: MapDoc = {
      ...emptyMapDoc(),
      metalSpots: [
        { x: 1500, z: 40, metal: 1 },
        { x: 548, z: 40, metal: 2 },
      ],
    };
    expect(extend(off, east("mirrored", 0)).doc.metalSpots).toEqual(
      off.metalSpots,
    );
    const apart = extend(onEdge, east("mirrored", 2)).doc;
    expect(apart.metalSpots).toHaveLength(4);
    expect(apart.features).toHaveLength(4);
    expect(apart.groundMarks).toHaveLength(2);
  });

  it("gives no copy to what is off the map, which could land on it", () => {
    const off: MapDoc = {
      ...emptyMapDoc(),
      metalSpots: [{ x: 1100, z: 5, metal: 2 }],
      tiles: [tile("t1", 1024, 0)],
      patches: [patch("p", { x: 1400 })],
    };
    const { doc: next } = extend(off, east("mirrored", 0));
    expect(next.metalSpots).toHaveLength(1);
    expect(next.tiles).toHaveLength(1);
    expect(next.patches).toHaveLength(1);
  });

  it("counts what reaches over the edge, and puts every copy under it", () => {
    const over: MapDoc = {
      ...emptyMapDoc(),
      tiles: [tile("t1", 768, 0), tile("t2", 0, 512), tile("t3", -128, 1024)],
      patches: [patch("p", { x: 1000 }), patch("q")],
    };
    const { doc: next, notes } = extend(over, east("mirrored", 0));
    expect(notes.over).toEqual({ tiles: 1, patches: 1 });
    expect(places(next.tiles ?? [])).toEqual([
      [768, 0],
      [1536, 512],
      [1664, 1024],
      [768, 0],
      [0, 512],
      [-128, 1024],
    ]);
    expect(next.tiles?.slice(3).map(({ id }) => id)).toEqual([
      "t1",
      "t2",
      "t3",
    ]);
    expect(next.patches?.slice(2).map(({ id }) => id)).toEqual(["p", "q"]);
    // The copy of a repeated one that reaches over the west lies on the map.
    expect(extend(over, east("repeated", 0)).notes.over.tiles).toBe(2);
    // A gap takes the parts that reach over.
    expect(extend(over, east("mirrored", 2)).notes.over).toEqual({
      tiles: 0,
      patches: 0,
    });
  });

  it("copies the features of a tile that cannot be read, and no tile of unknown size", () => {
    const gone = tile("t1", 128, 128, { tile: "gone" });
    const doc: MapDoc = {
      ...emptyMapDoc(),
      tiles: [gone, tile("t2", 0, 512, { tile: "lost" })],
      features: [{ name: "tree", x: 150, z: 160, rot: 90, tile: "t1" }],
    };
    const { doc: next, notes } = extend(doc, east("mirrored", 0));
    expect(notes.unread).toBe(1);
    expect(next.tiles).toHaveLength(3);
    expect(next.features).toEqual([
      doc.features[0],
      { name: "tree", x: 1898, z: 160, rot: 270, tile: next.tiles?.[0].id },
    ]);
    const repeated = extend(doc, east("repeated", 0));
    expect(repeated.notes.unread).toBe(0);
    expect(repeated.doc.tiles).toHaveLength(4);
  });

  it("copies a feature that the author took from its tile, and it does not come back", () => {
    const own = withFeatures(emptyMapDoc(), [tile("t1", 0, 0)]);
    const moved = own.features.map((one) =>
      one.tileFeature === 0 ? { ...one, x: 90 } : one,
    );
    const { doc: next } = extend(
      { ...own, features: moved },
      east("mirrored", 0),
    );
    expect(places(next.features).sort((a, b) => a[0] - b[0])).toEqual([
      [90, 64.5],
      [448, 200],
      [1600, 200],
      [1958, 64.5],
    ]);
  });

  it("says when light that is painted in a tile falls the wrong way", () => {
    const lit = {
      ...library,
      find: () => ({ tile: { ...wood, paintedLight: true }, markPictures: {} }),
    };
    const doc = { ...emptyMapDoc(), tiles: [tile("t1", 0, 0)] };
    const wrong = (extension: Extension) =>
      extendDoc(doc, extension, SIZE, lit).notes.wrongLight;
    expect(wrong(east("mirrored", 0))).toBe(true);
    expect(wrong(east("turned", 0))).toBe(true);
    expect(wrong(east("repeated", 0))).toBe(false);
    expect(wrong({ side: "south", way: "mirrored", gap: 0 })).toBe(false);
  });
});

describe("the start positions of a map that is extended", () => {
  const rows = [
    { x: "100", z: "200" },
    { x: "", z: "" },
    { x: "300", z: "40" },
  ];

  it("have those of the copy after them, in the same order", () => {
    const west: Extension = { side: "west", way: "mirrored", gap: 0 };
    expect(extendStartRows(rows, [], west, SIZE)).toEqual([
      { x: "1124", z: "200" },
      { x: "1324", z: "40" },
      { x: "924", z: "200" },
      { x: "724", z: "40" },
    ]);
  });

  it("leave out an empty row, which would hide the teams after it", () => {
    const empty = { x: "", z: "" };
    const [first, , last] = rows;
    const expected = ["100", "300", "1948", "1748"];
    for (const list of [
      [first, last, empty],
      [first, empty, last],
      [first, last, { x: "5", z: "" }],
    ]) {
      const next = extendStartRows(list, [], east("mirrored", 0), SIZE);
      expect(next?.map(({ x }) => x)).toEqual(expected);
    }
  });

  it("take the place that mapinfo.lua has for an empty row along", () => {
    const inFile = [null, { x: 7, z: 8 }];
    const next = extendStartRows(rows, inFile, east("repeated", 0), SIZE);
    expect(next?.map(({ x }) => x)).toEqual([
      "100",
      "7",
      "300",
      "1124",
      "1031",
      "1324",
    ]);
    expect(
      extendStartRows(null, [{ x: 5, z: 6 }], east("mirrored", 0), SIZE),
    ).toEqual([
      { x: "5", z: "6" },
      { x: "2043", z: "6" },
    ]);
    expect(extendStartRows(null, [], east("mirrored", 0), SIZE)).toBeNull();
  });

  it("have one team at the join", () => {
    const edge = [{ x: "1024", z: "5" }, ...rows.slice(0, 1)];
    expect(extendStartRows(edge, [], east("mirrored", 0), SIZE)).toHaveLength(
      3,
    );
    expect(extendStartRows(edge, [], east("mirrored", 2), SIZE)).toHaveLength(
      4,
    );
  });
});
