import { describe, expect, it } from "vitest";
import {
  addItem,
  changeMark,
  changeZone,
  type FloorItem,
  floorOf,
  itemAt,
  moveItem,
  newLight,
  newMark,
  removeItem,
  setFloorList,
  textFor,
} from "./floorEdits";
import { MARKS } from "./floorPaint";
import { box, hall } from "./layoutRooms";
import {
  emptyMapDoc,
  type FloorMark,
  type MapDoc,
  type Room,
  type RoomShape,
} from "./mapDoc";
import type { MapSides } from "./patchEdits";
import { addShape, moveShape } from "./roomEdits";
import { floorsOf, outlineOfMark } from "./roomFloors";
import { FLOOR, quarterAt, roomGrid } from "./roomGrid";
import { isRoom, SQUARE } from "./roomShapes";

const SIDE = 48 * SQUARE;
const MAP: MapSides = { width: SIDE, height: SIDE, symmetry: "none" };
const HANGAR = {
  ...box("room", [4, 6, 18, 17], { border: 128, cut: 2 }),
  ...{
    use: "hangar",
    doors: [{ id: "d", from: "c2", at: 10, width: 96, state: "open" }],
  },
} as RoomShape;

const docWith = (shape: RoomShape, map = MAP) =>
  addShape(emptyMapDoc(), shape, map, 100);
const shapesOf = (doc: MapDoc) => (doc.rooms?.shapes ?? []) as Room[];
const shownIn = (doc: MapDoc, id: string) => {
  if (!doc.rooms) throw new Error("no rooms");
  const found = floorsOf(doc.rooms, MAP, doc).find((one) => one.shape === id);
  if (!found) throw new Error("no floor");
  return found;
};
const markIn = (doc: MapDoc, id: string) => {
  const found = shownIn(doc, "room").marks.find((one) => one.id === id);
  if (!found) throw new Error(`no ${id}`);
  return found;
};
const mark = (id: string): FloorItem => ({ kind: "mark", id });

describe("a change to one thing on a floor", () => {
  const doc = docWith(HANGAR);
  const shown = shownIn(doc, "room");
  const by = { x: 16, z: -8 };

  it("leaves all the rest of it where it was, also after something new stands there", () => {
    const made = moveItem(doc, "room", MAP, shown, mark("lane"), by);
    const isRest = ({ id, with: lead }: { id: string; with?: string }) =>
      id !== "lane" && lead !== "lane";
    const { x, z } = markIn(doc, "bays");
    const withSpot = (doc: MapDoc): MapDoc => ({
      ...doc,
      metalSpots: [{ x, z, metal: 1 }],
    });
    // What coilbox picks goes out of its way.
    expect(shownIn(withSpot(doc), "room").marks).not.toEqual(shown.marks);
    for (const later of [made, withSpot(made)]) {
      const now = shownIn(later, "room");
      expect(now.marks.filter(isRest)).toEqual(shown.marks.filter(isRest));
      expect(now.zones.filter(isRest)).toEqual(shown.zones.filter(isRest));
    }
  });

  it("takes the plates under a row of bays and the arrows of a lane along", () => {
    for (const id of ["bays", "lane"]) {
      const made = moveItem(doc, "room", MAP, shown, mark(id), by);
      const now = shownIn(made, "room");
      const plates = shown.zones.filter((one) => one.with === id);
      expect(plates.length).toBeGreaterThan(0);
      for (const { id, corners } of plates)
        expect(now.zones.find((one) => one.id === id)?.corners).toEqual(
          corners?.map(({ x, z }) => ({ x: x + by.x, z: z + by.z })),
        );
    }
    const made = moveItem(doc, "room", MAP, shown, mark("lane"), by);
    expect(markIn(made, "arrows").x).toBe(markIn(doc, "arrows").x + by.x);
    // The plates of a row have no life of their own.
    const zone: FloorItem = { kind: "zone", id: "bay1" };
    const other = moveItem(doc, "room", MAP, shown, zone, by);
    expect(markIn(other, "bays").x).toBe(markIn(doc, "bays").x + by.x);
  });

  it("turns a marking about its middle with what lies under it", () => {
    const bays = markIn(doc, "bays");
    const made = changeMark(doc, "room", MAP, shown, "bays", {
      turn: bays.turn + 90,
    });
    const now = shownIn(made, "room");
    expect(markIn(made, "bays")).toMatchObject({
      ...{ x: bays.x, z: bays.z, turn: (bays.turn + 90) % 360 },
    });
    const was = shown.zones.find(({ id }) => id === "bay1")?.corners?.[0];
    const is = now.zones.find(({ id }) => id === "bay1")?.corners?.[0];
    if (!was || !is) throw new Error("no plate");
    expect([is.x - bays.x, is.z - bays.z]).toEqual([
      ...[bays.z - was.z, was.x - bays.x],
    ]);
  });

  it("gives a row of bays as many plates as it has bays", () => {
    for (const count of [1, 5]) {
      const made = changeMark(doc, "room", MAP, shown, "bays", { count });
      const plates = shownIn(made, "room").zones.filter(
        (one) => one.with === "bays",
      );
      expect(plates).toHaveLength(count);
    }
  });

  it("gives all plates of a row the other kind", () => {
    const made = changeZone(doc, "room", MAP, shown, "bay1", "grate");
    const { zones } = shownIn(made, "room");
    for (const zone of zones.filter((one) => one.with))
      expect(zone.is).toBe(zone.with === "bays" ? "grate" : "metal");
    expect(changeZone(doc, "room", MAP, shown, "bay1", "metal")).toBe(doc);
  });

  it("removes a marking with what goes with it", () => {
    const made = removeItem(doc, "room", MAP, shown, mark("lane"));
    const { zones, marks } = shownIn(made, "room");
    expect(marks.map(({ id }) => id)).not.toContain("arrows");
    // The hexagons at a corner belong to no marking.
    expect(zones.every((one) => (one.with ?? "bays") === "bays")).toBe(true);
  });

  it("goes along when its room moves", () => {
    const made = moveItem(doc, "room", MAP, shown, mark("lane"), by);
    const at = { x: 128, z: 64 };
    const moved = moveShape(made, "room", MAP, at, MAP);
    expect(markIn(moved, "lane").x).toBe(markIn(made, "lane").x + at.x);
  });
});

describe("the lists of a room", () => {
  const doc = docWith(HANGAR);

  it("are turned off one by one, and a new use still fills the other", () => {
    const off = setFloorList(doc, "room", MAP, "zones", "none");
    expect(shownIn(off, "room").zones).toEqual([]);
    expect(shownIn(off, "room").marks).toEqual(shownIn(doc, "room").marks);
    expect(shapesOf(off)[0]).not.toHaveProperty("marks");
  });

  it("go back to coilbox together, but for one that is off", () => {
    const shown = shownIn(doc, "room");
    const by = { x: 8, z: 0 };
    const made = moveItem(doc, "room", MAP, shown, mark("lane"), by);
    const back = setFloorList(made, "room", MAP, "marks", "auto");
    expect(back.rooms).toEqual(doc.rooms);
    const off = setFloorList(made, "room", MAP, "zones", "none");
    const half = shapesOf(setFloorList(off, "room", MAP, "marks", "auto"))[0];
    expect(half.zones).toEqual([]);
    expect(half).not.toHaveProperty("marks");
  });
});

describe("a mirrored copy", () => {
  const map: MapSides = { ...MAP, symmetry: "eastWest" };
  const doc = docWith(HANGAR, map);
  const twin = shapesOf(doc)[1];

  it("has the same signs before anything is changed", () => {
    const store = docWith({ ...HANGAR, use: "storage" } as RoomShape, map);
    const [a, b] = shapesOf(store).map(({ id }) =>
      shownIn(store, id)
        .marks.filter(({ is }) => is === "code")
        .map(({ text }) => text),
    );
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it("gets the mirrored result, and nothing else in it moves", () => {
    const shown = shownIn(doc, "room");
    const by = { x: 16, z: 8 };
    const made = moveItem(doc, "room", map, shown, mark("bays"), by);
    const [was, is] = [doc, made].map((one) => shownIn(one, twin.id));
    expect(is.marks.map(({ x, z }) => [x, z])).toEqual(
      was.marks.map(({ is, x, z }) =>
        is === "bays" ? [x - by.x, z + by.z] : [x, z],
      ),
    );
    // Its plates go with its own bays, which have another id there.
    const row = is.marks.find((one) => one.is === "bays");
    const next = moveItem(made, twin.id, map, is, mark(row?.id ?? ""), by);
    const plates = (doc: MapDoc) =>
      shownIn(doc, twin.id)
        .zones.filter((one) => one.with !== undefined)
        .map(({ corners }) => corners?.[0].x ?? 0);
    expect(plates(next)).not.toEqual(plates(made));
  });
});

describe("something new on a floor", () => {
  const doc = docWith(HANGAR);
  const room = shapesOf(doc)[0];
  const grid = roomGrid(doc.rooms ?? { height: 0, shapes: [] }, MAP);
  const isOn = (at: { x: number; z: number }) =>
    grid.state[quarterAt(grid, at)] === FLOOR;
  const ground = { isOn, covers: [] };

  it("lies on the floor and over no other marking", () => {
    const { marks } = shownIn(doc, "room");
    const boxOf = (one: FloorMark) => {
      const all = outlineOfMark(one);
      const [x, z] = [all.map((at) => at.x), all.map((at) => at.z)];
      return [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)];
    };
    const code = newMark("code", room, marks, ground);
    if (!code) throw new Error("no code");
    expect(outlineOfMark(code).every(isOn)).toBe(true);
    const [w, e, n, s] = boxOf(code);
    for (const one of marks) {
      const [w1, e1, n1, s1] = boxOf(one);
      expect(w >= e1 || e <= w1 || n >= s1 || s <= n1, one.id).toBe(true);
    }
  });

  it("can be each kind of marking in a room, and all but a line round it in a hall", () => {
    const passage = hall("hall", [
      [6, 30],
      [30, 30],
    ]);
    if (isRoom(passage) || passage.kind !== "hall") throw new Error("no hall");
    for (const is of MARKS) {
      expect(newMark(is, room, [], ground)?.is).toBe(is);
      const made = newMark(is, passage as never, [], ground);
      expect(made === null).toBe(is === "border");
    }
  });

  it("is a light beside the ones that are there, and leaves zones and markings alone", () => {
    const shown = shownIn(doc, "room");
    const light = newLight(room, ground);
    const made = addItem(doc, "room", MAP, shown, { light });
    expect(shapesOf(made)[0].lights).toEqual([light]);
    expect(shapesOf(made)[0]).not.toHaveProperty("marks");
    const item: FloorItem = { kind: "light", id: light.id };
    const gone = removeItem(made, "room", MAP, shown, item);
    expect(gone.rooms).toEqual(doc.rooms);
  });
});

it("takes the smallest thing under the pointer, a marking before a zone", () => {
  const doc = docWith(HANGAR);
  const shown = shownIn(doc, "room");
  const floor = floorOf(shapesOf(doc)[0], shown);
  const lane = markIn(doc, "lane");
  const at = { x: lane.x, z: lane.z };
  expect(itemAt(shapesOf(doc)[0], floor, at)?.id).toBe("arrows");
  const angle = (lane.turn * Math.PI) / 180;
  const beside = {
    x: at.x - Math.sin(angle) * 40,
    z: at.z + Math.cos(angle) * 40,
  };
  expect(itemAt(shapesOf(doc)[0], floor, beside)).toEqual(mark("lane"));
  const none = { ...floor, marks: [] };
  expect(itemAt(shapesOf(doc)[0], none, at)).toEqual({
    ...{ kind: "zone", id: "lane" },
  });
  expect(itemAt(shapesOf(doc)[0], floor, { x: 10, z: 10 })).toBeNull();
});

it("takes a letter and a digit for a code, and two digits for bays", () => {
  const of = (is: string, count?: number) =>
    ({ id: "m", is, x: 0, z: 0, turn: 0, count }) as FloorMark;
  const read = (one: FloorMark, ...typed: string[]) =>
    typed.map((text) => textFor(one, text));
  expect(read(of("code"), " b7 ", "B", "77", "B77", "é1")).toEqual([
    ...["B7", null, null, null, null],
  ]);
  expect(read(of("bays", 3), "07", "97", "98", "0", "x")).toEqual([
    ...["7", "97", null, null, null],
  ]);
});
