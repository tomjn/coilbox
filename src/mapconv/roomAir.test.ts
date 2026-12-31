import { describe, expect, it } from "vitest";
import type { MapPoint, Room, RoomDoor, RoomShape } from "./mapDoc";
import { airWays } from "./roomAir";
import { roomGrid } from "./roomGrid";
import { SQUARE } from "./roomShapes";

const SIZE = { width: 40 * SQUARE, height: 24 * SQUARE };
const at = (x: number, z: number): MapPoint => ({
  x: x * SQUARE,
  z: z * SQUARE,
});
const corners = (list: number[][]) =>
  list.map(([x, z], n) => ({ id: `c${n + 1}`, ...at(x, z) }));
const box = (
  id: string,
  [x, z, x1, z1]: number[],
  over: Partial<Room> = {},
): Room => ({
  ...{ id, kind: "room", is: "floor", border: SQUARE },
  corners: corners([
    [x, z],
    [x1, z],
    [x1, z1],
    [x, z1],
  ]),
  ...over,
});
/** A door in the middle of the east side of a room that is 8 squares deep. */
const east = (width: number, state = "open"): { doors: RoomDoor[] } => ({
  doors: [{ id: "d", from: "c2", at: 8, width, state }],
});
const hall = (id: string, width: number, points: number[][]): RoomShape => ({
  ...{ id, kind: "hall", is: "floor", border: SQUARE, width },
  points: corners(points),
});
const ways = (shapes: RoomShape[], ...starts: MapPoint[]) => {
  const { shutIn, largeShutIn, apart } = airWays(
    roomGrid({ shapes }, SIZE),
    starts,
  );
  return [shutIn.length, largeShutIn.length, !!apart];
};
const OUT = [0, 0, false];
const NONE = [1, 0, false];
const SMALL_ONLY = [0, 1, false];

describe("the way out of a room for aircraft", () => {
  const room = (over = {}) => [box("a", [4, 4, 12, 12], over)];
  const middle = at(8, 8);

  it("is a door that is open or broken and as wide as their wings", () => {
    expect(ways(room(), middle)).toEqual(NONE);
    for (const state of ["open", "broken", "of a later version"]) {
      expect(ways(room(east(96, state)), middle)).toEqual(SMALL_ONLY);
      expect(ways(room(east(192, state)), middle)).toEqual(OUT);
      expect(ways(room(east(320, state)), middle)).toEqual(OUT);
    }
    for (const state of ["shut", "barrier"])
      expect(ways(room(east(320, state)), middle)).toEqual(NONE);
  });

  it("is the same from every corner of the room", () => {
    for (const [x, z] of [
      [4.2, 4.2],
      [11.8, 4.2],
      [11.8, 11.8],
      [4.2, 11.8],
    ])
      expect(ways(room(east(192)), at(x, z))).toEqual(OUT);
  });

  it("goes through other rooms and halls, and each of their doors counts", () => {
    const next = (width: number, state: string, wide = 256) => [
      hall("h", wide, [
        [11, 8],
        [21, 8],
      ]),
      box("a", [4, 4, 12, 12]),
      box("b", [20, 4, 28, 12], east(width, state)),
    ];
    expect(ways(next(192, "open"), middle)).toEqual(OUT);
    expect(ways(next(96, "open"), middle)).toEqual(SMALL_ONLY);
    expect(ways(next(192, "shut"), middle)).toEqual(NONE);
    // The hall is too narrow for wings of 131, though its door is not.
    expect(ways(next(192, "open", 128), middle)).toEqual(SMALL_ONLY);
  });

  it("is a slanted door too", () => {
    const cut = (state: string, width = 192) => [
      box("a", [4, 4, 16, 16], {
        corners: [
          { id: "c1", ...at(4, 4) },
          { id: "c2", ...at(16, 4) },
          { id: "c3", ...at(16, 10) },
          { id: "c4", ...at(10, 16) },
          { id: "c5", ...at(4, 16) },
        ],
        doors: [{ id: "d", from: "c3", at: 6, width, state }],
      }),
    ];
    expect(ways(cut("open"), middle)).toEqual(OUT);
    expect(ways(cut("open", 96), middle)).toEqual(SMALL_ONLY);
    expect(ways(cut("shut"), middle)).toEqual(NONE);
  });

  it("is not asked for on a deck, on land or in a wall", () => {
    const deck = box("a", [4, 4, 12, 12], { border: undefined });
    expect(ways([deck], middle)).toEqual(OUT);
    expect(ways(room(), at(30, 20))).toEqual(OUT);
    expect(ways(room(), at(3.5, 8))).toEqual(OUT);
  });

  it("is told once for each start position", () => {
    expect(ways(room(), middle, at(6, 6))).toEqual([2, 0, false]);
    expect(ways(room(east(96)), middle, at(6, 6))).toEqual([0, 2, false]);
  });
});

describe("walls between two start positions", () => {
  const wall = (to: number) =>
    box("w", [18, 0, 20, to], { is: "solid", border: undefined });
  const [west, far] = [at(8, 8), at(30, 8)];

  it("cut the map in two where they go from end to end", () => {
    expect(ways([wall(24)], west, far)).toEqual([0, 0, true]);
    expect(ways([wall(23)], west, far)).toEqual(OUT);
    expect(ways([wall(24)], west, at(8, 20))).toEqual(OUT);
  });

  it("do not where a building in them has a way through", () => {
    const gate = (state: string) => [
      wall(24),
      hall("h", 256, [
        [18, 8],
        [20, 8],
      ]),
      box("r", [16, 4, 22, 12], {
        doors: [
          { id: "w", from: "c4", at: 8, width: 192, state: "open" },
          { id: "e", from: "c2", at: 8, width: 192, state },
        ],
      }),
    ];
    expect(ways(gate("open"), west, far)).toEqual(OUT);
    expect(ways(gate("shut"), west, far)).toEqual([0, 0, true]);
  });
});
