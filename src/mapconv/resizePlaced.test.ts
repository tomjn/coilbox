import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import { emptyMapDoc, type MapDoc, type PlacedTile } from "./mapDoc";
import { type Resized, resizeDoc, resizeStartRows } from "./resizePlaced";
import { withTiles } from "./tileEdits";
import { sides, wayOf } from "./tileTurn";

const WEST_AND_NORTH: Resized = {
  by: { x: 1024, z: 512 },
  from: { width: 1024, height: 1024 },
  to: { width: 2048, height: 2048 },
};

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
    { name: "tree", x: 64.25, z: 64.1, rot: 90 },
    { name: "tree", x: 448, z: 200, rot: 0 },
  ],
  source: "",
  licence: "",
};
const library = {
  find: (_set: string, id: string) =>
    id === "wood" ? { tile: wood, markPictures: {} } : undefined,
  sizeOf: (tile: PlacedTile) => sides(wood, wayOf(tile)),
};
const tile = (id: string, x: number, z: number, over = {}): PlacedTile => ({
  id,
  set: "demo",
  tile: "wood",
  x,
  z,
  height: 7,
  ...over,
});
const withFeatures = (
  doc: MapDoc,
  tiles: PlacedTile[],
  size: Resized["from"],
) => withTiles(doc, tiles, { ...library, ...size });

describe("what is placed on a map that gets larger", () => {
  it("moves each kind of thing, and no mark that is from its owner", () => {
    const marks = [{ picture: "p", x: 8, z: -8 }];
    const doc: MapDoc = {
      ...emptyMapDoc(),
      metalSpots: [{ x: 10, z: 20, metal: 2, marks }],
      features: [{ name: "geovent", x: 30, z: 40, rot: 90, marks }],
      groundMarks: [{ picture: "p", x: 50, z: 60 }],
      startBoxes: [
        {
          nameLong: "West",
          nameShort: "W",
          startPoints: [{ x: 1, z: 2 }],
          boxes: [
            [
              { x: 0, z: 0 },
              { x: 9, z: 9 },
            ],
          ],
        },
      ],
      later: { x: 1, z: 1 },
    };
    expect(resizeDoc(doc, WEST_AND_NORTH, library)).toEqual({
      ...doc,
      metalSpots: [{ x: 1034, z: 532, metal: 2, marks }],
      features: [{ name: "geovent", x: 1054, z: 552, rot: 90, marks }],
      groundMarks: [{ picture: "p", x: 1074, z: 572 }],
      startBoxes: [
        {
          nameLong: "West",
          nameShort: "W",
          startPoints: [{ x: 1025, z: 514 }],
          boxes: [
            [
              { x: 1024, z: 512 },
              { x: 1033, z: 521 },
            ],
          ],
        },
      ],
    });
  });

  it("moves a patch and changes nothing else in it", () => {
    const patch = {
      ...{ id: "p", name: "Road", picture: ".patches/a.png", x: 100.5, z: -20 },
      ...{ sizeX: 301, sizeZ: 200, angle: 30, blend: 16, mirror: true },
      // What a later coilbox can add.
      ...{ low: -10, high: 40 },
    };
    const doc: MapDoc = { ...emptyMapDoc(), patches: [patch] };
    expect(resizeDoc(doc, WEST_AND_NORTH, library).patches).toEqual([
      { ...patch, x: 1124.5, z: 492 },
    ]);
    const east = { ...WEST_AND_NORTH, by: { x: 0, z: 0 } };
    expect(resizeDoc(doc, east, library)).toEqual(doc);
  });

  it("moves tiles with their features and what the author took from them", () => {
    const tiles = [
      tile("t1", 0, 128),
      tile("t2", 512, 512, { turn: 1, taken: [0], fill: true }),
    ];
    const doc = withFeatures(emptyMapDoc(), tiles, WEST_AND_NORTH.from);
    expect(doc.features).toHaveLength(3);
    const next = resizeDoc(doc, WEST_AND_NORTH, library);
    expect(next.tiles).toEqual(
      tiles.map((one) => ({ ...one, x: one.x + 1024, z: one.z + 512 })),
    );
    expect(next.features).toEqual(
      doc.features.map((one) => ({ ...one, x: one.x + 1024, z: one.z + 512 })),
    );
    // The page puts features right for a new size, and there is nothing left for it to do.
    const { to } = WEST_AND_NORTH;
    expect(withFeatures(next, next.tiles ?? [], to)).toEqual(next);
  });

  it("shows the features of a tile that reached over the old edge", () => {
    const doc = withFeatures(
      emptyMapDoc(),
      [tile("t1", -256, 0)],
      WEST_AND_NORTH.from,
    );
    expect(doc.features).toHaveLength(1);
    const next = resizeDoc(doc, WEST_AND_NORTH, library);
    expect(next.features.map(({ x, z }) => [x, z])).toEqual([
      [1216, 712],
      [832.25, 576.1],
    ]);
  });

  it("moves a feature whose tile is gone or no longer has it", () => {
    const orphan = { name: "tree", x: 5, z: 6, rot: 0, tile: "t9" };
    const changed = { ...orphan, x: 70, tile: "t1", tileFeature: 0 };
    const doc: MapDoc = {
      ...emptyMapDoc(),
      tiles: [tile("t1", 0, 0)],
      features: [orphan, changed],
    };
    const { features } = resizeDoc(doc, WEST_AND_NORTH, library);
    expect(features).toContainEqual({ name: "tree", x: 1029, z: 518, rot: 0 });
    expect(features).toContainEqual({ name: "tree", x: 1094, z: 518, rot: 0 });
  });

  it("moves the features of a tile that cannot be read with it", () => {
    const lost = { name: "tree", x: 40, z: 50, rot: 0, tile: "t1" };
    const doc: MapDoc = {
      ...emptyMapDoc(),
      tiles: [tile("t1", 0, 0, { tile: "gone" })],
      features: [lost],
    };
    expect(resizeDoc(doc, WEST_AND_NORTH, library).features).toEqual([
      { ...lost, x: 1064, z: 562 },
    ]);
  });
});

describe("the start positions of the form", () => {
  it("move, and a row that does not read stays", () => {
    const rows = [
      { x: "100", z: "200.5" },
      { x: "", z: "" },
      { x: "12", z: "" },
    ];
    expect(resizeStartRows(rows, WEST_AND_NORTH.by)).toEqual([
      { x: "1124", z: "712.5" },
      rows[1],
      rows[2],
    ]);
  });
});
