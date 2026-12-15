/**
 * A metal map as the picture the 3D view lays on the ground.
 *
 * The colours are the 2D metal overlay's, the one drawn over a map's minimap on
 * its page in the Library (`metalmap_png` in
 * `crates/coilbox-unitsync-worker/src/metalmap.rs`): one green, with the amount
 * as opacity and a floor under it so even a faint spot reads. Both views then
 * show the same map the same way. The overlay is painted in Rust and arrives as
 * a PNG, so these two numbers are repeated here and not shared.
 *
 * Pure bytes in, bytes out, so it is tested without a WebGL context.
 */

import type { MetalGrid } from "./metalSpots";

/** The overlay's fixed fill. */
export const METAL_RGB = [40, 255, 90] as const;

/** The lowest opacity of a cell with any metal, of 255. */
export const METAL_ALPHA_FLOOR = 140;

/**
 * The grid as RGBA bytes, one pixel a cell, with straight alpha and the south
 * row first, which is the order a three.js data texture wants (see
 * `heatmapLayer.ts`). A cell without metal is clear and keeps the fill colour,
 * so a texture filter blending it with a neighbour does not darken the edge.
 */
export function paintMetalGrid(grid: MetalGrid): Uint8ClampedArray {
  const { bytes, width, height } = grid;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const target = height - 1 - row;
    for (let col = 0; col < width; col++) {
      const amount = bytes[row * width + col];
      const o = (target * width + col) * 4;
      out[o] = METAL_RGB[0];
      out[o + 1] = METAL_RGB[1];
      out[o + 2] = METAL_RGB[2];
      out[o + 3] = amount === 0 ? 0 : Math.max(amount, METAL_ALPHA_FLOOR);
    }
  }
  return out;
}
