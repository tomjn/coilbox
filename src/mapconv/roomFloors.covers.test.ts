import { describe, expect, it } from "vitest";
import { placedPiece } from "@/lego/indoorPieces";
import { coversOf } from "./floorCovers";
import { type FloorPaint, paintFor } from "./floorPaint";
import {
  box,
  flagshipShapes,
  LAYOUTS,
  militaryShapes,
  room,
} from "./layoutRooms";
import type { FloorMark, MapFeature, MapPoint, RoomShape } from "./mapDoc";
import { type RoomFloor, roomFloors } from "./roomFloors";
import { FLOOR, isInside, roomGrid, stateAt } from "./roomGrid";
import { ROOM_STYLES } from "./roomGround";
import { isRoom, SQUARE } from "./roomShapes";

const SIZE = { width: 80 * SQUARE, height: 48 * SQUARE };

const floorsOf = (
  shapes: RoomShape[],
  features: MapFeature[],
  { style = "military", seed = 1 } = {},
) => {
  const rooms = { height: 100, shapes, style, seed };
  return roomFloors(roomGrid(rooms, SIZE), rooms, { features, metalSpots: [] });
};
const piece = (name: string, x: number, z: number, rot = 0): MapFeature =>
  placedPiece(name, { x, z }, rot)[0];

/** Places along the lines of paint and round its shapes, at most 8 apart. */
const placesOf = (paint: FloorPaint): MapPoint[] => {
  const line = "fill" in paint ? [...paint.fill, paint.fill[0]] : paint.line;
  return line.slice(1).flatMap(([x, z], n) => {
    const [fromX, fromZ] = line[n];
    const parts = Math.ceil(Math.hypot(x - fromX, z - fromZ) / 8) || 1;
    return Array.from({ length: parts + 1 }, (_, k) => ({
      x: fromX + ((x - fromX) * k) / parts,
      z: fromZ + ((z - fromZ) * k) / parts,
    }));
  });
};
/** What may not be hidden in part. A lane and a border may go under something small. */
const WHOLE = new Set([
  ...["bays", "arrows", "code", "emblem", "chevrons", "stripes", "landing"],
]);
const hidden = (floors: RoomFloor[], features: MapFeature[]) => {
  const covers = coversOf({ features, metalSpots: [] });
  return floors.flatMap(({ shape, marks }) =>
    marks.flatMap((mark: FloorMark) => {
      const over = covers.filter(
        ({ isSmall }) => WHOLE.has(mark.is) || !isSmall,
      );
      const isHidden = paintFor(mark)
        .flatMap(placesOf)
        .some((at) => over.some(({ corners }) => isInside(corners, at)));
      return isHidden ? [`${shape} ${mark.id}`] : [];
    }),
  );
};
const baysOf = ([floor]: RoomFloor[]) =>
  floor.marks.find(({ is }) => is === "bays");

describe("a row of bays", () => {
  const hangar = (over: object = {}) => [
    { ...box("bay", [4, 4, 26, 18], { border: 128 }), use: "hangar", ...over },
  ];
  // Where the row is with nothing on the floor.
  const free = baysOf(floorsOf(hangar(), []));

  it("moves along its wall for a hatch, whole and in order", () => {
    if (!free) throw new Error("no bays");
    const features = [piece("hatch-big", free.x + 300, free.z)];
    const floors = floorsOf(hangar(), features);
    const row = baysOf(floors);
    expect(hidden(floors, features)).toEqual([]);
    expect(row?.text).toBe("1");
    expect(row?.count).toBeGreaterThan(0);
    // The metal under each bay went with it.
    const under = floors[0].zones.filter(({ id }) => id.startsWith("bay"));
    expect(under).toHaveLength(row?.count ?? 0);
  });

  it("is on another wall where a hatch lies in the middle of the longest", () => {
    // A room that has bays on its long walls alone.
    const { x, z, count } = free ?? { x: 0, z: 0, count: 0 };
    const features = [piece("hatch-big", x, z)];
    const floors = floorsOf(hangar(), features);
    const row = baysOf(floors);
    expect(hidden(floors, features)).toEqual([]);
    expect(row?.count).toBe(count);
    expect(Math.abs((row?.z ?? z) - z)).toBeGreaterThan(100);
  });

  it("has fewer bays, or none, where no wall has room for all", () => {
    // One wall is long enough, and the hatch is in its middle.
    const narrow = [
      { ...box("bay", [4, 4, 20, 11], { border: 128 }), use: "hangar" },
    ];
    const before = baysOf(floorsOf(narrow, []));
    if (!before) throw new Error("no bays");
    const features = [piece("hatch-big", 12 * SQUARE, 7.5 * SQUARE)];
    const floors = floorsOf(narrow, features);
    const row = baysOf(floors);
    expect(hidden(floors, features)).toEqual([]);
    expect(row?.count ?? 0).toBeLessThan(before.count ?? 0);
  });

  it("leaves the numbers of another room as they are", () => {
    const two = [
      ...hangar(),
      { ...box("other", [34, 4, 56, 18], { border: 128 }), use: "hangar" },
    ];
    const other = (features: MapFeature[]) =>
      floorsOf(two, features).find(({ shape }) => shape === "other");
    expect(other([piece("hatch-big", free?.x ?? 0, free?.z ?? 0)])).toEqual(
      other([]),
    );
  });

  it("stays where the author put it", () => {
    const own: FloorMark = {
      ...{ id: "mine", is: "bays", x: 900, z: 800, turn: 0, count: 2 },
    };
    const floors = floorsOf(hangar({ marks: [own] }), [
      piece("hatch-big", 900, 800),
    ]);
    expect(floors[0].marks).toEqual([own]);
  });
});

it("keeps the sign and the ring of a deck off what lies on it", () => {
  const deck = [
    room("drop", [
      ...([
        [0, 0],
        [40, 0],
        [40, 40],
        [0, 40],
      ] satisfies [number, number][]),
    ]),
    box("deck", [8, 8, 24, 20]),
  ].map((one, n) => (n ? one : { ...one, is: "drop" as const }));
  for (let seed = 1; seed < 40; seed += 1)
    for (const style of ["military", "dim"]) {
      const features = [
        piece("roof-antenna", 16 * SQUARE, 14 * SQUARE),
        piece("console", 16 * SQUARE, 10 * SQUARE),
        piece("hatch", 9.6 * SQUARE, 11 * SQUARE),
        piece("hatch", 14 * SQUARE, 18.4 * SQUARE),
      ];
      const floors = floorsOf(deck, features, { style, seed });
      expect(hidden(floors, features)).toEqual([]);
    }
});

describe("the layouts of the mockups", () => {
  const USES: Record<string, Record<string, string>> = {
    military: { bay: "hangar", mag: "storage", gate: "hall" },
    flagship: {
      ...{ engine: "lab", atrium: "command", gallery: "hall", reactor: "lab" },
      ...{ bridge: "command", stasis: "lab", hangar: "hangar" },
      armoury: "storage",
    },
  };
  for (const [layout, shapesOf] of [
    ["military", militaryShapes],
    ["flagship", flagshipShapes],
  ] as const)
    it(`have nothing under a piece that has to be seen whole: ${layout}`, () => {
      const shapes = shapesOf().map((shape) =>
        isRoom(shape) ? { ...shape, use: USES[layout][shape.id] } : shape,
      );
      const grid = roomGrid({ shapes }, SIZE);
      const features: MapFeature[] = [];
      LAYOUTS[layout].props(
        (name: string, across: number, down: number, rot = 0, up = 0) => {
          const at = { x: across * SQUARE, z: down * SQUARE };
          // The doors of the mockup are none of the pieces that maps have.
          if (name.startsWith("door-")) return;
          if (up >= 0 && stateAt(grid, at) === FLOOR)
            features.push(piece(name, at.x, at.z, rot));
        },
        layout,
      );
      expect(features.length).toBeGreaterThan(20);
      for (const style of ROOM_STYLES)
        for (let seed = 1; seed <= 12; seed += 1) {
          const floors = floorsOf(shapes, features, { style, seed });
          expect([style, seed, ...hidden(floors, features)]).toEqual([
            style,
            seed,
          ]);
        }
    });
});
