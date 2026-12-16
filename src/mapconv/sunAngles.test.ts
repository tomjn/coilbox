import { describe, expect, it } from "vitest";

import { anglesFromSunDir, dragSun, sunDirFromAngles } from "./sunAngles";

describe("sunDirFromAngles", () => {
  it("points along the compass, with north at -z", () => {
    expect(sunDirFromAngles({ direction: 0, height: 0 })).toEqual([0, 0, -1]);
    expect(sunDirFromAngles({ direction: 90, height: 0 })).toEqual([1, 0, 0]);
    expect(sunDirFromAngles({ direction: 180, height: 0 })).toEqual([0, 0, 1]);
    expect(sunDirFromAngles({ direction: 270, height: 0 })).toEqual([-1, 0, 0]);
  });

  it("points straight up at a height of 90, whatever the direction", () => {
    expect(sunDirFromAngles({ direction: 137, height: 90 })).toEqual([0, 1, 0]);
  });

  it("stops at the horizon and overhead", () => {
    expect(sunDirFromAngles({ direction: 90, height: -20 })).toEqual([1, 0, 0]);
    expect(sunDirFromAngles({ direction: 90, height: 120 })).toEqual([0, 1, 0]);
  });
});

describe("anglesFromSunDir", () => {
  it("reads a vector of any length", () => {
    expect(anglesFromSunDir([3, 3, 0])).toEqual({ direction: 90, height: 45 });
    expect(anglesFromSunDir([0, 1, 2])).toEqual({
      direction: 180,
      height: 26.6,
    });
  });

  it("reads straight up as direction 0", () => {
    expect(anglesFromSunDir([0, 5, 0])).toEqual({ direction: 0, height: 90 });
  });

  it("reads a sun below the horizon as on it", () => {
    expect(anglesFromSunDir([1, -1, 0]).height).toBe(0);
  });

  it("gives back the angles a sunDir was made from", () => {
    for (const angles of [
      { direction: 0, height: 0 },
      { direction: 45, height: 10 },
      { direction: 215, height: 63 },
      { direction: 315, height: 89 },
    ]) {
      const back = anglesFromSunDir(sunDirFromAngles(angles));
      expect(back.direction).toBeCloseTo(angles.direction, 0);
      expect(back.height).toBeCloseTo(angles.height, 0);
    }
  });
});

describe("dragSun", () => {
  it("turns with a drag right and rises with a drag up", () => {
    expect(dragSun({ direction: 350, height: 40 }, 40, -20)).toEqual({
      direction: 10,
      height: 50,
    });
  });

  it("keeps to tenths of a degree", () => {
    expect(dragSun({ direction: 125, height: 55.9 }, 0, 80).height).toBe(15.9);
  });

  it("stops at the horizon and overhead", () => {
    expect(dragSun({ direction: 0, height: 40 }, 0, 1000).height).toBe(0);
    expect(dragSun({ direction: 0, height: 40 }, 0, -1000).height).toBe(90);
  });
});
