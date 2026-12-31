import { describe, expect, it } from "vitest";
import { box, hall } from "./layoutRooms";
import type { RoomShape } from "./mapDoc";
import { gridOf } from "./roomDraw";
import { FLOOR, quarterAt, SOLID } from "./roomGrid";
import {
  DARK,
  hasDrop,
  hasLaidRooms,
  LIGHT,
  piecesOf,
  placedRooms,
} from "./roomGround";

const size = { width: 1024, height: 1024 };

const shapes: RoomShape[] = [
  {
    ...{ id: "r", kind: "room", is: "floor", border: 64 },
    corners: [
      { id: "a", x: 128, z: 128 },
      { id: "b", x: 512, z: 128 },
      { id: "c", x: 512, z: 512 },
      { id: "d", x: 128, z: 512 },
    ],
    doors: [{ id: "n", from: "c", at: 6, width: 96, state: "shut" }],
  },
  {
    ...{ id: "h", kind: "hall", is: "floor", border: 64, width: 128 },
    points: [
      { id: "a", x: 512, z: 320 },
      { id: "b", x: 896, z: 320 },
    ],
  },
];

describe("placedRooms", () => {
  const placed = placedRooms({ height: 80, shapes }, "/map", size);
  const at = (x: number, z: number) => {
    if (!placed) throw new Error("there are rooms");
    const quarter = quarterAt(placed, { x, z });
    return { state: placed.state[quarter], laid: placed.floors[quarter] };
  };

  it("lays a light floor in a room and a dark one in a hall", () => {
    expect(placed).toMatchObject({
      ...{ folder: "/map", across: 16, down: 16, height: 80, drop: 20 },
    });
    expect(at(200, 200)).toEqual({ state: FLOOR, laid: LIGHT });
    expect(at(700, 320)).toEqual({ state: FLOOR, laid: DARK });
    expect(at(80, 80)).toEqual({ state: SOLID, laid: LIGHT });
  });

  it("goes on with the floor through a door", () => {
    expect(at(320, 520)).toEqual({ state: FLOOR, laid: LIGHT });
  });

  it("raises what fills a doorway, and the leaf of a door that is shut", () => {
    const across = (state: string) => {
      const doors = [{ id: "n", from: "a", at: 6, width: 96, state }];
      const wide = { ...shapes[1], width: 256, doors };
      return placedRooms({ height: 80, shapes: [wide] }, "/map", size)?.raised;
    };
    /** From where to where each goes across the hall, in elmos. */
    const spans = (state: string) =>
      across(state)
        ?.map((corners) => {
          const zs = corners.map(([, z]) => Math.round(z));
          return [Math.min(...zs), Math.max(...zs)];
        })
        .toSorted(([a], [b]) => a - b);
    const [north, leaf, south] = [
      ...[
        [192, 256],
        // A sample of the ground on the line is in one of them alone.
        [257, 383],
        [384, 448],
      ],
    ];
    expect(spans("open")).toEqual([north, south]);
    expect(spans("shut")).toEqual([north, leaf, south]);
    expect(across("shut")?.every((one) => one.length === 4)).toBe(true);
  });

  it("sends a style that Rust knows, and a seed only once there is one", () => {
    const sent = (more: { style?: string; seed?: number }) => {
      const got = placedRooms({ height: 80, shapes, ...more }, "/map", size);
      return [got?.style, got?.seed];
    };
    expect(sent({})).toEqual(["military", undefined]);
    expect(sent({ style: "dim", seed: 3 })).toEqual(["dim", 3]);
    expect(sent({ style: "later", seed: -1 })).toEqual([
      ...["military", 4294967295],
    ]);
  });

  it("sends what is under the drops, by the style where nothing is chosen", () => {
    const sent = (more: {
      style?: string;
      below?: string;
      weather?: boolean;
    }) => placedRooms({ height: 80, shapes, ...more }, "/map", size);
    expect(sent({})?.below).toBe("decks");
    expect(sent({ style: "flagship" })?.below).toBe("space");
    expect(sent({ style: "research" })?.below).toBe("haze");
    expect(sent({ style: "dim" })?.below).toBe("haze");
    expect(sent({ style: "dim", below: "land" })?.below).toBe("land");
    expect(sent({ style: "dim", below: "later" })?.below).toBe("haze");
    // Rust makes holes of it already, and nothing in `mapinfo.lua` says so yet.
    expect(sent({ below: "space" })).not.toHaveProperty("weather");
    expect(sent({ weather: true })?.weather).toBe(true);
  });

  it("knows a map with a drop, which a shape over all of it takes away", () => {
    const whole = [0, 0, 16, 16];
    const drop = box("d", whole, { is: "drop" });
    const has = (...all: RoomShape[]) => hasDrop(gridOf({ shapes: all }, size));
    expect(has(...shapes)).toBe(false);
    expect(has(drop, ...shapes)).toBe(true);
    expect(has(drop, box("f", whole))).toBe(false);
  });

  it("works the pieces out once for the same rooms and size", () => {
    const rooms = { height: 80, shapes };
    const first = piecesOf(rooms, size);
    expect(piecesOf(rooms, { ...size })).toBe(first);
    expect(piecesOf({ ...rooms }, size)).not.toBe(first);
    expect(piecesOf(rooms, { width: 2048, height: 1024 })).not.toBe(first);
  });

  it("has a place on a diagonal in the quarter that Rust says", () => {
    const places = [
      [16, 16],
      [48, 48],
      [16, 48],
      [48, 16],
    ];
    const one = { across: 1, down: 1 };
    // As `a_place_on_a_diagonal_is_in_the_quarter_that_the_page_says`.
    expect(places.map(([x, z]) => quarterAt(one, { x, z }))).toEqual([
      ...[3, 2, 3, 1],
    ]);
  });

  it("leaves the floor of a room as it is where a hall is drawn on into it", () => {
    const ends: [number, number][] = [
      [4, 4],
      [14, 4],
    ];
    const both = [
      box("a", [2, 2, 8, 8], { border: 64 }),
      hall("h", ends, { border: 64 }),
    ];
    const laidAt = (list: RoomShape[], x: number) => {
      const made = placedRooms({ height: 80, shapes: list }, "/map", size);
      return made?.floors[(4 * made.across + x) * 4];
    };
    expect([5, 10].map((x) => laidAt(both, x))).toEqual([LIGHT, DARK]);
    expect([5, 10].map((x) => laidAt(both.toReversed(), x))).toEqual([
      ...[LIGHT, DARK],
    ]);
  });

  it("is nothing where no shape lays anything", () => {
    expect(placedRooms(undefined, "/map", size)).toBeUndefined();
    expect(placedRooms({ height: 80, shapes: [] }, "/map", size)).toBe(
      undefined,
    );
    const later = [{ id: "x", kind: "stair" }];
    expect(hasLaidRooms({ height: 80, shapes: later })).toBe(false);
    expect(hasLaidRooms({ height: 80, shapes })).toBe(true);
    expect(placedRooms({ height: 80, shapes: later }, "/map", size)).toBe(
      undefined,
    );
  });
});
