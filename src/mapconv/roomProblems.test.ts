import { describe, expect, it } from "vitest";
import {
  emptyMapDoc,
  type MapPoint,
  type Room,
  type RoomDoor,
  type RoomShape,
} from "./mapDoc";
import { findProblems } from "./problems";
import { roomProblems } from "./roomProblems";
import { SQUARE } from "./roomShapes";

const SIZE = { width: 24 * SQUARE, height: 16 * SQUARE };
const box = (
  id: string,
  [x, z, x1, z1]: number[],
  over: Partial<Room> = {},
): Room => ({
  ...{ id, kind: "room", is: "floor", border: SQUARE },
  corners: [
    [x, z],
    [x1, z],
    [x1, z1],
    [x, z1],
  ].map(([i, j], n) => ({ id: `c${n + 1}`, x: i * SQUARE, z: j * SQUARE })),
  ...over,
});
const hall = (id: string, [x, z, x1, z1]: number[]): RoomShape => ({
  ...{ id, kind: "hall", is: "floor", border: SQUARE, width: 128 },
  points: [
    { id: "c1", x: x * SQUARE, z: z * SQUARE },
    { id: "c2", x: x1 * SQUARE, z: z1 * SQUARE },
  ],
});
const door = (over: Partial<RoomDoor> = {}): RoomDoor => ({
  ...{ id: "d", from: "c1", at: 4, width: 96, state: "open" },
  ...over,
});
const DROP = box("drop", [0, 0, 24, 16], { is: "drop", border: undefined });

const problemsOf = (
  shapes: RoomShape[],
  over: Partial<Parameters<typeof roomProblems>[0]> = {},
) =>
  roomProblems({
    doc: { ...emptyMapDoc(), rooms: { height: 64, shapes } },
    ...{ texture: SIZE, groundAt: null, ...over },
  });
const textsOf = (...args: Parameters<typeof problemsOf>) =>
  problemsOf(...args).map(({ text }) => text);

const NO_WAY_IN = "1 room has no way in. Join it with a hall or a door.";

describe("the way into rooms", () => {
  const rooms = [box("a", [2, 2, 8, 8]), box("b", [14, 2, 20, 8])];

  it("names the smaller of two rooms that nothing joins", () => {
    expect(textsOf(rooms)).toEqual([NO_WAY_IN]);
    expect(textsOf([rooms[0]])).toEqual([]);
  });

  it("is quiet once a hall joins them", () => {
    expect(textsOf([...rooms, hall("h", [8, 5, 14, 5])])).toEqual([]);
  });

  it("counts a shut door as a way in, and warns of a room without one beside it", () => {
    const open = box("a", [2, 2, 8, 8], { doors: [door({ state: "shut" })] });
    expect(textsOf([open])).toEqual([]);
    expect(textsOf([open, rooms[1]])).toEqual([NO_WAY_IN]);
  });
});

describe("doors", () => {
  it("warns of one with a drop behind it", () => {
    const [found] = problemsOf([
      DROP,
      box("a", [2, 2, 8, 8], { doors: [door()] }),
    ]);
    expect(found.text).toMatch(/^1 door leads nowhere\./);
    expect(found.where).toEqual({
      ...{ tool: "rooms", room: "a", door: "d" },
      at: { x: 4 * SQUARE, z: 2 * SQUARE },
    });
  });

  it("warns of one that is wider than its hall", () => {
    const wide = { ...hall("h", [8, 5, 14, 5]), doors: [door({ width: 192 })] };
    expect(
      textsOf([box("a", [2, 2, 8, 8]), box("b", [14, 2, 20, 8]), wide]),
    ).toEqual(["1 door is wider than its wall or hall."]);
  });

  it("warns once of two that stand beside each other", () => {
    const doors = [door({ at: 4 }), door({ id: "e", at: 8 })];
    expect(textsOf([box("a", [2, 2, 12, 8], { doors })])).toEqual([
      "Units can get past 2 doors. There is open floor or another door right beside each.",
    ]);
  });

  it("warns of two in the same place", () => {
    const doors = [door(), door({ id: "e" })];
    expect(textsOf([box("a", [2, 2, 12, 8], { doors })])).toEqual([
      "1 door is in the same place as another.",
    ]);
  });

  it("warns of one whose side is gone", () => {
    const doors = [door({ from: "c9" })];
    expect(textsOf([box("a", [2, 2, 12, 8], { doors })])).toEqual([
      "1 door has no wall to stand in.",
    ]);
  });
});

it("makes one warning of all corners where rooms touch", () => {
  const over = { border: SQUARE };
  const found = problemsOf([
    box("a", [2, 2, 5, 5], over),
    box("b", [5, 5, 8, 8], over),
    box("c", [8, 2, 11, 5], over),
    hall("h", [4, 3, 9, 3]),
  ]).filter(({ text }) => text.startsWith("Rooms touch"));
  expect(found).toHaveLength(1);
  expect(found[0].text).toMatch(/^Rooms touch at 2 corners/);
  expect(found[0].where.at).toEqual({ x: 5 * SQUARE, z: 5 * SQUARE });
});

it("warns of a room that goes off the map, and not of a drop that does", () => {
  expect(
    textsOf([
      box("drop", [-2, 0, 30, 16], { is: "drop", border: undefined }),
      box("a", [20, 2, 26, 8]),
    ]),
  ).toEqual(["1 room or hall is partly outside the map."]);
});

it("warns of a door that the start unit of a side does not fit through", () => {
  const startUnit = { name: "Overlord", side: "Loz", width: 112 };
  const shapes = [box("a", [2, 2, 8, 8], { doors: [door()] })];
  expect(textsOf(shapes, { startUnit })).toEqual([
    "A door of Room 1 is too narrow for the Overlord of Loz, which is 112 elmos wide.",
  ]);
  expect(textsOf(shapes, { startUnit: { ...startUnit, width: 64 } })).toEqual(
    [],
  );
});

it("warns where the ground beside a deck edge is higher than the floor", () => {
  const deck = [DROP, box("a", [2, 2, 8, 8], { border: undefined })];
  const hill = ({ x }: MapPoint) => (x > 8 * SQUARE ? 200 : 68);
  expect(textsOf(deck, { groundAt: hill })).toEqual([
    "The ground is higher than the floor at 1 deck edge.",
  ]);
  // Half a step of the floors' height is only rounding.
  expect(textsOf(deck, { groundAt: () => 68 })).toEqual([]);
});

it("warns of floors that are too close to the water for a drop", () => {
  const deck = [DROP, box("a", [2, 2, 8, 8], { border: undefined })];
  const at = (height: number, shapes: RoomShape[] = deck) =>
    textsOf(shapes, { doc: { ...emptyMapDoc(), rooms: { height, shapes } } });
  expect(at(48)).toEqual([
    "The floors are too close to the water for a drop beside a deck. Raise them to 56 or higher.",
  ]);
  expect(at(56)).toEqual([]);
  // A room with walls has no drop beside its floor.
  expect(at(48, [box("a", [2, 2, 8, 8])])).toEqual([]);
});

it("says where a drop is too shallow for the lower decks that were chosen", () => {
  const shapes = [DROP, box("a", [2, 2, 8, 8], { border: undefined })];
  const at = (height: number, lowestGround: number | null, below?: string) =>
    textsOf(shapes, {
      doc: { ...emptyMapDoc(), rooms: { height, shapes, below } },
      lowestGround,
    });
  expect(at(296, 100, "decks")).toEqual([
    "The drops are too shallow for lower decks and get plain haze. Raise the floors to 304 or lower the land.",
  ]);
  expect(at(304, 100, "decks")).toEqual([]);
  // The bottom of a drop stays above the water.
  expect(at(216, -50, "decks")).toHaveLength(1);
  expect(at(224, -50, "decks")).toEqual([]);
  // Nobody asked for them, or the ground is not known yet.
  expect(at(100, 100)).toEqual([]);
  expect(at(100, 100, "haze")).toEqual([]);
  expect(at(100, null, "decks")).toEqual([]);
});

it("names what a newer coilbox saved", () => {
  const doors = [door({ state: "melting" })];
  expect(
    textsOf([{ id: "r", kind: "ramp" }, box("a", [2, 2, 8, 8], { doors })]),
  ).toEqual([
    "Unknown 1 is from a newer coilbox, and this one leaves it out.",
    "A door has a state of a newer coilbox. This one makes it an open door.",
  ]);
});

it("is part of the problems list, and turns nothing off", () => {
  const shapes = [box("a", [2, 2, 8, 8]), box("b", [14, 2, 20, 8])];
  const sources = {
    ...{ heightmap: "", metalmap: "", typemap: "", vegmap: "" },
    ...{ shinemap: "", minimap: "", minh: "", maxh: "" },
  };
  const found = findProblems({
    form: { name: "", version: "", startRows: null },
    ...{ sources, texture: SIZE, unfitSpots: [], featuresInSmf: false },
    doc: { ...emptyMapDoc(), rooms: { height: 64, shapes } },
    ...{ facts: null, missing: [], heights: null, cutOff: [] },
  });
  expect(found.find(({ text }) => text === NO_WAY_IN)).toMatchObject({
    ...{ level: "warning", where: { tool: "rooms" } },
  });
});

it("warns of a corner of solid that is too sharp for wall pieces", () => {
  const corners = [
    [4, 4],
    [8, 8],
    [4, 8],
  ].map(([x, z], n) => ({ id: `c${n + 1}`, x: x * SQUARE, z: z * SQUARE }));
  const wedge = box("w", [0, 0, 1, 1], { ...{ is: "solid", corners } });
  const [found, ...others] = problemsOf([
    DROP,
    { ...wedge, border: undefined },
  ]);
  expect(others).toEqual([]);
  expect(found.text).toBe(
    "The solid has 2 corners that are too sharp for wall pieces.",
  );
  expect(found.where).toMatchObject({ tool: "rooms", room: "w" });
});

it("warns of a door that no piece is as wide as", () => {
  const wide = (width: number) =>
    problemsOf([box("a", [2, 2, 16, 12], { doors: [door({ width })] })]);
  const [found, ...others] = wide(160);
  expect(others).toEqual([]);
  expect(found).toMatchObject({
    text: "1 door has no frame, because there is none of its width yet. It is an open way.",
    where: { tool: "rooms", room: "a", door: "d" },
  });
  expect(wide(192)).toEqual([]);
});

it("says what aircraft cannot do from a start position", () => {
  const start = { team: 2, x: 5 * SQUARE, z: 5 * SQUARE };
  const land = { team: 3, x: 20 * SQUARE, z: 12 * SQUARE };
  const ofDoor = (over: Partial<RoomDoor>) =>
    problemsOf([box("a", [2, 2, 8, 8], { doors: [door(over)] })], {
      starts: [start, land],
    });
  expect(ofDoor({ width: 96, state: "shut" })).toEqual([
    {
      level: "warning",
      text: "Team 2 starts in a room that no aircraft can leave. No door on the way out is open.",
      where: { tool: "rooms", at: { x: start.x, z: start.z } },
    },
  ]);
  expect(ofDoor({ width: 96 }).map(({ text }) => text)).toEqual([
    "Team 2 starts in a room that large aircraft cannot leave. They need open doors of 192 or wider, and halls of that width.",
  ]);
  expect(ofDoor({ at: 6, width: 192 })).toEqual([]);
  const wall = box("w", [10, 0, 12, 16], { is: "solid", border: undefined });
  expect(textsOf([wall], { starts: [{ ...start, team: 1 }, land] })).toEqual([
    "Walls cut the map in two for aircraft. None can fly from team 1 to team 3.",
  ]);
});
