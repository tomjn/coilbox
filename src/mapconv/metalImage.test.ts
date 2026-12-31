import { describe, expect, it } from "vitest";
import type { MetalSpot } from "./mapDoc";
import { docSpots } from "./metalEdits";
import {
  drawMetalImage,
  type MetalImageRules,
  MISREAD_BYTES,
  metalCells,
  SPOTS_MAX_METAL,
} from "./metalImage";
import {
  EXTRACTS_METAL,
  findSpots,
  METAL_CELL,
  type MetalGrid,
} from "./metalSpots";

const RULES: MetalImageRules = {
  worldWidth: 8192,
  worldHeight: 8192,
  // One byte is worth 0.02 metal a second to the extractor.
  maxMetal: 20,
  extractorRadius: 500,
};

/** What one metal map byte is worth to the extractor, in metal a second. */
const perByte = (rules: MetalImageRules) => EXTRACTS_METAL * rules.maxMetal;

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
    expect(Math.abs(near.metal * perByte(rules) - spot.metal)).toBeLessThan(
      perByte(rules) + 1e-9,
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
      expect(sum).toBe(Math.round(metal / perByte(RULES)));
    }
  });

  it("holds the sum when almost every byte would be a misread one", () => {
    // 3830 over 21 samples is 182 and a bit.
    const metal = 3830 * perByte(RULES);
    const { grid } = drawMetalImage([{ x: 4104, z: 2056, metal }], RULES);
    expect(grid.bytes.reduce((a, b) => a + b, 0)).toBe(3830);
    expect(grid.bytes.some((v) => MISREAD_BYTES.has(v))).toBe(false);
  });

  it("writes none of the values mapcompile misreads", () => {
    for (const byte of MISREAD_BYTES) {
      for (const cells of [4, 12, 16]) {
        const metal = byte * cells * perByte(RULES);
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
    expect(unfit).toMatchObject([{ index: 0, why: "low" }]);
    expect(
      drawMetalImage([{ x: 4096, z: 4096, metal: 2 }], {
        ...RULES,
        maxMetal: 0,
      }).unfit,
    ).toMatchObject([{ index: 0, why: "low" }]);
  });

  it.each([
    [4096, 4096, 2, 100],
    [4096, 4096, 500, 40],
    [4100, 4090, 3.3, 16],
    [8, 8, 7, 100],
  ])(
    "says what Max metal a spot at %f, %f with %f metal needs in a radius of %f",
    (x, z, metal, extractorRadius) => {
      const spots = [{ x, z, metal }];
      const at = (maxMetal: number) => {
        const { unfit, wide } = drawMetalImage(spots, {
          ...RULES,
          extractorRadius,
          maxMetal,
        });
        return [...unfit, ...wide].map((spot) => spot.needs);
      };
      const needs = at(1e-9)[0] ?? 0;
      // Enough for the spot to be written, and in a disc that is not wide.
      expect(at(needs)).toEqual([]);
      // Rounded up to two digits, so no more than a tenth over the least.
      expect(at(needs * 0.89)).toEqual([needs]);
      expect(String(needs)).toMatch(/^[0.]*\d\.?\d?0*$/);
    },
  );

  it("says no Max metal for a radius that covers no sample", () => {
    const rules = { ...RULES, extractorRadius: 1 };
    const { unfit } = drawMetalImage([{ x: 4096, z: 4096, metal: 2 }], rules);
    expect(unfit).toEqual([{ index: 0, why: "low" }]);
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

describe("a spot stays one spot in a game", () => {
  const rules = { ...RULES, worldWidth: 2048, worldHeight: 2048 };

  /** How many spots Splinter Faction 0.2.26 finds, by the rules of its
   *  `map_defined` placement: columns first, a mean of at least 0.1 metal over 3
   *  by 3 cells, and 9 cells from every one before it. */
  function found({ bytes, width, height }: MetalGrid, maxMetal: number) {
    const spots: [number, number][] = [];
    for (let x = 1; x < width - 1; x++)
      for (let z = 1; z < height - 1; z++) {
        if (spots.some(([a, b]) => Math.hypot(x - a, z - b) < 9)) continue;
        let sum = 0;
        for (let dx = -1; dx <= 1; dx++)
          for (let dz = -1; dz <= 1; dz++)
            sum += bytes[(z + dz) * width + x + dx] * maxMetal;
        if (sum / 9 >= 0.1) spots.push([x, z]);
      }
    return spots.length;
  }

  const PLACES = [0, 3, 4, 8, 11].flatMap((dx) =>
    [0, 4, 8, 14].map((dz) => ({ x: 1024 + dx, z: 1024 + dz })),
  );

  it("from 0.5 to 10 metal at the value for spots, with the metal that was typed", () => {
    for (const at of PLACES)
      for (let metal = 0.5; metal <= 10; metal += 0.25) {
        const maxMetal = SPOTS_MAX_METAL;
        const { grid, unfit, wide } = drawMetalImage([{ ...at, metal }], {
          ...rules,
          maxMetal,
        });
        expect([unfit, wide]).toEqual([[], []]);
        expect(found(grid, maxMetal)).toBe(1);
        const [spot] = docSpots(findSpots(grid), maxMetal);
        expect(Math.abs(spot.metal - metal)).toBeLessThanOrEqual(0.0007);
      }
  });

  it("is said to be wide exactly where Splinter Faction finds several", () => {
    let wides = 0;
    for (const at of PLACES)
      for (const maxMetal of [0.02, 0.5, 1, 1.25, 2])
        for (const metal of [0.2, 0.5, 1, 2, 4, 8.5, 10, 12, 20]) {
          const { grid, wide } = drawMetalImage([{ ...at, metal }], {
            ...rules,
            maxMetal,
          });
          expect(wide.length > 0).toBe(found(grid, maxMetal) > 1);
          if (wide.length === 0) continue;
          wides++;
          const { needs } = wide[0];
          expect(needs).toBeGreaterThan(maxMetal);
          const mended = drawMetalImage([{ ...at, metal }], {
            ...rules,
            maxMetal: needs,
          });
          expect([mended.unfit, mended.wide]).toEqual([[], []]);
          expect(found(mended.grid, needs)).toBe(1);
        }
    expect(wides).toBeGreaterThan(0);
  });

  it("does not run into a neighbour", () => {
    const spots = [
      { x: 960, z: 1024, metal: 2 },
      { x: 1056, z: 1024, metal: 2 },
    ];
    const at = { ...rules, maxMetal: SPOTS_MAX_METAL };
    const { grid, unfit, wide } = drawMetalImage(spots, at);
    expect([unfit, wide]).toEqual([[], []]);
    const read = docSpots(findSpots(grid), at.maxMetal);
    expect(read).toHaveLength(2);
    for (const [i, { x, z, metal }] of read.entries()) {
      expect([x, z]).toEqual([spots[i].x, spots[i].z]);
      expect(metal).toBeCloseTo(2, 2);
    }
  });
});

describe("a spot's metal is what an extractor takes a second", () => {
  // The engine's income is extractsMetal x maxMetal x the bytes it covers.
  const rules = { ...RULES, maxMetal: 0.02 };
  const read = (grid: ReturnType<typeof drawMetalImage>["grid"]) =>
    docSpots(findSpots(grid, rules.extractorRadius), rules.maxMetal);

  it("draws a layout spot of 2.0 and reads 2.0 back", () => {
    const layout = [{ x: 4096, z: 4096, metal: 2 }];
    const { grid, unfit } = drawMetalImage(layout, rules);
    expect(unfit).toEqual([]);
    expect(grid.bytes.reduce((a, b) => a + b, 0)).toBe(100000);
    const [spot, ...more] = read(grid);
    expect(more).toEqual([]);
    expect(Math.abs(spot.metal - 2)).toBeLessThanOrEqual(perByte(rules));
  });

  it.each([1.7, 2, 2.1, 2.3, 3.1415])(
    "draws a metal map read into spots back with the same bytes, at %f",
    (metal) => {
      const first = drawMetalImage([{ x: 4096, z: 2048, metal }], rules).grid;
      const again = drawMetalImage(read(first), rules).grid;
      expect(metalCells(again)).toEqual(metalCells(first));
    },
  );

  it("counts only the samples within the extractor radius", () => {
    // A strip of 5 cells, 64 elmos from end to end, centred on the middle one.
    const bytes = new Uint8Array(64);
    bytes.fill(100, 10, 15);
    const grid = { bytes, width: 8, height: 8 };
    expect(findSpots(grid)[0].metal).toBe(500);
    expect(findSpots(grid, 32)[0].metal).toBe(500);
    expect(findSpots(grid, 31)[0].metal).toBe(300);
  });

  it("says Max metal is too low just below what the radius can hold", () => {
    // 12 samples lie within 32 elmos of a cell corner, 255 each.
    const near = { ...rules, extractorRadius: 32 };
    const enough = 2 / (EXTRACTS_METAL * 12 * 255);
    const at = (maxMetal: number) =>
      drawMetalImage([{ x: 512, z: 512, metal: 2 }], { ...near, maxMetal })
        .unfit;
    expect(at(enough * 1.001)).toEqual([]);
    expect(at(enough * 0.999)).toMatchObject([{ index: 0, why: "low" }]);
  });
});
