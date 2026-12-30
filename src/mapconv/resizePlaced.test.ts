import { describe, expect, it } from "vitest";
import type { TileInfo } from "./bindings";
import {
  emptyMapDoc,
  type Landform,
  type MapDoc,
  type MapPatch,
  type PlacedTile,
  type Room,
} from "./mapDoc";
import {
  NOTHING_LOST,
  needsFileStarts,
  type Resized,
  resizeDoc,
  resizedBy,
  resizeStartRows,
} from "./resizePlaced";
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
    expect(resizeDoc(doc, WEST_AND_NORTH, library).doc).toEqual({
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
    expect(resizeDoc(doc, WEST_AND_NORTH, library).doc.patches).toEqual([
      { ...patch, x: 1124.5, z: 492 },
    ]);
    const east = { ...WEST_AND_NORTH, by: { x: 0, z: 0 } };
    expect(resizeDoc(doc, east, library).doc).toEqual(doc);
  });

  it("moves tiles with their features and what the author took from them", () => {
    const tiles = [
      tile("t1", 0, 128),
      tile("t2", 512, 512, { turn: 1, taken: [0], fill: true }),
    ];
    const doc = withFeatures(emptyMapDoc(), tiles, WEST_AND_NORTH.from);
    expect(doc.features).toHaveLength(3);
    const { doc: next } = resizeDoc(doc, WEST_AND_NORTH, library);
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
    const { doc: next } = resizeDoc(doc, WEST_AND_NORTH, library);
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
    const { features } = resizeDoc(doc, WEST_AND_NORTH, library).doc;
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
    expect(resizeDoc(doc, WEST_AND_NORTH, library).doc.features).toEqual([
      { ...lost, x: 1064, z: 562 },
    ]);
  });
});

/** A map of 4 by 4 units with one unit cut off at the west and one at the south. */
const CUT = resizedBy(
  { width: 2048, height: 2048 },
  { west: -1, east: 0, north: 0, south: -1 },
);

describe("what is placed on a map that is cut", () => {
  const box = (corners: [number, number][]) =>
    corners.map(([x, z]) => ({ x, z }));
  const team = (nameShort: string, points: [number, number][], boxes = {}) => ({
    nameLong: nameShort,
    nameShort,
    startPoints: box(points),
    boxes: [],
    ...boxes,
  });

  it("drops and counts each kind of thing that is cut off", () => {
    const at = [
      { x: 511, z: 0 },
      // On the new edge.
      { x: 512, z: 1536 },
      { x: 900, z: 1537 },
      // Off the map before, so on no ground that is cut off.
      { x: -10, z: 40 },
    ];
    const kept = [
      { x: 0, z: 1536 },
      { x: -522, z: 40 },
    ];
    const doc: MapDoc = {
      ...emptyMapDoc(),
      metalSpots: at.map((one) => ({ ...one, metal: 2 })),
      features: at.map((one) => ({ ...one, name: "rock", rot: 0 })),
      groundMarks: at.map((one) => ({ ...one, picture: "p" })),
    };
    const { doc: next, lost } = resizeDoc(doc, CUT, library);
    expect(lost).toEqual({
      ...NOTHING_LOST,
      metalSpots: 2,
      features: 2,
      groundMarks: 2,
    });
    for (const all of [next.metalSpots, next.features, next.groundMarks])
      expect(all?.map(({ x, z }) => ({ x, z }))).toEqual(kept);
  });

  it("cuts a start box to the edge, and drops one that is gone and its team", () => {
    const whole = box([
      [600, 100],
      [900, 100],
      [900, 300],
    ]);
    const over = box([
      [256, 0],
      [768, 0],
      [768, 256],
      [256, 256],
    ]);
    const gone = box([
      [0, 0],
      [512, 0],
      [512, 256],
    ]);
    const doc: MapDoc = {
      ...emptyMapDoc(),
      startBoxes: [
        team("A", [[100, 100]], { boxes: [gone] }),
        team("B", [[700, 100]], { boxes: [whole, over, gone] }),
        team("C", []),
      ],
    };
    const { doc: next, lost } = resizeDoc(doc, CUT, library);
    expect(lost).toEqual({
      ...NOTHING_LOST,
      startPoints: 1,
      startBoxes: 2,
      boxesCut: 1,
      teams: 1,
    });
    expect(next.startBoxes.map((one) => one.nameShort)).toEqual(["B", "C"]);
    expect(next.startBoxes[0].boxes).toEqual([
      whole.map(({ x, z }) => ({ x: x - 512, z })),
      box([
        [0, 0],
        [256, 0],
        [256, 256],
        [0, 256],
      ]),
    ]);
  });

  it("keeps a tile while a part of it shows, and it is whole once it fits again", () => {
    const tiles = [
      // Its first feature is cut off, and its second is not.
      tile("t1", 384, 128),
      // Up against the new edge.
      tile("t2", 0, 512),
      tile("t3", 1024, 1536),
    ];
    const doc = withFeatures(emptyMapDoc(), tiles, CUT.from);
    expect(doc.features).toHaveLength(6);
    const { doc: next, lost } = resizeDoc(doc, CUT, library);
    expect(lost).toEqual({ ...NOTHING_LOST, tiles: 2, features: 5 });
    expect(next.tiles).toEqual([{ ...tiles[0], x: -128 }]);
    expect(next.features).toHaveLength(1);
    expect(withFeatures(next, next.tiles ?? [], CUT.to)).toEqual(next);

    const back = resizedBy(CUT.to, { west: 1, east: 0, north: 0, south: 1 });
    const again = resizeDoc(next, back, library);
    expect(again.lost).toEqual(NOTHING_LOST);
    expect(again.doc.tiles).toEqual([tiles[0]]);
    expect(again.doc.features).toHaveLength(2);
  });

  it("keeps a patch while a part of it shows, by how it lies and not by the box round it", () => {
    const patch = (id: string, x: number, z: number): MapPatch => ({
      ...{ id, name: id, picture: "a.png", x, z },
      ...{ sizeX: 200, sizeZ: 200, angle: 45, blend: 32 },
    });
    const patches = [
      // Its corner is 21 elmos over the corner of the new map.
      patch("corner", 512 - 60, 1536 + 60),
      // Only the box round it is.
      patch("box", 512 - 100, 1536 + 100),
      patch("on", 900, 700),
      patch("cut off", 100, 100),
      // On no ground that is cut off.
      patch("off", -400, 700),
    ];
    const doc: MapDoc = { ...emptyMapDoc(), patches };
    const { doc: next, lost } = resizeDoc(doc, CUT, library);
    expect(lost).toEqual({ ...NOTHING_LOST, patches: 2 });
    const kept = [patches[0], patches[2], patches[4]];
    expect(next.patches).toEqual(
      kept.map((one) => ({ ...one, x: one.x - 512 })),
    );
    const none = resizeDoc({ ...doc, patches: [patches[3]] }, CUT, library);
    expect("patches" in none.doc).toBe(false);
  });

  it("keeps a tile whose size is not known", () => {
    const doc = { ...emptyMapDoc(), tiles: [tile("t1", 0, 0)] };
    const { lost } = resizeDoc(doc, CUT, {
      find: () => undefined,
      sizeOf: () => ({ sizeX: 128, sizeZ: 128, guessed: true }),
    });
    expect(lost).toEqual(NOTHING_LOST);
  });

  it("puts everything back where it was when what was added is cut off", () => {
    const doc = withFeatures(
      {
        ...emptyMapDoc(),
        metalSpots: [{ x: 10.5, z: 20, metal: 2 }],
        startBoxes: [
          team("A", [[1, 2]], {
            boxes: [
              box([
                [0, 0],
                [9, 0],
                [9, 9],
              ]),
            ],
          }),
        ],
      },
      [tile("t1", 0, 128, { taken: [1] })],
      WEST_AND_NORTH.from,
    );
    const { doc: larger } = resizeDoc(doc, WEST_AND_NORTH, library);
    const back = resizedBy(WEST_AND_NORTH.to, {
      west: -2,
      east: 0,
      north: -1,
      south: -1,
    });
    expect(back.to).toEqual(WEST_AND_NORTH.from);
    const again = resizeDoc(larger, back, library);
    expect(again).toEqual({ doc, lost: NOTHING_LOST });
  });
});

describe("the start positions", () => {
  const NONE = { x: "", z: "" };

  it("move, and a team with none stays as it is typed", () => {
    const rows = [{ x: "100", z: "200.5" }, NONE, { x: "12", z: "" }];
    expect(resizeStartRows(rows, [], WEST_AND_NORTH)).toEqual({
      rows: [{ x: "1124", z: "712.5" }, rows[1], rows[2]],
      lost: 0,
    });
  });

  it("take the place that mapinfo.lua has for an empty row along", () => {
    const rows = [{ x: "100", z: "200" }, NONE, { x: "12", z: "" }];
    const inFile = [
      { x: 1, z: 1 },
      { x: 5, z: 6 },
      { x: 7, z: 8 },
      { x: 9, z: 9 },
    ];
    expect(resizeStartRows(rows, inFile, WEST_AND_NORTH).rows).toEqual([
      { x: "1124", z: "712" },
      { x: "1029", z: "518" },
      { x: "1031", z: "520" },
    ]);
    expect(needsFileStarts(rows)).toBe(true);
    expect(needsFileStarts(rows.slice(0, 1))).toBe(false);
  });

  it("are those of mapinfo.lua where the form has none", () => {
    const inFile = [{ x: 5, z: 6 }, null];
    expect(resizeStartRows(null, inFile, WEST_AND_NORTH).rows).toEqual([
      { x: "1029", z: "518" },
      NONE,
    ]);
    expect(resizeStartRows(null, [], WEST_AND_NORTH).rows).toBeNull();
    expect(needsFileStarts(null)).toBe(true);
  });

  it("go with the ground that is cut off, and each team that moves up keeps its own", () => {
    const rows = [{ x: "100", z: "100" }, NONE, { x: "600", z: "100" }];
    const first = { x: 100, z: 100 };
    expect(
      resizeStartRows(rows, [first, { x: 700, z: 50 }, first], CUT),
    ).toEqual({
      rows: [
        { x: "188", z: "50" },
        { x: "88", z: "100" },
      ],
      lost: 1,
    });
    // Those of the file are counted too.
    expect(resizeStartRows(rows, [first, first], CUT)).toEqual({
      rows: [{ x: "88", z: "100" }],
      lost: 2,
    });
  });

  it("leave out a team with none once teams move up, so it takes no other's place", () => {
    const rows = [{ x: "100", z: "100" }, NONE, { x: "600", z: "100" }];
    expect(resizeStartRows(rows, [{ x: 100, z: 100 }], CUT)).toEqual({
      rows: [{ x: "88", z: "100" }],
      lost: 1,
    });
    // No team before it is gone, so it still has its own number.
    expect(resizeStartRows([NONE, rows[0]], [], CUT)).toEqual({
      rows: [NONE],
      lost: 1,
    });
  });
});

describe("the points of overlays", () => {
  const overlay = (points: object[]) => ({
    key: "oil",
    color: "#000000",
    kinds: [],
    points: points as NonNullable<MapDoc["overlays"]>[number]["points"],
  });
  // A `marks` is a field that coilbox does not know.
  const held = { rot: 90, value: 5, chosen: true as const, marks: [null] };

  // A point 100 elmos in from each side of a 2048 map.
  const SIDES = [
    { x: 100, z: 1024 },
    { x: 1948, z: 1024 },
    { x: 1024, z: 100 },
    { x: 1024, z: 1948 },
  ].map((at) => ({ ...at, rot: 0 }));
  const none = { west: 0, east: 0, north: 0, south: 0 };

  it.each([
    ["west", 0, { x: -512, z: 0 }],
    ["east", 1, { x: 0, z: 0 }],
    ["north", 2, { x: 0, z: -512 }],
    ["south", 3, { x: 0, z: 0 }],
  ])("cuts and adds ground on the %s", (side, edge, by) => {
    const doc = { ...emptyMapDoc(), overlays: [overlay(SIDES)] };
    for (const units of [-1, 1]) {
      const change = resizedBy(
        { width: 2048, height: 2048 },
        { ...none, [side]: units },
      );
      const { doc: next, lost } = resizeDoc(doc, change, library);
      const kept = SIDES.filter((_, i) => units > 0 || i !== edge);
      // Ground added or cut on the west or north moves what stays.
      expect(next.overlays?.[0].points).toEqual(
        kept.map((at) => ({
          ...at,
          x: at.x - units * by.x,
          z: at.z - units * by.z,
        })),
      );
      expect(lost.overlayPoints).toBe(units > 0 ? 0 : 1);
    }
  });

  it("moves them, and drops and counts those cut off", () => {
    const doc: MapDoc = {
      ...emptyMapDoc(),
      overlays: [
        overlay([
          { x: 511, z: 0, ...held },
          { x: 600, z: 100, ...held },
        ]),
        overlay([{ x: 900, z: 1537, ...held }]),
      ],
    };
    const { doc: next, lost } = resizeDoc(doc, CUT, library);
    expect(lost).toEqual({ ...NOTHING_LOST, overlayPoints: 2 });
    expect(next.overlays).toEqual([
      overlay([{ x: 88, z: 100, ...held }]),
      overlay([]),
    ]);
  });
});

describe("ramps and paths", () => {
  const ramp = (
    id: string,
    x: number,
    z: number,
    group?: string,
  ): Landform => ({
    ...{ id, kind: "ramp", width: 100, side: 50, runIn: 20, runOut: 20 },
    from: { x, z, height: 5 },
    to: { x: x + 200, z, height: 80 },
    ...(group !== undefined && { group }),
  });
  const path = (id: string, x: number, z: number): Landform => ({
    ...{
      id,
      kind: "path",
      curved: false,
      mode: "change",
      amount: 5,
      height: 0,
    },
    points: [
      { x, z, height: 0 },
      { x: x + 200, z, height: 0, width: 60 },
    ],
    ...{ width: 40, side: 20, rough: { strength: 10, size: 64, seed: 1 } },
  });
  const SMALLER: Resized = {
    by: { x: 0, z: 0 },
    from: { width: 1024, height: 1024 },
    to: { width: 512, height: 1024 },
  };

  it("go with the ground, and keep their heights", () => {
    const doc = {
      ...emptyMapDoc(),
      landforms: [ramp("a", 100, 300), path("b", 0, 9)],
    };
    const { doc: next, lost } = resizeDoc(doc, WEST_AND_NORTH, library);
    expect(next.landforms).toEqual([
      ramp("a", 1124, 812),
      path("b", 1024, 521),
    ]);
    expect(lost).toEqual(NOTHING_LOST);
  });

  it("go with the ground that is cut off, but not while a part of them shows", () => {
    const landforms = [
      ramp("a", 500, 300, "g"),
      ramp("b", 540, 300, "g"),
      path("c", 535, 300),
      path("d", 575, 300),
    ];
    const doc = { ...emptyMapDoc(), landforms };
    const { doc: next, lost } = resizeDoc(doc, SMALLER, library);
    // Alone now, `a` is in no group.
    expect(next.landforms).toEqual([ramp("a", 500, 300), path("c", 535, 300)]);
    expect(lost).toEqual({ ...NOTHING_LOST, ramps: 1, paths: 1 });
  });
});

describe("rooms", () => {
  const room = (id: string, x: number, z: number, over = {}): Room => ({
    ...{ id, kind: "room", is: "floor" },
    corners: [
      { id: "c1", x, z },
      { id: "c2", x: x + 256, z },
      { id: "c3", x: x + 256, z: z + 256 },
      { id: "c4", x, z: z + 256 },
    ],
    ...over,
  });
  const door = { id: "d", from: "c1", at: 4, width: 96, state: "open" };
  const ramp = { id: "r", kind: "ramp", level: 1 };

  it("move with the ground, and their doors with them", () => {
    const rooms = {
      height: 9,
      shapes: [room("a", 64, 128, { doors: [door] }), ramp],
    };
    const { doc, lost } = resizeDoc(
      { ...emptyMapDoc(), rooms },
      WEST_AND_NORTH,
      library,
    );
    expect(doc.rooms).toEqual({
      ...{ height: 9, shapes: [room("a", 1088, 640, { doors: [door] }), ramp] },
    });
    expect(lost).toEqual(NOTHING_LOST);
  });

  it("of a later version move too if they have their places as rooms do", () => {
    const later = (x: number, z: number) => ({
      ...{ id: "r", kind: "ramp", level: 1 },
      points: [{ id: "c1", x, z, rise: 2 }],
    });
    const rooms = { height: 9, shapes: [later(64, 128)] };
    const { doc } = resizeDoc(
      { ...emptyMapDoc(), rooms },
      WEST_AND_NORTH,
      library,
    );
    expect(doc.rooms?.shapes).toEqual([later(1088, 640)]);
  });

  it("go with their doors when nothing of them is on the map", () => {
    const shapes = [
      room("a", 0, 0, { doors: [door, { ...door, id: "e" }] }),
      // Half of it is left, and it is whole again on a larger map.
      room("b", 384, 0, { doors: [{ ...door, id: "f" }] }),
      // Was off the map before.
      room("c", -640, 0),
    ];
    const doc = { ...emptyMapDoc(), rooms: { height: 9, shapes } };
    const cut = resizedBy(
      { width: 1024, height: 1024 },
      { west: -1, east: 0, north: 0, south: 0 },
    );
    const { doc: next, lost } = resizeDoc(doc, cut, library);
    expect(next.rooms?.shapes.map(({ id }) => id)).toEqual(["b", "c"]);
    expect(lost).toEqual({ ...NOTHING_LOST, rooms: 1, doors: 2 });
  });
});
