import { describe, expect, it } from "vitest";
import { goneAreas, newCorners, newHeight } from "./useSizeOutline";

const SIZE = { width: 2048, height: 1024 };
const NONE = { west: 0, east: 0, north: 0, south: 0 };

describe("the outline of a new map size", () => {
  it("goes round the ground that is added and inside what is cut off", () => {
    const corners = newCorners(SIZE, { ...NONE, west: 2, east: -1 });
    expect(corners).toEqual([
      { x: -1024, z: -0 },
      { x: 1536, z: -0 },
      { x: 1536, z: 1024 },
      { x: -1024, z: 1024 },
    ]);
  });

  it("covers what is cut off once", () => {
    const added = { west: -1, east: -2, north: -1, south: 3 };
    const areas = goneAreas(SIZE, added);
    expect(areas).toEqual([
      { x: 0, z: 0, width: 512, height: 1024 },
      { x: 1024, z: 0, width: 1024, height: 1024 },
      { x: 512, z: 0, width: 512, height: 512 },
    ]);
    expect(goneAreas(SIZE, { ...NONE, west: 2 })).toEqual([]);
  });

  it("is on the ground of the map, and at the height of the new ground", () => {
    const heights = { west: 1, east: 2, north: 3, south: null };
    const at = (x: number, z: number) =>
      newHeight({ x, z }, SIZE, heights, () => 50);
    expect(at(100, 0)).toBe(50);
    expect(at(2048, 1024)).toBe(50);
    expect(at(-1, -1)).toBe(1);
    expect(at(2049, 0)).toBe(2);
    expect(at(5, -1)).toBe(3);
    expect(at(5, 1025)).toBe(0);
  });
});
