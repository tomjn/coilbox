import { describe, expect, it } from "vitest";
import { engineSkyColourAt, skyCover } from "./engineSky";
import {
  generateSkyPanorama,
  panoramaDirection,
  panoramaPixel,
  type Rgb,
  skyInputs,
  type Vec3,
} from "./skyPanorama";

const W = 64;
const H = 32;
const of255 = (c: Rgb): Rgb => [c[0] / 255, c[1] / 255, c[2] / 255];
/** A map with no clouds, whose sun has the colour of its sky. */
const plain = (sky: Rgb, fog: Rgb) => ({
  skyColor: of255(sky),
  fogColor: of255(fog),
  skySunColor: [0, 0, 0] as Rgb,
  cloudDensity: 0,
  sunDir: [0, -1, 0] as Vec3,
});

describe("the engine's own sky", () => {
  it.each<[string, Rgb]>([
    ["dark", [41, 33, 26]],
    ["medium", [100, 120, 140]],
    ["light", [200, 210, 220]],
  ])("is the %s colour that the author chose", (_, colour) => {
    const px = generateSkyPanorama(
      plain(colour, colour),
      W,
      H,
      engineSkyColourAt,
    );
    // Straight up, and at the horizon.
    for (const row of [0, H / 2]) {
      const at = row * W * 4;
      expect([...px.slice(at, at + 3)]).toEqual(colour);
    }
  });

  it("is half the fog straight up, and all fog just below the horizon", () => {
    const sky = skyInputs(plain([200, 100, 0], [0, 100, 200]));
    const at = (y: number) =>
      engineSkyColourAt([Math.sqrt(1 - y * y), y, 0], sky).map((c) =>
        Math.round(c * 255),
      );
    expect(at(1)).toEqual([100, 100, 100]);
    expect(at(-0.2)).toEqual([0, 100, 200]);
    // 0.5 - (1 - smoothstep(-0.5, 0.3, 0)), worked out by hand.
    expect(skyCover(0)).toBeCloseTo(0.1836, 4);
  });

  it("is lightest where the sun is", () => {
    const app = {
      ...plain([20, 20, 20], [20, 20, 20]),
      skySunColor: [1, 1, 1] as Rgb,
      sunDir: [1, 1, 0] as Vec3,
    };
    const px = generateSkyPanorama(app, W, H, engineSkyColourAt);
    let best = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] > px[best]) best = i;
    const place = [(best / 4) % W, Math.floor(best / 4 / W)] as const;
    const [x, y] = panoramaDirection(...place, W, H);
    expect(x * Math.SQRT1_2 + y * Math.SQRT1_2).toBeGreaterThan(0.95);
  });

  it("has clouds above the horizon only", () => {
    const app = plain([40, 80, 160], [160, 180, 200]);
    const clear = generateSkyPanorama(app, W, H, engineSkyColourAt);
    const cloudy = generateSkyPanorama(
      { ...app, cloudDensity: 0.5 },
      W,
      H,
      engineSkyColourAt,
    );
    const horizon = Math.ceil(panoramaPixel([1, 0, 0], W, H)[1]) * W * 4;
    expect(cloudy.slice(0, horizon)).not.toEqual(clear.slice(0, horizon));
    expect(cloudy.slice(horizon)).toEqual(clear.slice(horizon));
  });
});
