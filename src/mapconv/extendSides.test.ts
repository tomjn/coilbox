import { describe, expect, it } from "vitest";
import type { Extension, ExtensionWay } from "./bindings";
import {
  addedUnits,
  copyStart,
  EXTENSION_WAYS,
  extended,
  extendedHeight,
  extendedSymmetries,
} from "./extendSides";
import { SIDES } from "./resizeSides";

const SIZE = { width: 1024, height: 2048 };
const every = SIDES.flatMap((side) =>
  EXTENSION_WAYS.flatMap((way) =>
    [0, 2].map((gap): Extension => ({ side, way, gap })),
  ),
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

  it.each(every)("goes to the $side, $way, with a gap of $gap", (extension) => {
    const { resized, own, other, copy, back } = extended(extension, SIZE);
    const upright = extension.side === "north" || extension.side === "south";
    const more = (upright ? 2048 : 1024) + extension.gap * 512;
    expect(resized.to).toEqual({
      width: 1024 + (upright ? 0 : more),
      height: 2048 + (upright ? more : 0),
    });
    // The corner of the map lands on a corner of the copy, and back.
    const corner = { x: own.x, z: own.z };
    const at = copy.at(corner);
    expect([other.x, other.x + other.width]).toContain(at.x);
    expect([other.z, other.z + other.height]).toContain(at.z);
    expect(back(at)).toEqual(corner);
    // The line of the copy is its side that faces the map.
    const [from] = copyStart(extension, SIZE);
    const line = { x: from.x + own.x, z: from.z + own.z };
    expect(line).toEqual({
      x: extension.side === "west" ? other.width : other.x,
      z: extension.side === "north" ? other.height : other.z,
    });
  });

  it("adds the whole map and the gap at one side", () => {
    expect(addedUnits({ side: "north", way: "turned", gap: 2 }, SIZE)).toEqual({
      west: 0,
      east: 0,
      north: 6,
      south: 0,
    });
  });

  it("is as high as the copied ground, with a slope between", () => {
    const ground = ({ x, z }: { x: number; z: number }) => x + z / 4;
    const at = (x: number, way: ExtensionWay, side: Extension["side"]) =>
      extendedHeight({ x, z: 400 }, { side, way, gap: 2 }, SIZE, ground);
    expect(at(500, "mirrored", "east")).toBe(600);
    expect(at(1024 + 512, "mirrored", "east")).toBe(1124);
    expect(at(1024 + 1024 + 100, "mirrored", "east")).toBe(1024);
    expect(at(1024 + 1024 + 100, "repeated", "east")).toBe(200);
    expect(at(1024 + 512, "repeated", "east")).toBe((1124 + 100) / 2);
    expect(at(-1024 - 100, "turned", "west")).toBe(100 + 1648 / 4);
    expect(at(-1024 - 100, "repeated", "west")).toBe(924 + 100);
  });
});
