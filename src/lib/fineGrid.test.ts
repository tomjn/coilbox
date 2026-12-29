import { describe, expect, it } from "vitest";
import {
  COARSE,
  type FineSide,
  fineRectAt,
  fineSide,
  fineStart,
  reliefUvOf,
} from "./fineGrid";

const side = (units: number) => fineSide(units * 64) as FineSide;

describe("the fine grid along a side", () => {
  it.each([
    [8, 1, 1, 512],
    [12, 1.5, 3, 510],
    [16, 2, 2, 512],
    [20, 2.5, 5, 510],
    [32, 4, 4, 512],
    [64, 8, 8, 512],
  ])("of %d units", (units, coarseStep, snap, length) => {
    expect(side(units)).toEqual({
      squares: units * 64,
      ...{ coarseStep, snap, length },
    });
  });

  it("is the whole side of a map with fewer squares than it can have", () => {
    expect(side(6)).toMatchObject({ squares: 384, length: 384 });
    expect(fineStart(side(6), 0.9)).toBe(0);
  });

  it("is none where the two grids have too few lines together", () => {
    expect(fineSide(1023)).toBeNull();
    expect(fineSide(100.5)).toBeNull();
    expect(fineSide(0)).toBeNull();
  });
});

describe("where the fine grid starts", () => {
  it.each([12, 16, 20, 32, 64])(
    "is on lines of both grids and on the map, for %d units",
    (units) => {
      const own = side(units);
      for (let middle = -0.1; middle <= 1.1; middle += 0.013) {
        const from = fineStart(own, middle);
        for (const end of [from, from + own.length]) {
          expect(Number.isInteger(end)).toBe(true);
          expect(Number.isInteger(end / own.coarseStep)).toBe(true);
          expect(end).toBeGreaterThanOrEqual(0);
          expect(end).toBeLessThanOrEqual(own.squares);
        }
        // Its middle is as near as the lines let it be, but at the ends of the map.
        const off = Math.abs(from + own.length / 2 - middle * own.squares);
        if (from > 0 && from + own.length < own.squares)
          expect(off).toBeLessThanOrEqual(own.snap / 2 + 1e-9);
      }
      expect(fineStart(own, 0)).toBe(0);
      expect(fineStart(own, 1)).toBe(own.squares - own.length);
    },
  );
});

describe("the place of the fine grid in the terrain's UVs", () => {
  it("has the south first, and stays on a map that is not square", () => {
    const [across, down] = [side(32), side(8)];
    expect(fineRectAt(across, down, { x: 0.5, z: 0.1 })).toEqual([
      0.375, 0, 0.625, 1,
    ]);
    const square = side(32);
    expect(fineRectAt(square, square, { x: 0, z: 0 })).toEqual([
      0, 0.75, 0.25, 1,
    ]);
    expect(fineRectAt(square, square, { x: 1, z: 1 })).toEqual([
      0.75, 0, 1, 0.25,
    ]);
  });

  it("is on the coarse grid's lines from the south too", () => {
    const own = side(20);
    for (const z of [0.2, 0.41, 0.77]) {
      const [, south, , north] = fineRectAt(own, own, { x: 0, z });
      for (const line of [south * COARSE, north * COARSE])
        expect(line).toBeCloseTo(Math.round(line), 9);
    }
  });
});

it("has the first and last corner on the middles of the outer texels", () => {
  const [scaleX, scaleY, x, y] = reliefUvOf(4, 2);
  expect(x).toBeCloseTo(0.5 / 5);
  expect(scaleX + x).toBeCloseTo(4.5 / 5);
  expect(y).toBeCloseTo(0.5 / 3);
  expect(scaleY + y).toBeCloseTo(2.5 / 3);
});
