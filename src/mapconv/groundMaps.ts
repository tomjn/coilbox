/**
 * The pictures of the type map and the grass map that lie on the ground in the
 * 3D view (issue #6070). Both are painted straight alpha, one pixel a cell, the
 * south row first, as `HeatmapLayer.drawPixels` wants them.
 */

import type { MetalGrid } from "./metalSpots";

/** The side of one type map cell, in texture pixels. */
export const TYPE_CELL = 16;
/** The side of one grass map cell, in texture pixels. */
export const GRASS_CELL = 32;

type Rgb = readonly [number, number, number];

/** Well separated colours. A map with more types than this repeats them. */
export const TYPE_COLOURS: readonly Rgb[] = [
  [230, 25, 75],
  [60, 180, 75],
  [255, 225, 25],
  [0, 130, 200],
  [245, 130, 48],
  [145, 30, 180],
  [70, 240, 240],
  [240, 50, 230],
  [250, 190, 212],
  [0, 128, 128],
  [170, 110, 40],
  [128, 0, 0],
];

export const GRASS_RGB: Rgb = [40, 220, 60];

const TYPE_ALPHA = 150;
/** Faint enough to see the ground under it, and still visible at value 1. */
const GRASS_ALPHA_MIN = 110;
const GRASS_ALPHA_MAX = 210;

export interface TypeColour {
  type: number;
  rgb: Rgb;
}

/** Each type the grid holds, lowest first, with its colour. */
export function typeColours(grid: MetalGrid): TypeColour[] {
  const present = new Uint8Array(256);
  for (const value of grid.bytes) present[value] = 1;
  const out: TypeColour[] = [];
  for (let type = 0; type < 256; type++) {
    if (!present[type]) continue;
    out.push({ type, rgb: TYPE_COLOURS[out.length % TYPE_COLOURS.length] });
  }
  return out;
}

/** `colour` gives a cell's colour and alpha by its value. */
function paint(
  { bytes, width, height }: MetalGrid,
  colour: (value: number) => readonly number[] | undefined,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      const rgbaOfCell = colour(bytes[from + x]);
      if (rgbaOfCell) rgba.set(rgbaOfCell, (y * width + x) * 4);
    }
  }
  return rgba;
}

export function paintTypeMap(grid: MetalGrid): Uint8ClampedArray {
  const byType = new Map(
    typeColours(grid).map((c) => [c.type, [...c.rgb, TYPE_ALPHA]]),
  );
  return paint(grid, (value) => byType.get(value));
}

export function paintGrass(grid: MetalGrid): Uint8ClampedArray {
  const span = GRASS_ALPHA_MAX - GRASS_ALPHA_MIN;
  return paint(grid, (value) =>
    value > 0
      ? [...GRASS_RGB, GRASS_ALPHA_MIN + (span * value) / 255]
      : undefined,
  );
}
