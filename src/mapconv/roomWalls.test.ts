import { describe, expect, it } from "vitest";
import type { RoomDoor, RoomShape } from "./mapDoc";
import { roomGrid, WALL_TOP } from "./roomGrid";
import { roomPieces } from "./roomPieces";
import { placedWalls } from "./roomWalls";

const SIZE = { width: 1024, height: 1024 };
const room = (door: Partial<RoomDoor>): RoomShape => ({
  ...{ id: "r", kind: "room", is: "floor", border: 64 },
  corners: [
    { id: "a", x: 128, z: 128 },
    { id: "b", x: 640, z: 128 },
    { id: "c", x: 640, z: 640 },
    { id: "d", x: 128, z: 640 },
  ],
  doors: [{ id: "n", from: "c", at: 8, width: 96, state: "shut", ...door }],
});
const wallsOf = (...shapes: RoomShape[]) => {
  const rooms = { height: 64, shapes };
  const grid = roomGrid(rooms, SIZE);
  return { grid, walls: placedWalls(grid, roomPieces(grid, rooms)) };
};

describe("placedWalls", () => {
  it("has a door through the middle of its frame, from solid to solid", () => {
    const { grid, walls } = wallsOf(room({}));
    const [door] = walls.doors;
    const { middle } = grid.doors[0];
    expect({ x: (door.x1 + door.x2) / 2, z: (door.z1 + door.z2) / 2 }).toEqual(
      middle,
    );
    // The south side is at 640, and its frame stands in the opening behind it.
    expect(door).toMatchObject({ z1: 672, z2: 672, state: "shut", clear: 96 });
    expect(walls.ceiling).toBe(WALL_TOP);
    expect(walls.roofed).toEqual(Array.from(grid.roofed));
  });

  it("says what of a door moves, for each that has a frame", () => {
    const { walls } = wallsOf(room({ name: "Gate" }));
    const [door] = walls.doors;
    expect(door.name).toBe("Gate");
    expect(door.leaf).toHaveLength(4);
    // Its two long sides are along the door.
    expect(door.leaf?.map(([, z]) => z)).toEqual(
      [660, 660, 684, 684].map((z) => expect.closeTo(z)),
    );
    const names = Object.entries(door.parts ?? {}).map(([kind, part]) => {
      expect(Object.keys(part)).toEqual(["name", "x", "z"]);
      return [kind, part.name];
    });
    expect(Object.fromEntries(names)).toEqual({
      ...{ leaf: "cbi_door_96_leaf", bar: "cbi_door_96_bar" },
      open: "cbi_door_96_lamp_open",
      shut: "cbi_door_96_lamp_shut",
      broken: "cbi_door_96_lamp_broken",
    });
    // Nothing would move in one with no frame.
    const [bare] = wallsOf(room({ width: 256 })).walls.doors;
    expect(bare).not.toHaveProperty("leaf");
    expect(bare).not.toHaveProperty("parts");
  });

  it("has every door that opens nothing as open, or not at all", () => {
    const stateOf = (door: Partial<RoomDoor>) =>
      wallsOf(room(door)).walls.doors.map(({ state }) => state);
    expect(stateOf({ state: "barrier" })).toEqual(["barrier"]);
    expect(stateOf({ state: "melting" })).toEqual(["open"]);
    // No piece is this wide, so nothing shuts it.
    expect(stateOf({ width: 256 })).toEqual(["open"]);
    const drop: RoomShape = {
      ...{ id: "drop", kind: "room", is: "drop" },
      corners: [
        { id: "a", x: 64, z: 704 },
        { id: "b", x: 896, z: 704 },
        { id: "c", x: 896, z: 896 },
        { id: "d", x: 64, z: 896 },
      ],
    };
    expect(wallsOf(drop, room({})).walls.doors).toEqual([]);
  });
});
