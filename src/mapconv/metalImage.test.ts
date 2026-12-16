import { describe, expect, it } from "vitest";
import type { MetalSpot } from "./mapDoc";
import {
  drawMetalImage,
  type MetalImageRules,
  MISREAD_BYTES,
  metalCells,
} from "./metalImage";
import { findSpots, METAL_CELL } from "./metalSpots";

const RULES: MetalImageRules = {
  worldWidth: 8192,
  worldHeight: 8192,
  maxMetal: 0.02,
  extractorRadius: 500,
};

/**
 * Draw and read back: the same number of spots, each within one sample of
 * where it was placed and within one byte's worth of its amount.
 */
function readsBack(spots: MetalSpot[], rules: MetalImageRules = RULES) {
  const { grid, unfit } = drawMetalImage(spots, rules);
  expect(unfit).toEqual([]);
  const found = findSpots(grid);
  expect(found).toHaveLength(spots.length);
  for (const spot of spots) {
    const near = found.reduce((a, b) =>
      Math.hypot(a.x - spot.x, a.z - spot.z) <
      Math.hypot(b.x - spot.x, b.z - spot.z)
        ? a
        : b,
    );
    expect(Math.abs(near.x - spot.x)).toBeLessThanOrEqual(METAL_CELL);
    expect(Math.abs(near.z - spot.z)).toBeLessThanOrEqual(METAL_CELL);
    expect(Math.abs(near.metal * rules.maxMetal - spot.metal)).toBeLessThan(
      rules.maxMetal + 1e-9,
    );
    expect(near.reach).toBeLessThanOrEqual(rules.extractorRadius);
  }
  return grid;
}

/** `count` spots on a lattice, with amounts that differ. */
function lattice(count: number): MetalSpot[] {
  const across = Math.ceil(Math.sqrt(count));
  const step = Math.floor(8192 / (across + 1) / METAL_CELL) * METAL_CELL;
  return Array.from({ length: count }, (_, i) => ({
    x: step * ((i % across) + 1),
    z: step * (Math.floor(i / across) + 1),
    metal: 1.5 + (i % 7) * 0.37,
  }));
}

describe("drawMetalImage", () => {
  it.each([2, 20, 200])("reads %i spots back as placed", (count) => {
    readsBack(lattice(count));
  });

  it("reads back spots off the 16 elmo grid", () => {
    readsBack([
      { x: 1001.3, z: 2003.9, metal: 2 },
      { x: 4207.5, z: 611.2, metal: 37.11 },
    ]);
  });

  it("holds the sum exactly", () => {
    for (const metal of [0.02, 0.08, 2, 5.5, 91 * 4 * 0.02, 203 * 0.24]) {
      const { grid } = drawMetalImage([{ x: 4096, z: 4096, metal }], RULES);
      const sum = grid.bytes.reduce((a, b) => a + b, 0);
      expect(sum).toBe(Math.round(metal / RULES.maxMetal));
    }
  });

  it("writes none of the values mapcompile misreads", () => {
    for (const byte of MISREAD_BYTES) {
      for (const cells of [4, 12, 16]) {
        const metal = byte * cells * RULES.maxMetal;
        const grid = readsBack([{ x: 4096, z: 4096, metal }]);
        expect(grid.bytes.some((v) => MISREAD_BYTES.has(v))).toBe(false);
      }
    }
  });

  it("keeps two spots closer together than a disc is wide apart", () => {
    // Alone each disc is about 100 elmos across.
    const metal = 100;
    const { grid } = drawMetalImage([{ x: 4096, z: 4096, metal }], RULES);
    expect(findSpots(grid)[0].reach).toBeGreaterThan(32);
    for (const apart of [32, 48, 64, 96]) {
      readsBack([
        { x: 4096, z: 4096, metal },
        { x: 4096 + apart, z: 4096, metal },
      ]);
      readsBack([
        { x: 4096, z: 4096, metal },
        { x: 4096 + apart, z: 4096 + apart, metal },
      ]);
    }
  });

  it("keeps a spot at the map's edge where it was placed", () => {
    for (const [x, z] of [
      [0, 4096],
      [8192, 4096],
      [4096, 0],
      [4096, 8192],
      [16, 4096],
    ]) {
      readsBack([{ x, z, metal: 60 }]);
    }
  });

  it("has north at the top", () => {
    const { grid } = drawMetalImage([{ x: 4096, z: 256, metal: 2 }], RULES);
    const rows = metalCells(grid).map(([at]) => Math.floor(at / grid.width));
    expect(Math.max(...rows)).toBeLessThan(grid.height / 2);
  });

  it("draws mirrored spots as mirrored discs", () => {
    const { grid } = drawMetalImage(
      [
        { x: 1024, z: 2048, metal: 7.31 },
        { x: 7168, z: 6144, metal: 7.31 },
      ],
      RULES,
    );
    const cells = metalCells(grid);
    const turned = cells.map(([at]) => grid.bytes.length - 1 - at);
    expect(turned.sort((a, b) => a - b)).toEqual(cells.map(([at]) => at));
  });

  it("says Max metal is too low when the radius cannot hold the amount", () => {
    const rules = { ...RULES, extractorRadius: 40 };
    const { unfit } = drawMetalImage([{ x: 4096, z: 4096, metal: 500 }], rules);
    expect(unfit).toEqual([{ index: 0, why: "low" }]);
    expect(
      drawMetalImage([{ x: 4096, z: 4096, metal: 2 }], {
        ...RULES,
        maxMetal: 0,
      }).unfit,
    ).toEqual([{ index: 0, why: "low" }]);
  });

  it("says a neighbour leaves too little room", () => {
    const { unfit } = drawMetalImage(
      [
        { x: 4096, z: 4096, metal: 2 },
        { x: 4096, z: 4096, metal: 2 },
      ],
      RULES,
    );
    expect(unfit.map((u) => u.why)).toEqual(["crowded", "crowded"]);
  });

  it("refuses a spot with no metal or off the map", () => {
    const { unfit } = drawMetalImage(
      [
        { x: 512, z: 512, metal: 0 },
        { x: -16, z: 512, metal: 2 },
      ],
      RULES,
    );
    expect(unfit).toEqual([
      { index: 0, why: "empty" },
      { index: 1, why: "outside" },
    ]);
  });
});
