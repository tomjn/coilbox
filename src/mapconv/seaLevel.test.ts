import { describe, expect, it } from "vitest";
import {
  heightsAtSeaLevel,
  seaLevelBounds,
  underWaterShare,
  waterCounts,
} from "./seaLevel";

// Every word once, so the field runs from black to white.
const ramp = waterCounts(Uint16Array.from({ length: 65536 }, (_, i) => i));

describe("the sea level sums", () => {
  it("lowers both heights by the amount the sea is raised", () => {
    // From -20 and 180, the sea 30 higher.
    expect(heightsAtSeaLevel(50, -20, 180)).toEqual({
      minHeight: -50,
      maxHeight: 150,
    });
    expect(heightsAtSeaLevel(0, -20.3, 179.7)).toEqual({
      minHeight: 0,
      maxHeight: 200,
    });
  });

  it("gives the share of samples below 0", () => {
    expect(underWaterShare(ramp, -100, 100)).toBe(0.5);
    expect(underWaterShare(ramp, 0, 200)).toBe(0);
    expect(underWaterShare(ramp, -201, -1)).toBe(1);
  });

  it("runs from just under the lowest ground to just over the highest", () => {
    expect(seaLevelBounds(ramp, -20, 180)).toEqual([-1, 201]);
    const [lowest, highest] = seaLevelBounds(ramp, -20, 180);
    const share = (level: number) => {
      const at = heightsAtSeaLevel(level, -20, 180);
      return underWaterShare(ramp, at.minHeight, at.maxHeight);
    };
    expect(share(lowest)).toBe(0);
    expect(share(highest)).toBe(1);
  });
});
