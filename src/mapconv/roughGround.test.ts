import { describe, expect, it } from "vitest";
import cases from "../../shared/ground-materials.json";
import { noise, roughShore, roughSlope } from "./roughGround";

// `rough.rs` reads the same cases.
describe("the ground by the shape of the land", () => {
  it("has the noise of Compile", () => {
    expect(cases.roughNoise.cases).not.toHaveLength(0);
    for (const [x, z, side, seed, wanted] of cases.roughNoise.cases)
      expect(noise(x, z, side, seed)).toBeCloseTo(wanted, 8);
  });

  it("has the slopes of Compile", () => {
    expect(cases.roughSlope.cases).not.toHaveLength(0);
    for (const [from, to, angle, x, z, wanted] of cases.roughSlope.cases)
      expect(roughSlope({ from, to }, angle, x, z)).toBeCloseTo(wanted, 8);
  });

  it("has the shore of Compile", () => {
    expect(cases.roughShore.cases).not.toHaveLength(0);
    for (const row of cases.roughShore.cases) {
      const [near, height, top, gaps, x, z, wanted] = row;
      expect(roughShore({ near, height, top }, gaps, x, z)).toBeCloseTo(
        wanted,
        8,
      );
    }
  });
});
