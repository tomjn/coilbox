/**
 * A new map's two pictures, from the Conquest land generator (#6102). The
 * generator makes a square, so a map that is not square takes the middle strip.
 * No DOM, so it runs in a worker and in vitest.
 */
import type { PlanetId } from "../conquest/planets";
import {
  type GeneratedTerrain,
  generateTerrain,
  type LandLayout,
} from "../conquest/terrainGen";

export interface LandChoices {
  seed: number;
  planet: PlanetId;
  shape: LandLayout;
}

export interface LandScale {
  /** Sides in map size units, which set the shape of the strip taken. */
  width: number;
  height: number;
  /** Elmos above the shoreline. */
  highest: number;
  /** Elmos below the shoreline, as a number above 0. */
  deepest: number;
}

export interface LandRequest {
  choices: LandChoices;
  scale: LandScale;
  /** Samples across and down the heightmap. */
  columns: number;
  rows: number;
}

export interface BuiltLand {
  /** 16-bit heights, row by row from the top left: 0 is `-deepest` and 65535 is
   * `highest`. */
  heights: Uint16Array;
  /** The whole square picture, RGBA. The strip is taken when it is scaled. */
  picture: Uint8ClampedArray;
  /** Pixels along each side of `picture`. */
  side: number;
}

/** Heightmap samples for one side of a map `units` long: one per 8 elmos. */
export const mapSamples = (units: number) => units * 64 + 1;

/** Where the middle strip sits in the square, as shares of its side. */
export function middleStrip(width: number, height: number) {
  const longer = Math.max(width, height);
  const w = width / longer;
  const h = height / longer;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Catmull-Rom between `b` and `c`, which keeps a straight slope straight. */
function cubic(a: number, b: number, c: number, d: number, t: number) {
  return (
    b +
    0.5 *
      t *
      (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  );
}

/**
 * The generator's ground scaled to `columns` by `rows` 16-bit samples, from the
 * unrounded `relief` so no steps show. The generator's shoreline is height 0,
 * the highest sample is `highest` and the lowest sea bed is `-deepest`.
 */
export function scaleHeights(
  terrain: Pick<GeneratedTerrain, "width" | "land" | "relief" | "seaDepth">,
  scale: LandScale,
  columns: number,
  rows: number,
): Uint16Array {
  const { land, relief, seaDepth } = terrain;
  const n = terrain.width;
  let top = 0;
  let bottom = 0;
  for (let i = 0; i < n * n; i++) {
    if (land[i]) top = Math.max(top, relief[i]);
    else bottom = Math.max(bottom, seaDepth[i]);
  }
  // Both sides in elmos before blending, so the two meet at 0.
  const source = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) {
    if (land[i]) source[i] = top ? (relief[i] / top) * scale.highest : 0;
    else source[i] = bottom ? (-seaDepth[i] / bottom) * scale.deepest : 0;
  }
  const strip = middleStrip(scale.width, scale.height);
  const clamp = (v: number) => (v < 0 ? 0 : v > n - 1 ? n - 1 : v);
  const out = new Float64Array(columns * rows);
  let high = 0;
  let low = 0;
  const row = [0, 0, 0, 0];
  for (let j = 0; j < rows; j++) {
    const v = (strip.y + (j / (rows - 1)) * strip.h) * (n - 1);
    const y = Math.floor(v);
    for (let i = 0; i < columns; i++) {
      const u = (strip.x + (i / (columns - 1)) * strip.w) * (n - 1);
      const x = Math.floor(u);
      const fx = u - x;
      for (let k = 0; k < 4; k++) {
        const at = clamp(y + k - 1) * n;
        row[k] = cubic(
          source[at + clamp(x - 1)],
          source[at + clamp(x)],
          source[at + clamp(x + 1)],
          source[at + clamp(x + 2)],
          fx,
        );
      }
      const h = cubic(row[0], row[1], row[2], row[3], v - y);
      out[j * columns + i] = h;
      if (h > high) high = h;
      if (h < low) low = h;
    }
  }
  // The strip and the curve can fall short of or past the ends asked for.
  const up = high ? scale.highest / high : 0;
  const down = low ? scale.deepest / -low : 0;
  const range = scale.highest + scale.deepest;
  const words = new Uint16Array(out.length);
  for (let i = 0; i < out.length; i++) {
    const h = out[i] * (out[i] > 0 ? up : down);
    words[i] = Math.round(((h + scale.deepest) / range) * 65535);
  }
  return words;
}

let last: { key: string; terrain: GeneratedTerrain } | undefined;

/** Generate and scale. The last land is kept, so a new height does not
 * generate it again. */
export function buildLand(request: LandRequest): BuiltLand {
  const { choices, scale, columns, rows } = request;
  const key = `${choices.seed}|${choices.planet}|${choices.shape}`;
  if (last?.key !== key) {
    last = { key, terrain: generateTerrain(choices) };
  }
  const { terrain } = last;
  return {
    heights: scaleHeights(terrain, scale, columns, rows),
    picture: terrain.image.slice(),
    side: terrain.width,
  };
}
