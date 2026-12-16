import { describe, expect, it } from "vitest";
import { GEO_VENT } from "./featureEdits";
import type { ScatterSettings } from "./scatter";
import {
  DEFAULT_CHANNELS,
  hasLowAlpha,
  type ImagePlanes,
  type ImageScatter,
  imageGridSize,
  scatterFromImage,
} from "./scatterImage";

const WORLD = 1024;

const settings: ScatterSettings = {
  types: [],
  radius: 256,
  spacing: 64,
  maxSlope: null,
  keepDry: false,
  metalDistance: 0,
  startDistance: 0,
};

/** An image of one size, each channel filled with one value. */
function image(
  size: number,
  { red = 0, green = 0, blue = 0, alpha = 255 } = {},
): ImagePlanes {
  const plane = (value: number) => new Uint8Array(size * size).fill(value);
  return {
    width: size,
    height: size,
    red: plane(red),
    green: plane(green),
    blue: plane(blue),
    alpha: plane(alpha),
  };
}

const scatter = (change: Partial<ImageScatter> = {}) =>
  scatterFromImage({
    image: image(16, { red: 255 }),
    channels: {
      ...DEFAULT_CHANNELS,
      red: { types: ["mushroom"], chance: 100 },
    },
    vents: false,
    settings,
    ground: { heights: null, metal: [], starts: [] },
    worldWidth: WORLD,
    worldHeight: WORLD,
    seed: 1,
    ...change,
  });

describe("scatterFromImage", () => {
  it("places one feature for each pixel of a red image at 100 percent", () => {
    const placed = scatter();
    expect(placed).toHaveLength(256);
    expect(placed[0]).toMatchObject({ name: "mushroom", x: 32, z: 32 });
    expect(placed[255]).toMatchObject({ x: 992, z: 992 });
    expect(new Set(placed.map((f) => `${f.x} ${f.z}`)).size).toBe(256);
  });

  it("places nothing from a black image", () => {
    expect(scatter({ image: image(16) })).toEqual([]);
  });

  it("places about a quarter from a half strength channel at 50 percent", () => {
    const half = scatter({
      image: image(64, { red: 128 }),
      channels: {
        ...DEFAULT_CHANNELS,
        red: { types: ["mushroom"], chance: 50 },
      },
    });
    // 4096 pixels at 128 / 255 / 2 come to 1028 on average. This is what seed 1
    // gives.
    expect(half).toHaveLength(1013);
  });

  it("takes each channel's own types, and both at one pixel", () => {
    const placed = scatter({
      image: image(4, { red: 255, blue: 255 }),
      channels: {
        red: { types: ["mushroom"], chance: 100 },
        green: { types: ["fern"], chance: 100 },
        blue: { types: ["pine", "oak"], chance: 100 },
      },
    });
    expect(placed).toHaveLength(32);
    expect(new Set(placed.map((f) => f.name))).toEqual(
      new Set(["mushroom", "pine", "oak"]),
    );
  });

  it("gives the same features for the same seed", () => {
    expect(scatter({ seed: 7 })).toEqual(scatter({ seed: 7 }));
    expect(scatter({ seed: 7 })).not.toEqual(scatter({ seed: 8 }));
  });

  it("keeps off metal as the brush does", () => {
    const placed = scatter({
      settings: { ...settings, metalDistance: 100 },
      ground: { heights: null, metal: [{ x: 32, z: 32 }], starts: [] },
    });
    // The pixel on the spot and the next one along and down are within 100.
    expect(placed).toHaveLength(256 - 4);
  });

  it("places one vent at the centre of each group of low alpha pixels", () => {
    const planes = image(8);
    // A 2 by 2 block in the north west, and two pixels touching at a corner.
    for (const [col, row] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [5, 5],
      [6, 6],
    ]) {
      planes.alpha[row * 8 + col] = 0;
    }
    expect(hasLowAlpha(planes)).toBe(true);
    expect(scatter({ image: planes, vents: true })).toEqual([
      { name: GEO_VENT, x: 128, z: 128, rot: 0 },
      { name: GEO_VENT, x: 768, z: 768, rot: 0 },
    ]);
    expect(scatter({ image: planes, vents: false })).toEqual([]);
  });
});

describe("imageGridSize", () => {
  it("keeps a small image's size and shrinks a large one to 8 elmo pixels", () => {
    expect(imageGridSize({ width: 16, height: 4 }, WORLD, WORLD)).toEqual({
      width: 16,
      height: 4,
    });
    expect(imageGridSize({ width: 4096, height: 4096 }, WORLD, 2048)).toEqual({
      width: 128,
      height: 256,
    });
  });
});
