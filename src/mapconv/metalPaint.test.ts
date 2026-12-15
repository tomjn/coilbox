import { describe, expect, it } from "vitest";
import { METAL_ALPHA_FLOOR, METAL_RGB, paintMetalGrid } from "./metalPaint";

const grid = (bytes: number[], width: number, height: number) => ({
  bytes: Uint8Array.from(bytes),
  width,
  height,
});

const pixel = (
  rgba: Uint8ClampedArray,
  width: number,
  col: number,
  row: number,
) =>
  Array.from(
    rgba.subarray((row * width + col) * 4, (row * width + col) * 4 + 4),
  );

describe("paintMetalGrid", () => {
  it("is the overlay's green, with no metal clear and the rest at least the floor", () => {
    const rgba = paintMetalGrid(grid([0, 1, 139, 255], 4, 1));
    const [r, g, b] = METAL_RGB;
    expect(pixel(rgba, 4, 0, 0)).toEqual([r, g, b, 0]);
    expect(pixel(rgba, 4, 1, 0)).toEqual([r, g, b, METAL_ALPHA_FLOOR]);
    expect(pixel(rgba, 4, 2, 0)).toEqual([r, g, b, METAL_ALPHA_FLOOR]);
    expect(pixel(rgba, 4, 3, 0)).toEqual([r, g, b, 255]);
  });

  it("keeps an amount above the floor as it is", () => {
    const rgba = paintMetalGrid(grid([200], 1, 1));
    expect(pixel(rgba, 1, 0, 0)[3]).toBe(200);
  });

  it("writes the south row first, which is the order a texture reads", () => {
    // North row 150, 160. South row 170, 180. Each is above the floor.
    const rgba = paintMetalGrid(grid([150, 160, 170, 180], 2, 2));
    expect(pixel(rgba, 2, 0, 0)[3]).toBe(170);
    expect(pixel(rgba, 2, 1, 0)[3]).toBe(180);
    expect(pixel(rgba, 2, 0, 1)[3]).toBe(150);
    expect(pixel(rgba, 2, 1, 1)[3]).toBe(160);
  });
});
