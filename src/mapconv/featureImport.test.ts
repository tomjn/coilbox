import { describe, expect, it } from "vitest";
import { importedFeatures } from "./featureImport";

describe("importedFeatures", () => {
  it("draws an angle for each feature that asks for a random one", () => {
    const { features } = importedFeatures(
      [
        { name: "a", x: 1, z: 2, rot: null },
        { name: "b", x: 1, z: 2, rot: -90 },
      ],
      64,
      64,
      () => 0.5,
    );
    expect(features.map((f) => f.rot)).toEqual([180, 270]);
  });

  it("leaves out and counts what stands off the map", () => {
    const read = [
      { name: "on", x: 64, z: 0, rot: 0 },
      { name: "east", x: 65, z: 0, rot: 0 },
      { name: "north", x: 0, z: -1, rot: 0 },
    ];
    const { features, offMap } = importedFeatures(read, 64, 64);
    expect(features.map((f) => f.name)).toEqual(["on"]);
    expect(offMap).toBe(2);
  });
});
