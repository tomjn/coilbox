import { describe, expect, it } from "vitest";
import { fadeEdges, fadeShare } from "./patchArt";

/** The alpha of each pixel of a solid picture once its edges are faded. */
function alphas(
  [columns, rows]: [number, number],
  patch: { sizeX: number; sizeZ: number; blend: number },
): number[][] {
  const pixels = new Uint8ClampedArray(columns * rows * 4).fill(255);
  fadeEdges(pixels, columns, patch);
  return Array.from({ length: rows }, (_, y) =>
    Array.from(
      { length: columns },
      (_, x) => pixels[(y * columns + x) * 4 + 3],
    ),
  );
}

describe("the fade at the edges of a patch", () => {
  // `a_patch_fades_into_the_ground_over_its_blend_width` in `patch_ground` has the same.
  it("goes from nothing at the edge to all of it at the blend width", () => {
    expect(fadeShare(0, 32)).toBe(0);
    expect(fadeShare(16, 32)).toBe(0.5);
    expect(fadeShare(32, 32)).toBe(1);
    expect(fadeShare(500, 32)).toBe(1);
    expect(fadeShare(0, 0)).toBe(1);
  });

  it("is of the nearest edge, whatever the size of the picture", () => {
    // Each pixel is 10 elmos wide and 5 high.
    const seen = alphas([10, 8], { sizeX: 100, sizeZ: 40, blend: 10 });
    const half = Math.round(255 * 0.5);
    expect(seen[4]).toEqual([half, ...Array(8).fill(255), half]);
    expect(seen[0][5]).toBe(Math.round(255 * fadeShare(2.5, 10)));
    expect(seen[1][5]).toBe(Math.round(255 * fadeShare(7.5, 10)));
    expect(seen[1][0]).toBe(half);
  });

  it("stops at the middle of the shorter side", () => {
    const wide = alphas([4, 4], { sizeX: 40, sizeZ: 40, blend: 900 });
    expect(wide).toEqual(alphas([4, 4], { sizeX: 40, sizeZ: 40, blend: 20 }));
  });

  it("is not there for a width of 0", () => {
    const hard = alphas([3, 3], { sizeX: 30, sizeZ: 30, blend: 0 });
    expect(hard.flat().every((alpha) => alpha === 255)).toBe(true);
  });
});
