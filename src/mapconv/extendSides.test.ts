import { describe, expect, it } from "vitest";
import type { Extension, ExtensionWay } from "./bindings";
import {
  addedUnits,
  copyStarts,
  EXTENSION_WAYS,
  extended,
  extendedHeight,
  extendedSymmetries,
} from "./extendSides";
import { SIDES, type Side } from "./resizeSides";

const SIZE = { width: 1024, height: 2048 };
const beside = (side: Side, way: ExtensionWay, gap: number): Extension => ({
  across: side === "west" || side === "east" ? { side, way, gap } : null,
  down: side === "north" || side === "south" ? { side, way, gap } : null,
});
const every = SIDES.flatMap((side) =>
  EXTENSION_WAYS.flatMap((way) => [0, 2].map((gap) => ({ side, way, gap }))),
);

describe("a map that is extended with a copy", () => {
  it("has a symmetry only where the copies make one", () => {
    const all = (across?: ExtensionWay, down?: ExtensionWay) =>
      extendedSymmetries({ across, down });
    expect(all("mirrored")).toEqual(["eastWest"]);
    expect(all(undefined, "mirrored")).toEqual(["northSouth"]);
    expect(all("turned")).toEqual(["centre"]);
    expect(all(undefined, "turned")).toEqual(["centre"]);
    expect(all("repeated")).toEqual([]);
    expect(all(undefined, "repeated")).toEqual([]);
    expect(all("mirrored", "mirrored")).toEqual([
      "eastWest",
      "northSouth",
      "centre",
    ]);
    expect(all("mirrored", "turned")).toEqual(["eastWest"]);
    expect(all("mirrored", "repeated")).toEqual(["eastWest"]);
    expect(all("turned", "mirrored")).toEqual(["northSouth"]);
    expect(all("repeated", "mirrored")).toEqual(["northSouth"]);
    expect(all("turned", "repeated")).toEqual(["centre"]);
    expect(all("repeated", "turned")).toEqual(["centre"]);
    expect(all("turned", "turned")).toEqual([]);
    expect(all("repeated", "repeated")).toEqual([]);
  });

  it.each(every)("goes to the $side, $way, with a gap of $gap", (one) => {
    const { side, way, gap } = one;
    const extension = beside(side, way, gap);
    const { resized, own, copies } = extended(extension, SIZE);
    expect(copies).toHaveLength(1);
    const [{ part, at }] = copies;
    const upright = side === "north" || side === "south";
    const more = (upright ? 2048 : 1024) + gap * 512;
    expect(resized.to).toEqual({
      width: 1024 + (upright ? 0 : more),
      height: 2048 + (upright ? more : 0),
    });
    // The corner of the map lands on a corner of the copy.
    const to = at({ x: own.x, z: own.z });
    expect([part.x, part.x + part.width]).toContain(to.x);
    expect([part.z, part.z + part.height]).toContain(to.z);
    // The line of the copy is its side that faces the map.
    const [[from]] = copyStarts(extension, SIZE);
    expect({ x: from.x + own.x, z: from.z + own.z }).toEqual({
      x: side === "west" ? part.width : part.x,
      z: side === "north" ? part.height : part.z,
    });
  });

  it("has the lines of both copies over the whole of the new map", () => {
    const extension: Extension = {
      across: { side: "west", way: "mirrored", gap: 2 },
      down: { side: "south", way: "repeated", gap: 0 },
    };
    expect(copyStarts(extension, SIZE)).toEqual([
      [
        { x: -1024, z: -0 },
        { x: -1024, z: 4096 },
      ],
      [
        { x: -2048, z: 2048 },
        { x: 1024, z: 2048 },
      ],
    ]);
  });

  it("adds the whole map and the gap at one side", () => {
    expect(addedUnits(beside("north", "turned", 2), SIZE)).toEqual({
      west: 0,
      east: 0,
      north: 6,
      south: 0,
    });
  });

  it("is as high as the copied ground, with a slope between", () => {
    const ground = ({ x, z }: { x: number; z: number }) => x + z / 4;
    const at = (x: number, way: ExtensionWay, side: Side) =>
      extendedHeight({ x, z: 400 }, beside(side, way, 2), SIZE, ground);
    expect(at(500, "mirrored", "east")).toBe(600);
    expect(at(1024 + 512, "mirrored", "east")).toBe(1124);
    expect(at(1024 + 1024 + 100, "mirrored", "east")).toBe(1024);
    expect(at(1024 + 1024 + 100, "repeated", "east")).toBe(200);
    expect(at(1024 + 512, "repeated", "east")).toBe((1124 + 100) / 2);
    expect(at(-1024 - 100, "turned", "west")).toBe(100 + 1648 / 4);
    expect(at(-1024 - 100, "repeated", "west")).toBe(924 + 100);
  });
  it("is as high as the four corners in the middle of where two gaps cross", () => {
    const ground = ({ x, z }: { x: number; z: number }) => x + z / 4;
    const extension: Extension = {
      across: { side: "east", way: "repeated", gap: 2 },
      down: { side: "south", way: "mirrored", gap: 2 },
    };
    const at = (x: number, z: number) =>
      extendedHeight({ x, z }, extension, SIZE, ground);
    // Corners of 1536 and 512 beside the gap in the north, and the same in the south.
    expect(at(1024 + 512, 2048 + 512)).toBe(1024);
    expect(at(1024 + 1024 + 100, 2048 + 1024 + 48)).toBe(100 + 2000 / 4);
    expect(at(500, 2048 + 512)).toBe(500 + 512);
  });
});
