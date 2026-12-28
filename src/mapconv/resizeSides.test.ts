import { describe, expect, it } from "vitest";
import {
  linkedSides,
  linkFields,
  readSides,
  takesAll,
  typeSide,
} from "./resizeSides";
import { copyFolds, SYMMETRIES } from "./symmetry";

const EMPTY = { west: "", east: "", north: "", south: "" };

describe("the sides that a symmetry links", () => {
  it("leaves the others alone where there is none", () => {
    expect(typeSide(EMPTY, "west", "2", "none")).toEqual({
      ...EMPTY,
      west: "2",
    });
  });

  it.each(
    SYMMETRIES.flatMap((one) => [[one, "2"] as const, [one, "-1"] as const]),
  )("keeps what is symmetric so under %s with %s", (symmetry, text) => {
    const old = { width: 4096, height: 4096 };
    const point = { x: 700, z: 1300 };
    for (const side of ["west", "east", "north", "south"] as const) {
      const added = readSides(typeSide(EMPTY, side, text, symmetry));
      if (!added) throw new Error("the sides do not read");
      const moved = ({ x, z }: typeof point) => ({
        x: x + added.west * 512,
        z: z + added.north * 512,
      });
      const width = old.width + (added.west + added.east) * 512;
      const height = old.height + (added.north + added.south) * 512;
      const before = copyFolds(symmetry, old.width, old.height);
      const after = copyFolds(symmetry, width, height);
      expect(after).toHaveLength(before.length);
      expect(after.map((fold) => fold(moved(point)))).toEqual(
        before.map((fold) => moved(fold(point))),
      );
    }
  });

  it("links opposite sides under a ring, as under a half turn", () => {
    expect(linkedSides("ring5")).toEqual(linkedSides("centre"));
  });

  it("takes the first side of each group when the link goes on", () => {
    const fields = { west: "2", east: "4", north: "6", south: "" };
    expect(linkFields(fields, "centre")).toEqual({
      west: "2",
      east: "2",
      north: "6",
      south: "6",
    });
    expect(linkFields(fields, "eastWest")).toEqual({ ...fields, east: "2" });
    expect(linkFields(fields, "none")).toEqual(fields);
    expect(linkedSides("quarterTurn")).toHaveLength(1);
  });
});

describe("the units typed", () => {
  it("reads whole numbers, and nothing as 0", () => {
    expect(readSides({ ...EMPTY, west: "-2", south: " 3 " })).toEqual({
      west: -2,
      east: 0,
      north: 0,
      south: 3,
    });
  });

  it.each(["-1.5", "1.5", "two", "1e99"])("does not read %s", (text) => {
    expect(readSides({ ...EMPTY, east: text })).toBeNull();
  });

  it("knows when nothing of the map is left", () => {
    const none = { west: 0, east: 0, north: 0, south: 0 };
    const size = { width: 4, height: 2 };
    expect(takesAll(size, { ...none, west: -2, east: -1 })).toBe(false);
    expect(takesAll(size, { ...none, west: -2, east: -2 })).toBe(true);
    // Ground added at the other side is no part of the map.
    expect(takesAll(size, { ...none, north: -2, south: 4 })).toBe(true);
  });
});
