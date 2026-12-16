import { describe, expect, it } from "vitest";
import { measureBetween, slopeAt } from "./measure";

/** A field level at 50 until x = 100, then climbing one elmo in one. */
const ramp = ({ x }: { x: number }) => 50 + Math.max(0, x - 100);

describe("slopeAt", () => {
  it("is nothing on a flat field", () => {
    expect(slopeAt(() => 30, { x: 200, z: 200 }, 512, 512)).toBe(0);
  });

  it("is the ramp's angle on a ramp, whichever way it runs", () => {
    expect(slopeAt(ramp, { x: 300, z: 200 }, 512, 512)).toBeCloseTo(45);
    const alongZ = ({ z }: { z: number }) => -z;
    expect(slopeAt(alongZ, { x: 200, z: 200 }, 512, 512)).toBeCloseTo(45);
  });

  it("is still the ramp's angle at the edge of the map", () => {
    expect(slopeAt(ramp, { x: 512, z: 0 }, 512, 512)).toBeCloseTo(45);
  });
});

describe("measureBetween", () => {
  it("gives the flat distance, the height difference and the average slope", () => {
    const got = measureBetween(ramp, { x: 0, z: 0 }, { x: 300, z: 400 });
    expect(got.distance).toBe(500);
    expect(got.rise).toBe(200);
    expect(got.slope).toBeCloseTo(21.8, 1);
  });

  it("has no slope between a point and itself", () => {
    const at = { x: 40, z: 40 };
    expect(measureBetween(ramp, at, at)).toEqual({
      distance: 0,
      rise: 0,
      slope: 0,
    });
  });
});
