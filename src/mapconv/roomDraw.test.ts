import { describe, expect, it } from "vitest";
import type { Hall, MapPoint, Room, RoomShape } from "./mapDoc";
import { emptyMapDoc } from "./mapDoc";
import {
  doorSpot,
  edgePieces,
  gridOf,
  isShallow,
  laidAs,
  layOf,
  nextCorner,
  nextPoints,
  outlinePieces,
  reachingFloor,
  shapeAt,
  shapeNames,
} from "./roomDraw";
import { addDoor } from "./roomEdits";
import { roomGrid, roomRuns } from "./roomGrid";
import { SQUARE } from "./roomShapes";

const SIZE = { width: 24 * SQUARE, height: 16 * SQUARE };
const at = (x: number, z: number): MapPoint => ({
  x: x * SQUARE,
  z: z * SQUARE,
});
const squares = ({ x, z }: MapPoint) => [x / SQUARE, z / SQUARE];

const box = (
  id: string,
  [x, z, x1, z1]: number[],
  over: Partial<Room> = {},
): Room => ({
  ...{ id, kind: "room", is: "floor", border: SQUARE },
  corners: [at(x, z), at(x1, z), at(x1, z1), at(x, z1)].map((one, n) => ({
    ...{ id: `c${n + 1}`, ...one },
  })),
  ...over,
});
const hall = (id: string, points: MapPoint[], over = {}): Hall => ({
  ...{ id, kind: "hall", is: "floor", border: SQUARE, width: 128 },
  points: points.map((one, n) => ({ id: `c${n + 1}`, ...one })),
  ...over,
});
const lay = (...shapes: RoomShape[]) => roomGrid({ shapes }, SIZE);

/** What the door comes to that a click at a place puts down. */
function doorFrom(shapes: RoomShape[], pointer: MapPoint, width = 96) {
  const spot = doorSpot({ shapes }, lay(...shapes), pointer, width);
  if (!spot) return null;
  const { shape, ...on } = spot;
  const doc = { ...emptyMapDoc(), rooms: { height: 0, shapes } };
  const made = addDoor(doc, shape, SIZE, { ...on, width, state: "open" });
  const [door] = gridOf({ shapes: made.rooms?.shapes ?? [] }, SIZE).doors;
  const { trouble } = door;
  return { ...door, trouble, ends: [squares(door.from), squares(door.to)] };
}

describe("the next corner", () => {
  it.each([
    [at(9.2, 2.3), [9, 2]],
    [at(2.4, 7.1), [2, 7]],
    [at(5.9, 6.2), [6, 6]],
    [at(0.1, 3.8), [0, 4]],
  ])("goes to the nearest straight or slanted line", (pointer, to) => {
    expect(squares(nextCorner(at(2, 2), pointer))).toEqual(to);
  });

  it("stays at the last one for a pointer that is still there", () => {
    expect(nextCorner(at(2, 2), at(2.3, 2.2))).toEqual(at(2, 2));
  });
});

describe("a hall", () => {
  const rooms = [box("a", [2, 2, 6, 6]), box("b", [12, 8, 18, 14])];

  it("goes on through the wall that it stops in", () => {
    const grid = lay(box("a", [2, 2, 6, 6]), box("b", [12, 2, 18, 6]));
    expect(reachingFloor([at(7, 4), at(11, 4)], grid)).toEqual([
      at(6, 4),
      at(12, 4),
    ]);
  });

  it("does not go on over land", () => {
    const grid = lay(...rooms);
    expect(reachingFloor([at(4, 4), at(9, 4)], grid)).toEqual([
      at(4, 4),
      at(9, 4),
    ]);
  });

  it("bends to a floor that one line does not reach", () => {
    const grid = lay(box("a", [2, 2, 6, 6]), box("b", [14, 6, 20, 10]));
    const to = nextPoints(at(4, 4), at(17.1, 7.8), grid);
    expect(to.map(squares)).toEqual([
      [17, 4],
      [17, 8],
    ]);
  });

  it("stays straight where that reaches the floor, or none is under the pointer", () => {
    const grid = lay(box("a", [2, 2, 6, 6]), box("b", [12, 2, 18, 6]));
    expect(nextPoints(at(4, 4), at(15, 5.2), grid)).toEqual([at(15, 4)]);
    expect(nextPoints(at(4, 4), at(10, 8), grid)).toHaveLength(1);
  });
});

describe("where a door goes", () => {
  it("goes across the hall under the pointer", () => {
    const shapes = [
      box("a", [2, 2, 6, 6]),
      box("b", [14, 2, 18, 6]),
      hall("h", [at(4, 4), at(16, 4)]),
    ];
    expect(doorFrom(shapes, at(10, 4.3))).toMatchObject({
      ...{ shape: "h", trouble: undefined },
      ends: [
        [10, 3],
        [10, 5],
      ],
    });
  });

  it("goes to where a hall leaves a room for a pointer in the room", () => {
    const shapes = [box("a", [2, 2, 8, 6]), hall("h", [at(5, 4), at(14, 4)])];
    const door = doorFrom(shapes, at(6.5, 4));
    expect(door?.shape).toBe("h");
    expect(door?.trouble).toBeUndefined();
    expect(door?.ends[0][0]).toBeGreaterThanOrEqual(8);
  });

  it("goes to the nearest wall of a room, and to none that is far", () => {
    const shapes = [box("a", [2, 2, 12, 12])];
    expect(doorFrom(shapes, at(7, 2.6))).toMatchObject({
      ...{ shape: "a", trouble: undefined },
      ends: [
        [6, 2],
        [8, 2],
      ],
    });
    expect(doorFrom(shapes, at(7, 7))).toBeNull();
  });

  it("fills the opening of a deck in place of its edge over a drop", () => {
    const shapes = [
      box("drop", [0, 0, 24, 16], { is: "drop", border: undefined }),
      box("a", [2, 2, 8, 6], { border: undefined }),
      box("b", [4, 6, 6, 10], { border: undefined }),
      box("c", [2, 10, 8, 14], { border: undefined }),
    ];
    const door = doorFrom(shapes, at(5.8, 7.5));
    expect(door).toMatchObject({ shape: "b", trouble: undefined });
    expect(door?.ends.map(([, z]) => z)).toEqual([6, 6]);
  });

  it("fills a gate to the land", () => {
    const shapes = [
      box("a", [4, 4, 12, 12]),
      box("land", [0, 6, 4, 10], { is: "land", border: undefined }),
    ];
    const door = doorFrom(shapes, at(4.5, 8), 192);
    expect(door).toMatchObject({ clear: 192, trouble: undefined });
    expect(door?.ends.map(([x]) => x)).toEqual([4, 4]);
  });
});

describe("what a shape is", () => {
  it("is laid as what was chosen, and keeps how thick its walls are", () => {
    expect(layOf(box("a", [0, 0, 4, 4]))).toBe("walled");
    expect(layOf(box("a", [0, 0, 4, 4], laidAs("deck")))).toBe("deck");
    expect(laidAs("walled", 128)).toEqual({ is: "floor", border: 128 });
    expect(layOf(box("a", [0, 0, 4, 4], { is: "ice" }))).toBeNull();
  });

  it("has a name of its own, or its kind and number", () => {
    const shapes: RoomShape[] = [
      box("a", [0, 0, 4, 4]),
      hall("h", [at(0, 0), at(4, 0)]),
      box("b", [0, 0, 4, 4]),
      box("c", [0, 0, 4, 4], { name: "Hangar" }),
      { id: "x", kind: "ramp" },
    ];
    expect(shapeNames(shapes)).toEqual([
      ...["Room 1", "Hall 1", "Room 2", "Hangar", "Unknown 1"],
    ]);
  });

  it("is found by the ground that it laid", () => {
    const shapes = [box("a", [2, 2, 8, 8]), box("b", [6, 6, 12, 12])];
    const grid = lay(...shapes);
    expect(shapeAt({ shapes }, grid, at(7, 7))?.id).toBe("b");
    expect(shapeAt({ shapes }, grid, at(3, 3))?.id).toBe("a");
    expect(shapeAt({ shapes }, grid, at(20, 3))).toBeNull();
  });
});

it("draws the walls and deck edges that the runs have", () => {
  const shapes = [
    box("drop", [0, 0, 24, 16], { is: "drop", border: undefined }),
    box("a", [2, 2, 8, 8]),
    box("b", [8, 4, 14, 8], { border: undefined }),
    hall("h", [at(14, 6), at(18, 10)], { border: undefined }),
  ];
  const grid = lay(...shapes);
  const long = { wall: 0, deck: 0 };
  edgePieces(grid, (kind, ax, az, bx, bz) => {
    long[kind] += Math.hypot(bx - ax, bz - az);
  });
  const theirs = { wall: 0, deck: 0 };
  for (const { inner, outer, from, to } of roomRuns(grid, {
    shapes,
  }).flatMap(({ runs }) => runs))
    if (inner === 1)
      theirs[outer === 2 ? "wall" : "deck"] += Math.hypot(
        to.x - from.x,
        to.z - from.z,
      );
  expect(long.wall).toBeCloseTo(theirs.wall);
  expect(long.deck).toBeCloseTo(theirs.deck);
  expect(long.wall).toBeGreaterThan(0);
});

it("leaves out the part of a hall's sides that lies in its bend", () => {
  const bent = hall("h", [at(2, 2), at(8, 2), at(8, 8)]);
  const pieces = outlinePieces(bent);
  const long = pieces.reduce(
    (sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.z - a.z),
    0,
  );
  // The two outer sides are 7 squares each, the inner ones 5, and the ends 2.
  expect(long / SQUARE).toBeCloseTo(7 + 7 + 5 + 5 + 2 + 2);
});

describe("the offer of higher floors", () => {
  const deck = [
    box("drop", [0, 0, 24, 16], { is: "drop", border: undefined }),
    box("a", [2, 2, 8, 8], { border: undefined }),
  ];
  const offer = (height: number, lowest: number, shapes: RoomShape[] = deck) =>
    isShallow({ height, shapes }, lay(...shapes), lowest);

  it("is there for a deck with less than 380 elmos under it", () => {
    expect(offer(399, 0)).toBe(true);
    expect(offer(400, 0)).toBe(false);
    expect(offer(500, 200)).toBe(false);
    expect(offer(0, 0, [box("a", [2, 2, 8, 8])])).toBe(false);
  });
});
