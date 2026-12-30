import { describe, expect, it } from "vitest";
import type { RoomShape } from "./mapDoc";
import { FLOOR, SOLID } from "./roomGrid";
import { DARK, LIGHT, placedRooms } from "./roomGround";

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
    const square =
      (Math.floor(z / 64) * placed.across + Math.floor(x / 64)) * 4;
    return { state: placed.state[square], laid: placed.floors[square] };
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

  it("is nothing where no shape lays anything", () => {
    expect(placedRooms(undefined, "/map", size)).toBeUndefined();
    expect(placedRooms({ height: 80, shapes: [] }, "/map", size)).toBe(
      undefined,
    );
    const later = [{ id: "x", kind: "stair" }];
    expect(placedRooms({ height: 80, shapes: later }, "/map", size)).toBe(
      undefined,
    );
  });
});
