/**
 * The Slope and Passable layers' arithmetic (issue #6069): the heights built
 * from a source image are the compiled map's, and the cell colours.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { heightsOf, type MoveClassSpec, slopeMap } from "./playability";
import { compiledHeightGrid } from "./sourceHeights";
import {
  BLOCKED_RGB,
  CUT_OFF_RGB,
  paintPassable,
  paintSlope,
  type TerrainPicture,
} from "./terrainLayers";

/**
 * The height words of a `.smf` that `mapcompile` wrote for a 128 square map
 * from a 200 by 200 heightmap of {@link sourceWord}, with clamping on. So the
 * image was both resized and stretched.
 */
function compiledWords(): Uint16Array {
  const bytes = gunzipSync(
    readFileSync(join(__dirname, "fixtures/compiled-heights.bin.gz")),
  );
  return new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
}

const sourceWord = (x: number, y: number) =>
  3000 + Math.floor((x * x) / 2) + y * 100 + (x > 120 ? 20000 : 0);

function source() {
  const words = new Uint16Array(200 * 200);
  for (let i = 0; i < words.length; i++) {
    words[i] = sourceWord(i % 200, Math.floor(i / 200));
  }
  return { words, width: 200, height: 200 };
}

describe("heights from a source heightmap", () => {
  it("give the same slopes as the compiled map's", () => {
    const built = compiledHeightGrid(source(), 129, 129, false);
    const smf = { words: compiledWords(), width: 129, height: 129 };
    expect(built.words).toEqual(smf.words);
    expect(slopeMap(heightsOf(built, 0, 400))).toEqual(
      slopeMap(heightsOf(smf, 0, 400)),
    );
  });

  it("keep the image's own words with clamping off", () => {
    const image = source();
    expect(compiledHeightGrid(image, 200, 200, true).words).toBe(image.words);
  });

  // Rust answers the same for this grid, in `tile_ground/tests.rs`.
  it("are resized to the nearest sample before, and then stretched", () => {
    const words = Uint16Array.of(1000, 1500, 2000, 4000, 4500, 5000);
    const small = { words, width: 3, height: 2 };
    expect([...compiledHeightGrid(small, 5, 3, true).words]).toEqual([
      1000, 1000, 1500, 1500, 2000, 1000, 1000, 1500, 1500, 2000, 4000, 4000,
      4500, 4500, 5000,
    ]);
    expect([...compiledHeightGrid(small, 5, 3, false).words]).toEqual([
      0, 0, 8191, 8191, 16383, 0, 0, 8191, 8191, 16383, 49151, 49151, 57343,
      57343, 65535,
    ]);
  });

  it("are all zero for a flat image with clamping on", () => {
    const flat = { words: new Uint16Array(9).fill(500), width: 3, height: 3 };
    expect([...compiledHeightGrid(flat, 3, 3, false).words]).toEqual(
      new Array(9).fill(0),
    );
  });
});

/** A 16 by 16 square map, so 8 by 8 cells, with each corner column's word. */
function columns(word: (x: number) => number) {
  const words = new Uint16Array(17 * 17);
  for (let i = 0; i < words.length; i++) words[i] = word(i % 17);
  return heightsOf({ words, width: 17, height: 17 }, 0, 65536);
}

const pixel = (p: TerrainPicture, x: number, z: number) => {
  const o = ((p.height - 1 - z) * p.width + x) * 4;
  return [...p.rgba.slice(o, o + 4)];
};

const tank: MoveClassSpec = {
  name: "TANK",
  kind: "tank",
  footprint: 2,
  maxSlope: 18,
  depth: 1e6,
};
/** A kbot with a limit no cliff here is over. */
const climber: MoveClassSpec = {
  ...tank,
  name: "KBOT",
  kind: "kbot",
  maxSlope: 60,
};

describe("the layers' cell colours", () => {
  // A step of 20 elmos between the corners at x = 6 and 7, so a slope of 68
  // degrees in cell 3 alone.
  const cliff = columns((x) => (x > 6 ? 120 : 100));

  it("leave a flat field clear", () => {
    const flat = columns(() => 100);
    for (const p of [paintSlope(flat), paintPassable(flat, tank)]) {
      expect(p.width).toBe(8);
      expect(p.rgba.filter((_, i) => i % 4 === 3).every((a) => a === 0)).toBe(
        true,
      );
    }
  });

  it("shade a cliff by its angle", () => {
    const p = paintSlope(cliff);
    expect(pixel(p, 3, 0)[3]).toBeGreaterThan(0);
    expect(pixel(p, 0, 0)[3]).toBe(0);
  });

  it("tint a cliff for tanks and leave it clear for a steeper climber", () => {
    const forTank = paintPassable(cliff, tank);
    expect(pixel(forTank, 3, 0)).toEqual([...BLOCKED_RGB, 160]);
    expect(pixel(paintPassable(cliff, climber), 3, 0)[3]).toBe(0);
  });

  it("tint the ground cut off from the largest area a second colour", () => {
    // West of the cliff is three cells across, east of it four.
    const p = paintPassable(cliff, tank);
    expect(pixel(p, 0, 0)).toEqual([...CUT_OFF_RGB, 160]);
    expect(pixel(p, 7, 0)[3]).toBe(0);
  });

  it("lay the south row first", () => {
    const words = new Uint16Array(17 * 17);
    // A cliff across the map's north edge only.
    words.fill(1000, 0, 17);
    const p = paintSlope(heightsOf({ words, width: 17, height: 17 }, 0, 65536));
    expect(p.rgba[(7 * 8 + 0) * 4 + 3]).toBeGreaterThan(0);
    expect(p.rgba[3]).toBe(0);
  });
});
