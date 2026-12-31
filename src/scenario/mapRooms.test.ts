import { describe, expect, it } from "vitest";
import {
  doorLabels,
  doorPlace,
  type MapDoor,
  type MapRooms,
  parseMapRooms,
} from "./mapRooms";

/** Issue #7510: the file of rooms in a map, and what its doors are called. */
const at = (id: string, x: number, z: number, name?: string): MapDoor => ({
  ...{ id, state: "open", x1: x - 48, z1: z, x2: x + 48, z2: z },
  ...(name !== undefined && { name }),
});

describe("the file of rooms", () => {
  const door = {
    ...{ id: "d1", x1: 736, z1: 320, x2: 736, z2: 576 },
    ...{ state: "shut", top: 57, clear: 256 },
    leaf: [[748, 321]],
  };
  const file = (doors: unknown) => ({
    ...{ cell: 64, across: 1, down: 1, height: 200, ceiling: 57 },
    ...{ rows: ["ssrr"], doors },
  });

  it("gives the doors, and whether each has leaves", () => {
    const { leaf: _, ...gap } = door;
    const read = parseMapRooms(
      file([
        { ...door, name: " Main gate " },
        { ...gap, id: 2 },
      ]),
      true,
    );
    expect(read).toEqual({
      ...{ deformable: true, across: 1, down: 1, rows: ["ssrr"] },
      doors: [
        {
          ...{ id: "d1", name: "Main gate", x1: 736, z1: 320, x2: 736 },
          ...{ z2: 576, state: "shut", clear: 256 },
        },
        {
          ...{ id: 2, x1: 736, z1: 320, x2: 736, z2: 576 },
          ...{ state: "shut", clear: 256, moves: false },
        },
      ],
    } satisfies MapRooms);
  });

  it("has no doors when its list is left out or empty, and leaves out one that is none", () => {
    for (const doors of [undefined, {}, [], [{ ...door, x1: "a" }, 3]])
      expect(parseMapRooms(file(doors), true)?.doors).toEqual([]);
  });

  it("is refused without the rows", () => {
    for (const value of [undefined, 4, [], {}, { ...file([]), rows: [1] }])
      expect(parseMapRooms(value, true)).toBeNull();
  });
});

describe("what a door is called", () => {
  const labels = (doors: MapDoor[]) => Object.fromEntries(doorLabels(doors));

  it("is its name, or its place from north to south and west to east", () => {
    expect(
      labels([
        at("south", 100, 900),
        at("east", 800, 100),
        at("gate", 400, 500, "Main gate"),
        at("west", 100, 100),
      ]),
    ).toEqual({
      ...{ west: "Door 1", east: "Door 2" },
      ...{ gate: "Main gate", south: "Door 4" },
    });
  });

  it("is never the same for two", () => {
    expect(
      labels([
        at("a", 100, 100),
        at("b", 100, 200, "Door 1"),
        at("c", 100, 300, "Lock"),
        at("d", 100, 400, "Lock"),
      ]),
    ).toEqual({ a: "Door 1 (2)", b: "Door 1", c: "Lock", d: "Lock (2)" });
  });

  it("goes with how wide it is and where", () => {
    expect(doorPlace(at("a", 100.4, 200))).toBe("96 wide · x 100, z 200");
    expect(doorPlace({ ...at("a", 100, 200), clear: 80 })).toBe(
      "80 wide · x 100, z 200",
    );
  });
});
