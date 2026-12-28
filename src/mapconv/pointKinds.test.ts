import { describe, expect, it } from "vitest";

import type { PointKind, PointOverlay } from "./mapDoc";
import { allowedKinds, pickKind, pointFeatures } from "./pointKinds";

const kind = (id: string, from?: number, feature?: string): PointKind => ({
  id,
  ...(from !== undefined && { from }),
  ...(feature !== undefined && { feature }),
});

const ids = (kinds: PointKind[], value?: number) =>
  allowedKinds(kinds, value).map((one) => one.id);

describe("allowedKinds", () => {
  const BY_VALUE = [kind("a", 0), kind("b", 100), kind("c", 300)];

  it("allows every kind with all From blank", () => {
    const blank = [kind("a"), kind("b")];
    expect(ids(blank, 5)).toEqual(["a", "b"]);
    expect(ids(blank)).toEqual(["a", "b"]);
  });

  it.each([
    [150, "b"],
    [100, "b"],
    [999, "c"],
    [-5, "a"],
    [undefined, "a"],
  ])("a value of %s gets %s", (value, id) => {
    expect(ids(BY_VALUE, value)).toEqual([id]);
  });

  it("counts a blank From as below every number", () => {
    const kinds = [kind("a", -1000), kind("b")];
    expect(ids(kinds)).toEqual(["b"]);
    expect(ids(kinds, -2000)).toEqual(["b"]);
    expect(ids(kinds, 0)).toEqual(["a"]);
  });

  it("allows all that share a From value, and nothing with no kinds", () => {
    const kinds = [kind("a", 0), kind("b", 100), kind("c", 100)];
    expect(ids(kinds, 150)).toEqual(["b", "c"]);
    expect(ids([], 150)).toEqual([]);
  });
});

describe("pickKind", () => {
  const kinds = [kind("a"), kind("b"), kind("c")];

  it("takes the first and last allowed kinds at the ends of the random range", () => {
    expect(pickKind(kinds, undefined, () => 0)).toBe("a");
    expect(pickKind(kinds, undefined, () => 0.9999)).toBe("c");
    expect(pickKind([], 1, () => 0)).toBeUndefined();
  });
});

describe("pointFeatures", () => {
  it("leaves out points with no kind, an unknown one or one with no feature", () => {
    const overlay: PointOverlay = {
      key: "oil",
      color: "#000000",
      kinds: [kind("seep", undefined, "oil_seep"), kind("bare")],
      points: [
        { x: 1, z: 2, rot: 90, kind: "seep" },
        { x: 3, z: 4, rot: 0 },
        { x: 5, z: 6, rot: 0, kind: "gone" },
        { x: 7, z: 8, rot: 0, kind: "bare" },
      ],
    };
    expect(pointFeatures([overlay])).toEqual([
      { name: "oil_seep", x: 1, z: 2, rot: 90 },
    ]);
  });
});
