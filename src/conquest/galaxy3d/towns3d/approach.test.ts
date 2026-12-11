import { describe, expect, it } from "vitest";
import { planTowns } from "../towns";
import { gridApproach, gridCell } from "./approach";
import { OPEN_GRID, streetGap } from "./layout";

const town = planTowns([{ x: 4, z: -3, capital: true, roads: [0.4] }], 7)[0];
const approach = gridApproach(town, OPEN_GRID);
const [bu, bv] = OPEN_GRID.blockLots.map((n) => n * OPEN_GRID.lot);

/** A world point in the town's frame. */
const frame = ([x, z]: [number, number]) => {
  const dx = x - town.x;
  const dz = z - town.z;
  const c = Math.cos(town.axis);
  const s = Math.sin(town.axis);
  return [dx * c + dz * s, -dx * s + dz * c];
};

describe("gridCell", () => {
  it("names the same block twice inside one and the two beside a street", () => {
    expect(gridCell(OPEN_GRID.avenue, bu, OPEN_GRID)).toEqual({
      inner: 0,
      outer: 0,
    });
    expect(gridCell(-OPEN_GRID.avenue, bu, OPEN_GRID)).toEqual({
      inner: -1,
      outer: -1,
    });
    expect(gridCell(0, bu, OPEN_GRID)).toEqual({ inner: -1, outer: 0 });
    const street = OPEN_GRID.avenue / 2 + bu + OPEN_GRID.street / 2;
    expect(gridCell(street, bu, OPEN_GRID)).toEqual({ inner: 0, outer: 1 });
    expect(gridCell(-street, bu, OPEN_GRID)).toEqual({ inner: -1, outer: -2 });
  });
});

describe("gridApproach", () => {
  for (const angle of [0, 0.5, 1.6, 2.9, 4.1, 5.5]) {
    it(`brings a road from ${angle} onto the middle of a street`, () => {
      const r = approach.stop(angle) + 0.5;
      const at: [number, number] = [
        town.x + r * Math.cos(angle),
        town.z + r * Math.sin(angle),
      ];
      const path = approach.entry(at);
      expect(path.length).toBeGreaterThan(1);
      // The last two points lie down the middle of one street.
      const [u1, v1] = frame(path[path.length - 2]);
      const [u2, v2] = frame(path[path.length - 1]);
      const alongU = Math.abs(v1 - v2) < 1e-9;
      expect(alongU || Math.abs(u1 - u2) < 1e-9).toBe(true);
      const gap = alongU
        ? streetGap(v2, bv, OPEN_GRID)
        : streetGap(u2, bu, OPEN_GRID);
      expect(gap.width).toBeGreaterThan(0);
      expect(gap.off).toBeLessThan(1e-9);
      // It ends nearer the centre than it starts.
      expect(Math.hypot(u2, v2)).toBeLessThan(r);
    });
  }

  it("cuts a road no further out than its reach", () => {
    for (let k = 0; k < 36; k++)
      expect(approach.stop((k / 36) * 2 * Math.PI)).toBeLessThanOrEqual(
        approach.reach,
      );
  });
});
