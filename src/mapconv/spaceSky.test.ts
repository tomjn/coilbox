import { describe, expect, it } from "vitest";
import { panoramaPixel } from "./skyPanorama";
import { SPACE_SEED, spaceSky, starsOf } from "./spaceSky";

describe("the starry sky", () => {
  it("is the same for the same seed, and another for another", () => {
    const [a, b, c] = [1, 1, 2].map((seed) => spaceSky(seed, 256, 128));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it("has as many stars straight below as straight above and at the horizon", () => {
    const stars = starsOf(SPACE_SEED);
    // Bands of the same size on the sky.
    const count = (from: number, to: number) =>
      stars.filter(({ towards: [, y] }) => y >= from && y < to).length;
    const wanted = stars.length / 10;
    for (const from of [-1, -0.1, 0.8])
      expect(Math.abs(count(from, from + 0.2) - wanted)).toBeLessThan(
        // Four times what chance makes of it.
        4 * Math.sqrt(wanted),
      );
  });

  it("has no two stars that look like one", () => {
    const stars = starsOf(SPACE_SEED)
      .map(({ towards }) => towards)
      .toSorted((a, b) => a[1] - b[1]);
    let least = 1;
    for (let n = 0; n < stars.length; n++)
      for (let to = n + 1; to < stars.length; to++) {
        const [a, b] = [stars[n], stars[to]];
        if (b[1] - a[1] > least) break;
        least = Math.min(
          least,
          Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
        );
      }
    expect(least).toBeGreaterThan(0.015);
  });

  it("draws a star where its direction is, as a point also near the pole", () => {
    const [width, height] = [1024, 512];
    const sky = spaceSky(SPACE_SEED, width, height);
    const bright = starsOf(SPACE_SEED).filter((star) => star.bright > 1.4);
    for (const { towards } of bright) {
      const [column, row] = panoramaPixel(towards, width, height).map(
        Math.floor,
      );
      expect(sky[(row * width + column) * 4]).toBeGreaterThan(100);
    }
    // Most of the sky is dark.
    let dark = 0;
    for (let n = 0; n < sky.length; n += 4) if (sky[n] < 60) dark++;
    expect(dark / (width * height)).toBeGreaterThan(0.85);
  });
});
