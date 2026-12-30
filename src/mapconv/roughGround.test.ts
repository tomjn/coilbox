import { describe, expect, it } from "vitest";
import cases from "../../shared/ground-materials.json";
import { noise } from "./roughGround";

describe("the noise of rough materials", () => {
  it("is that of Compile", () => {
    for (const [x, z, side, seed, wanted] of cases.roughNoise.cases)
      expect(noise(x, z, side, seed)).toBeCloseTo(wanted, 8);
  });
});
