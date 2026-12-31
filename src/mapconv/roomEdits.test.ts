import { describe, expect, it } from "vitest";
import {
  emptyMapDoc,
  type Hall,
  type MapDoc,
  type MapPoint,
  type Room,
  type RoomDoor,
  type RoomShape,
} from "./mapDoc";
import type { MapSides } from "./patchEdits";
import { randomFrom, randomRooms } from "./randomRooms";
import {
  addDoor,
  addShape,
  changeDoor,
  changeShape,
  copyShape,
  cutCorners,
  deleteCorner,
  deleteDoor,
  deleteShape,
  hallFrom,
  insertCorner,
  moveCorner,
  moveDoor,
  moveShape,
  moveSide,
  nearestOnSides,
  reorderShape,
  roomFromCorners,
  roomFromRect,
  roomShapesOf,
  sameShape,
  shapeCopies,
  withDropAround,
  withFloorHeight,
  withRoomShapes,
} from "./roomEdits";
import {
  doorPoint,
  doorSides,
  isRoom,
  isSlanted,
  isSound,
  pointsOf,
  SQUARE,
  sameSide,
} from "./roomShapes";
import { SYMMETRIES, type Symmetry } from "./symmetry";

const SIDE = 32 * SQUARE;
const map = (symmetry: Symmetry = "none"): MapSides => ({
  ...{ width: SIDE, height: SIDE, symmetry },
});
const NONE = map();

const place = (x: number, z: number): MapPoint => ({
  ...{ x: x * SQUARE, z: z * SQUARE },
});
const door = (over: Partial<RoomDoor>): RoomDoor => ({
  ...{ id: "d", from: "c1", at: 0, width: 96, state: "open" },
  ...over,
});
const withCorners = (
  corners: [number, number][],
  over: Partial<Room> = {},
): Room => ({
  ...{ id: "a", kind: "room", is: "floor" },
  corners: corners.map(([x, z], n) => ({ id: `c${n + 1}`, ...place(x, z) })),
  ...over,
});
const rect = (x: number, z: number, x1: number, z1: number, over = {}) =>
  withCorners(
    [
      [x, z],
      [x1, z],
      [x1, z1],
      [x, z1],
    ],
    over,
  );
const hall = (points: [number, number][], over: Partial<Hall> = {}): Hall => ({
  ...{ id: "h", kind: "hall", is: "floor", width: 128 },
  points: points.map(([x, z], n) => ({ id: `c${n + 1}`, ...place(x, z) })),
  ...over,
});
const docOf = (...shapes: RoomShape[]): MapDoc => ({
  ...emptyMapDoc(),
  rooms: { height: 0, shapes },
});
const only = (doc: MapDoc) => roomShapesOf(doc)[0] as Room;
const places = (shape: RoomShape) =>
  pointsOf(shape).map(({ x, z }) => [x / SQUARE, z / SQUARE]);
const theDoor = (doc: MapDoc) => only(doc).doors?.[0];
const doorSquare = (doc: MapDoc) => {
  const at = doorPoint(only(doc), theDoor(doc) as RoomDoor);
  return at && [at.x / SQUARE, at.z / SQUARE];
};

describe("new shapes", () => {
  it("puts a rectangle on the nearest squares, whichever way it is dragged", () => {
    const one = roomFromRect(
      { x: 500, z: 330 },
      { x: 70, z: 100 },
      { is: "floor" },
    );
    expect(one && places(one)).toEqual([
      ...[
        [1, 2],
        [8, 2],
        [8, 5],
        [1, 5],
      ],
    ]);
    expect(
      roomFromRect({ x: 0, z: 0 }, { x: 20, z: 500 }, { is: "floor" }),
    ).toBeNull();
  });

  it("puts in one corner where the last side does not fit", () => {
    const made = roomFromCorners([place(1, 1), place(6, 1), place(6, 4)], {
      is: "floor",
      border: SQUARE,
    });
    expect(made && places(made)).toHaveLength(4);
    expect(made && isSound(made)).toBe(true);
    const whole = roomFromCorners([place(1, 1), place(6, 1), place(6, 6)], {
      is: "floor",
    });
    expect(whole && places(whole)).toHaveLength(3);
    const crossed = [place(1, 1), place(5, 5), place(5, 1), place(1, 5)];
    expect(roomFromCorners(crossed, { is: "floor" })).toBeNull();
  });

  it("makes no hall off the grid", () => {
    const from = (places: MapPoint[], width: number) =>
      hallFrom(places, width, { is: "floor" });
    expect(from([place(1, 1), place(6, 6)], 128)).toMatchObject({ width: 128 });
    expect(from([place(1, 1), place(6, 5)], 128)).toBeNull();
    expect(from([place(1, 1), place(6, 1)], 192)).toBeNull();
    // Back over itself.
    expect(from([place(1, 1), place(6, 1), place(3, 1)], 128)).toBeNull();
    // Straight lines run along the squares, and not through their middles.
    expect(from([place(1.5, 1.5), place(6.5, 1.5)], 128)).toBeNull();
  });
});

describe("the list of shapes", () => {
  it("takes the height of the floors from the first shape", () => {
    const one = addShape(emptyMapDoc(), rect(1, 1, 4, 4), NONE, 40);
    const two = addShape(one, rect(2, 2, 5, 5, { id: "b" }), NONE, 80);
    expect(two.rooms?.height).toBe(40);
    expect(withFloorHeight(two, 8).rooms?.height).toBe(8);
    expect(roomShapesOf(two).map(({ id, group }) => [id, group])).toEqual([
      ["a", undefined],
      ["b", undefined],
    ]);
  });

  it("goes with its last shape, unless something of a later version is there", () => {
    const doc = docOf(rect(1, 1, 4, 4));
    expect(deleteShape(doc, "a", NONE)).toEqual(emptyMapDoc());
    const later = { ...doc, rooms: { ...doc.rooms, seed: 4 } } as MapDoc;
    expect(deleteShape(later, "a", NONE).rooms).toEqual({
      ...{ height: 0, shapes: [], seed: 4 },
    });
  });

  it("puts a group past a group", () => {
    const west = map("eastWest");
    let doc = addShape(emptyMapDoc(), rect(1, 1, 4, 4), west);
    doc = addShape(doc, rect(6, 1, 9, 4, { id: "b", is: "drop" }), west);
    const kinds = (doc: MapDoc) =>
      roomShapesOf(doc).map((one) => (one as Room).is);
    expect(kinds(doc)).toEqual(["floor", "floor", "drop", "drop"]);
    const down = reorderShape(doc, "b", -1);
    expect(kinds(down)).toEqual(["drop", "drop", "floor", "floor"]);
    expect(reorderShape(down, "b", -1)).toBe(down);
    expect(reorderShape(down, "b", 1)).toEqual(doc);
  });

  it("puts a drop over the whole map under all others", () => {
    const doc = docOf(rect(1, 1, 4, 4), rect(6, 6, 8, 8, { id: "b" }));
    const [drop, ...others] = roomShapesOf(withDropAround(doc, NONE));
    expect(others).toEqual(roomShapesOf(doc));
    expect(drop).toMatchObject({ is: "drop" });
    expect(places(drop)).toEqual([
      ...[
        [0, 0],
        [32, 0],
        [32, 32],
        [0, 32],
      ],
    ]);
    expect(withDropAround(emptyMapDoc(), NONE)).toEqual(emptyMapDoc());
  });

  it("copies a shape with ids of its own", () => {
    const doc = docOf(
      rect(1, 1, 4, 4, { name: "Hangar", doors: [door({ at: 3 })] }),
    );
    const [own, copy] = roomShapesOf(copyShape(doc, "a", NONE, place(5, 0)));
    expect(own).toEqual(only(doc));
    expect(places(copy)[0]).toEqual([6, 1]);
    expect([copy.name, copy.group]).toEqual([undefined, undefined]);
    expect(copy.id).not.toBe("a");
    expect((copy as Room).doors?.[0]).toMatchObject({ from: "c1", at: 3 });
    expect((copy as Room).doors?.[0].id).not.toBe("d");
  });

  it("moves by whole squares and keeps some of a shape on the map", () => {
    const doc = docOf(rect(1, 1, 4, 4));
    const by = (x: number, z: number) =>
      places(only(moveShape(doc, "a", NONE, { x, z }, NONE)))[0];
    expect(by(100, -30)).toEqual([3, 1]);
    expect(by(-9999, 9999)).toEqual([-2, 31]);
  });

  it("leaves a shape of a later version as it is", () => {
    const ramp = { id: "r", kind: "ramp", level: 2 };
    const doc = docOf(ramp, rect(1, 1, 4, 4));
    expect(changeShape(doc, "r", NONE, { is: "solid" })).toBe(doc);
    expect(roomShapesOf(deleteShape(doc, "a", NONE))).toEqual([ramp]);
    expect(shapeCopies(ramp, map("eastWest"))).toEqual([null]);
    // It keeps its group, also when nothing else is in it.
    const grouped = docOf({ ...ramp, group: "g" }, rect(1, 1, 4, 4));
    const next = changeShape(grouped, "a", NONE, { is: "solid" });
    expect(roomShapesOf(next)[0]).toEqual({ ...ramp, group: "g" });
  });

  it("changes what a shape is, and takes out a border of 0", () => {
    const doc = docOf(
      rect(1, 1, 4, 4, { border: 64 }),
      hall([
        [1, 6],
        [5, 6],
      ]),
    );
    const next = changeShape(doc, "a", NONE, { is: "solid", border: 0 });
    expect(only(next)).toEqual(rect(1, 1, 4, 4, { is: "solid" }));
    const wide = changeShape(doc, "h", NONE, { width: 256 });
    expect(roomShapesOf(wide)[1]).toMatchObject({ width: 256 });
    expect(changeShape(doc, "h", NONE, { width: 100 })).toBe(doc);
  });
});

describe("a door when its shape is changed", () => {
  const room = rect(4, 4, 12, 12, { doors: [door({ from: "c1", at: 6 })] });
  const doc = docOf(room);

  it("is left as it is when the shape or its side moves", () => {
    const moved = moveShape(doc, "a", NONE, place(2, 3), NONE);
    expect(theDoor(moved)).toEqual(theDoor(doc));
    const out = moveSide(doc, "a", NONE, { from: "c1" }, place(0, -2));
    expect(places(only(out))).toEqual([
      [4, 2],
      [12, 2],
      [12, 12],
      [4, 12],
    ]);
    expect(theDoor(out)).toEqual(theDoor(doc));
  });

  it("stays on the map when the start of its side moves along it", () => {
    const wider = moveSide(doc, "a", NONE, { from: "c4" }, place(-2, 0));
    expect(theDoor(wider)?.at).toBe(10);
    expect(doorSquare(wider)).toEqual(doorSquare(doc));
    const byCorner = moveCorner(doc, "a", NONE, "c1", place(1, -1));
    expect(places(only(byCorner))).toEqual([
      [5, 3],
      [12, 3],
      [12, 12],
      [5, 12],
    ]);
    expect([theDoor(byCorner)?.at, doorSquare(byCorner)]).toEqual([4, [7, 3]]);
  });

  it("goes to the half that it is on when a corner is put in", () => {
    const first = insertCorner(doc, "a", NONE, { from: "c1", at: 8 });
    expect(places(only(first))[1]).toEqual([8, 4]);
    expect(only(first).corners[1].id).toBe("c5");
    expect(theDoor(first)).toEqual(theDoor(doc));
    const second = insertCorner(doc, "a", NONE, { from: "c1", at: 4 });
    expect(theDoor(second)).toMatchObject({ from: "c5", at: 2 });
    expect(doorSquare(second)).toEqual(doorSquare(doc));
    const joined = deleteCorner(second, "a", NONE, "c5");
    expect(joined).toEqual(doc);
  });

  it("goes to the joined side when a corner is deleted", () => {
    const next = deleteCorner(doc, "a", NONE, "c1");
    expect(places(only(next))).toEqual([
      [12, 4],
      [12, 12],
      [4, 12],
    ]);
    expect(theDoor(next)).toMatchObject({ from: "c4", at: 11 });
  });

  it("goes to every second step where two slanted sides become a straight one", () => {
    const roof = (over: Partial<RoomDoor>) =>
      docOf(
        withCorners(
          [
            [4, 4],
            [7, 1],
            [10, 4],
            [10, 12],
            [4, 12],
          ],
          { doors: [door(over)] },
        ),
      );
    const flat = (over: Partial<RoomDoor>) =>
      theDoor(deleteCorner(roof(over), "a", NONE, "c2"));
    // On the side that keeps its corner, and on the one that is joined to it.
    expect(flat({ from: "c1", at: 3 })).toMatchObject({ from: "c1", at: 4 });
    expect(flat({ from: "c2", at: 1 })).toMatchObject({ from: "c1", at: 8 });
    // One whose side is gone and that no other is named for.
    const cut = docOf(
      withCorners(
        [
          [4, 4],
          [12, 4],
          [12, 12],
          [4, 12],
        ],
        { doors: [door({ on: "cut", at: 1 })] },
      ),
    );
    only(cut).corners[0].cut = 128;
    const square = theDoor(cutCorners(cut, "a", NONE, "all", 0));
    expect(square).toMatchObject({ from: "c4", at: 14 });
  });

  it("stays saved on a side that gets too short", () => {
    const short = moveSide(doc, "a", NONE, { from: "c2" }, place(-7, 0));
    expect(places(only(short))[1]).toEqual([5, 4]);
    expect(theDoor(short)).toEqual(theDoor(doc));
  });

  it("goes along with a slanted side and with a cut", () => {
    const slanted = withCorners(
      [
        [8, 2],
        [14, 8],
        [8, 14],
        [2, 8],
      ],
      {
        doors: [door({ from: "c1", at: 5 })],
      },
    );
    // Two steps along each axis are two lines, and the corner before it goes back.
    const out = moveSide(
      docOf(slanted),
      "a",
      NONE,
      { from: "c1" },
      place(1, -1),
    );
    expect(places(only(out))).toEqual([
      [9, 1],
      [15, 7],
      [8, 14],
      [2, 8],
    ]);
    expect(theDoor(out)?.at).toBe(5);
    const back = moveSide(
      docOf(slanted),
      "a",
      NONE,
      { from: "c4" },
      place(-1, -1),
    );
    expect(places(only(back))[0]).toEqual([7, 1]);
    expect([theDoor(back)?.at, doorSquare(back)]).toEqual([7, [10.5, 4.5]]);

    const cut = cutCorners(
      docOf({ ...room, doors: undefined }),
      "a",
      NONE,
      "all",
      128,
    );
    const withDoor = addDoor(cut, "a", NONE, {
      ...{ from: "c2", on: "cut", at: 2, width: 96, state: "open" },
    });
    const deeper = cutCorners(withDoor, "a", NONE, ["c2"], 256);
    expect(theDoor(deeper)).toMatchObject({ on: "cut", at: 4 });
    const square = cutCorners(withDoor, "a", NONE, ["c2"], 0);
    expect(only(square).corners[1]).not.toHaveProperty("cut");
    expect(theDoor(square)).not.toHaveProperty("on");
    // With the cut by hand, as its side.
    const byHand = moveSide(
      withDoor,
      "a",
      NONE,
      { from: "c2", on: "cut" },
      place(-1, 1),
    );
    expect(only(byHand).corners[1].cut).toBe(256);
  });

  it("does the same across a hall", () => {
    const long = hall(
      [
        [2, 4],
        [10, 4],
        [10, 12],
      ],
      {
        doors: [door({ from: "c2", at: 6 })],
      },
    );
    const moved = moveSide(docOf(long), "h", NONE, { from: "c1" }, place(0, 2));
    expect(places(only(moved))).toEqual([
      [2, 6],
      [10, 6],
      [10, 12],
    ]);
    expect([theDoor(moved)?.at, doorSquare(moved)]).toEqual([2, [10, 7]]);
    const split = insertCorner(docOf(long), "h", NONE, { from: "c2", at: 4 });
    expect(theDoor(split)).toMatchObject({ from: "c4", at: 2 });
    const end = moveCorner(docOf(long), "h", NONE, "c3", place(4, 0));
    expect(end).not.toEqual(docOf(long));
  });
});

describe("outlines", () => {
  const doc = docOf(rect(4, 4, 12, 12));

  it("makes a corner between when one half of a straight wall is moved", () => {
    const halves = insertCorner(doc, "a", NONE, { from: "c1", at: 8 });
    const next = moveSide(halves, "a", NONE, { from: "c5" }, place(0, -2));
    expect(places(only(next))).toEqual([
      ...[
        [4, 4],
        [8, 4],
        [8, 2],
        [12, 2],
      ],
      ...[
        [12, 12],
        [4, 12],
      ],
    ]);
    expect(only(next).corners.map(({ id }) => id)).toEqual([
      ...["c1", "c6", "c5", "c2", "c3", "c4"],
    ]);
    const first = moveSide(halves, "a", NONE, { from: "c1" }, place(0, -2));
    expect(places(only(first))).toEqual([
      ...[
        [4, 2],
        [8, 2],
        [8, 4],
        [12, 4],
      ],
      ...[
        [12, 12],
        [4, 12],
      ],
    ]);
  });

  it("moves a whole wall by a corner in the middle of it", () => {
    const halves = insertCorner(doc, "a", NONE, { from: "c1", at: 8 });
    const next = moveCorner(halves, "a", NONE, "c5", place(1, -2));
    expect(places(only(next))).toEqual([
      ...[
        [4, 2],
        [9, 2],
        [12, 2],
        [12, 12],
        [4, 12],
      ],
    ]);
    expect(only(next).corners[1].id).toBe("c5");
  });

  it("gives the same document for what cannot be", () => {
    const none = [
      moveSide(doc, "a", NONE, { from: "c1" }, place(0, 8)),
      moveSide(doc, "a", NONE, { from: "c1" }, place(0, 9)),
      moveSide(doc, "a", NONE, { from: "c1" }, { x: 900, z: 20 }),
      moveCorner(doc, "a", NONE, "c1", place(9, 9)),
      moveCorner(doc, "a", NONE, "c9", place(1, 1)),
      insertCorner(doc, "a", NONE, { from: "c1", at: 0 }),
      insertCorner(doc, "a", NONE, { from: "c1", at: 16 }),
      deleteCorner(doc, "a", NONE, "c9"),
      deleteCorner(
        docOf(
          withCorners([
            [1, 1],
            [4, 1],
            [4, 4],
          ]),
        ),
        "a",
        NONE,
        "c1",
      ),
    ];
    for (const next of none.slice(0, -1)) expect(next).toBe(doc);
    expect(places(only(none[8]))).toHaveLength(3);
    // A notch that reaches the wall across from it.
    const notch = withCorners([
      ...([
        [2, 2],
        [10, 2],
        [10, 8],
        [7, 8],
      ] as [number, number][]),
      ...([
        [7, 4],
        [5, 4],
        [5, 8],
        [2, 8],
      ] as [number, number][]),
    ]);
    const deep = docOf(notch);
    expect(moveSide(deep, "a", NONE, { from: "c5" }, place(0, -2))).toBe(deep);
    expect(moveSide(deep, "a", NONE, { from: "c5" }, place(0, -1))).not.toBe(
      deep,
    );
  });
});

describe("doors", () => {
  const doc = docOf(rect(4, 4, 12, 12));
  const added = addDoor(doc, "a", NONE, {
    ...{ from: "c2", at: 7, width: 192, state: "shut", name: "Gate" },
  });

  it("go on every second step of a straight side", () => {
    expect(theDoor(added)).toEqual({
      ...{ id: expect.any(String), from: "c2", at: 8 },
      ...{ width: 192, state: "shut", name: "Gate" },
    });
    expect(addDoor(doc, "a", NONE, door({ from: "c9" }))).toBe(doc);
  });

  it("change, move and go", () => {
    const { id } = theDoor(added) as RoomDoor;
    const open = changeDoor(added, id, NONE, {
      state: "open",
      name: undefined,
    });
    expect(theDoor(open)).toEqual({
      id,
      from: "c2",
      at: 8,
      width: 192,
      state: "open",
    });
    const moved = moveDoor(open, id, NONE, { from: "c3", at: 5 });
    expect(theDoor(moved)).toMatchObject({ id, from: "c3", at: 6 });
    expect(moveDoor(open, id, NONE, { from: "c3", on: "cut", at: 5 })).toBe(
      open,
    );
    expect(only(deleteDoor(open, id, NONE))).toEqual(only(doc));
    expect(deleteDoor(open, "x", NONE)).toBe(open);
  });

  it("finds the nearest side to a place", () => {
    expect(nearestOnSides(rect(4, 4, 12, 12), { x: 780, z: 500 })).toEqual({
      ...{ from: "c2", at: 8, distance: 12 },
    });
    const across = nearestOnSides(
      hall([
        [2, 4],
        [10, 4],
      ]),
      place(5, 5),
    );
    expect(across).toEqual({ from: "c1", at: 6, distance: 64 });
  });
});

describe("symmetry", () => {
  const west = map("eastWest");

  it("keeps the ids and names of the copies and of their doors", () => {
    const room = rect(2, 2, 8, 8, {
      name: "Lab",
      doors: [door({ from: "c1", at: 4, name: "In" })],
    });
    const doc = addShape(emptyMapDoc(), room, west);
    const [own, copy] = roomShapesOf(doc) as Room[];
    expect(own.group).toBe(copy.group);
    expect(copy.name).toBeUndefined();
    expect(copy.corners.map(({ id }) => id)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(places(copy)[0]).toEqual([30, 2]);
    const id = copy.doors?.[0].id as string;
    expect(id).not.toBe("d");
    const named = withRoomShapes(doc, [
      own,
      {
        ...copy,
        name: "East lab",
        doors: [{ ...copy.doors?.[0], name: "Out" } as RoomDoor],
      },
    ]);
    // A second door before the first one leaves the ids with their doors.
    const more = addDoor(named, "a", west, door({ from: "c3", at: 4 }));
    const swapped = changeDoor(more, "d", west, { width: 192 });
    const next = roomShapesOf(swapped)[1] as Room;
    expect([next.id, next.name]).toEqual([copy.id, "East lab"]);
    expect(next.doors?.[0]).toMatchObject({ id, name: "Out", width: 192 });
    expect(next.doors).toHaveLength(2);
    // The copy is as good to edit as its original.
    const byCopy = deleteDoor(swapped, id, west);
    expect(
      roomShapesOf(byCopy).map((one) => (one as Room).doors?.length),
    ).toEqual([1, 1]);
    expect(only(byCopy).doors?.[0].id).not.toBe("d");
  });

  it("gives no copy to a shape that is its own, until it is not", () => {
    const doc = addShape(emptyMapDoc(), rect(12, 2, 20, 8), west);
    expect(roomShapesOf(doc)).toHaveLength(1);
    expect(only(doc).group).toBeUndefined();
    const moved = moveShape(doc, "a", west, place(-2, 0), west);
    expect(roomShapesOf(moved)).toHaveLength(2);
    // A door on one side only is on the other side of the copy.
    const oneDoor = addDoor(doc, "a", west, door({ from: "c4", at: 6 }));
    expect(roomShapesOf(oneDoor)).toHaveLength(2);
    const { id } = theDoor(oneDoor) as RoomDoor;
    expect(deleteDoor(oneDoor, id, west)).toEqual(doc);
  });

  it("gives none in a ring or at another angle", () => {
    for (const symmetry of ["ring3", "line22.5"] as const)
      expect(
        roomShapesOf(addShape(emptyMapDoc(), rect(2, 2, 8, 8), map(symmetry))),
      ).toHaveLength(1);
    const line = addShape(emptyMapDoc(), rect(2, 4, 8, 7), map("line45"));
    expect(roomShapesOf(line)).toHaveLength(2);
    expect(roomShapesOf(line).every(isSound)).toBe(true);
  });
});

type Edit = (doc: MapDoc, map: MapSides) => MapDoc;

/** One edit of a shape, drawn at random and named for the message of a test. */
function randomEdit(
  random: () => number,
  doc: MapDoc,
  id: string,
): [string, Edit] {
  const shape = roomShapesOf(doc).find((one) => one.id === id) as Room | Hall;
  const pick = <T>(from: readonly T[]) =>
    from[Math.floor(random() * from.length)];
  const by = () => (Math.floor(random() * 13) - 6) * (SQUARE / 2);
  const side = pick(doorSides(shape));
  const name = { from: side.from, ...(side.on && { on: side.on }) };
  const point = pick(pointsOf(shape)) as MapPoint & { id: string };
  const at = Math.floor(random() * (side.end + 1));
  const move = { x: by(), z: by() };
  const doorId = shape.doors?.[0]?.id ?? "";
  const cut = Math.floor(random() * 5) * SQUARE;
  const new_ = { ...name, at, width: 96, state: "open" };
  return pick<[string, Edit]>([
    ["moveShape", (doc, map) => moveShape(doc, id, map, move, map)],
    ["moveSide", (doc, map) => moveSide(doc, id, map, name, move)],
    ["moveSide", (doc, map) => moveSide(doc, id, map, name, move)],
    ["moveCorner", (doc, map) => moveCorner(doc, id, map, point.id, move)],
    ["moveCorner", (doc, map) => moveCorner(doc, id, map, point.id, move)],
    ["insertCorner", (doc, map) => insertCorner(doc, id, map, { ...name, at })],
    ["deleteCorner", (doc, map) => deleteCorner(doc, id, map, point.id)],
    ["cutCorners", (doc, map) => cutCorners(doc, id, map, [point.id], cut)],
    ["cutAll", (doc, map) => cutCorners(doc, id, map, "all", cut)],
    ["addDoor", (doc, map) => addDoor(doc, id, map, new_)],
    ["moveDoor", (doc, map) => moveDoor(doc, doorId, map, { ...name, at })],
    ["deleteDoor", (doc, map) => deleteDoor(doc, doorId, map)],
    ["border", (doc, map) => changeShape(doc, id, map, { border: cut })],
  ]);
}

describe("random edits", () => {
  const seeds = Array.from({ length: 150 }, (_, n) => n + 1);

  it("leave every corner on the grid and no outline across itself", () => {
    const made = new Map<string, number>();
    for (const seed of seeds) {
      const random = randomFrom(seed);
      let doc: MapDoc = {
        ...emptyMapDoc(),
        // Every door comes from an edit, because one that was drawn can be on an odd step.
        rooms: randomRooms(
          seed,
          { width: SIDE, height: SIDE },
          { count: 3, doors: false },
        ),
      };
      for (let n = 0; n < 30; n++) {
        const { id } = roomShapesOf(doc)[n % 3];
        const [name, edit] = randomEdit(random, doc, id);
        const next = edit(doc, NONE);
        if (next !== doc) made.set(name, (made.get(name) ?? 0) + 1);
        doc = next;
        const what = `seed ${seed}, edit ${n}: ${name}`;
        for (const shape of roomShapesOf(doc) as (Room | Hall)[]) {
          expect(isSound(shape), what).toBe(true);
          const ids = pointsOf(shape).map((one) => (one as { id?: string }).id);
          expect(new Set(ids).size, what).toBe(ids.length);
          for (const door of shape.doors ?? []) {
            expect(doorPoint(shape, door), what).not.toBeNull();
            const side = doorSides(shape).find((one) => sameSide(one, door));
            const isStraight = isRoom(shape) && side && !isSlanted(side.dir);
            expect(Math.abs(door.at % (isStraight ? 2 : 1)), what).toBe(0);
          }
        }
      }
    }
    for (const count of made.values()) expect(count).toBeGreaterThan(40);
    expect(made.size).toBe(11);
  });

  it.each(SYMMETRIES)(
    "come to the copies of the edit alone with %s",
    (symmetry) => {
      const sides = map(symmetry);
      for (const seed of seeds) {
        const random = randomFrom(seed);
        const size = { width: SIDE, height: SIDE };
        const { shapes } = randomRooms(seed, size, { count: 1 });
        let alone = addShape(emptyMapDoc(), shapes[0], NONE);
        let doc = addShape(emptyMapDoc(), shapes[0], sides);
        const { id } = shapes[0];
        for (let n = 0; n < 8; n++) {
          const [name, edit] = randomEdit(random, alone, id);
          // A new door gets another id each time.
          const pair = () => {
            const ids = (one: MapDoc) =>
              (roomShapesOf(one).find((s) => s.id === id) as Room).doors?.map(
                (d) => d.id,
              );
            return [ids(alone)?.[0] ?? "", ids(doc)?.[0] ?? ""];
          };
          const [ours, theirs] = pair();
          if (name === "moveDoor" || name === "deleteDoor")
            if (ours !== theirs) continue;
          alone = edit(alone, NONE);
          doc = edit(doc, sides);
          const own = roomShapesOf(alone)[0];
          const want = [
            own,
            ...shapeCopies(own, sides).flatMap((one) => one ?? []),
          ];
          const got = roomShapesOf(doc);
          const what = `seed ${seed}, edit ${n}: ${name}`;
          expect(got.length, what).toBe(want.length);
          for (const one of want)
            expect(
              got.some((other) => sameShape(one, other)),
              what,
            ).toBe(true);
          expect(new Set(got.map((one) => one.id)).size, what).toBe(got.length);
          expect(got.every(isSound), what).toBe(true);
          expect(isRoom(got[0]) || got[0].kind === "hall").toBe(true);
        }
      }
    },
  );
});
