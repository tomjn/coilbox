import { describe, expect, it } from "vitest";
import { gameSkyColourAt, skyShare } from "./gameSky";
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
/** A map with no clouds and its sun out of sight. */
const plain = (sky: Rgb, fog: Rgb) => ({
  skyColor: of255(sky),
  fogColor: of255(fog),
  skySunColor: [0, 0, 0] as Rgb,
  cloudDensity: 0,
  sunDir: [0, -1, 0] as Vec3,
});

describe("the sky of a map with no sky picture", () => {
  it.each<[string, Rgb]>([
    ["dark", [41, 33, 26]],
    ["medium", [100, 120, 140]],
    ["light", [200, 210, 220]],
  ])("is the %s colour that the author chose", (_, colour) => {
    const app = plain(colour, colour);
    const px = generateSkyPanorama(app, W, H, gameSkyColourAt);
    // Straight up, and at the horizon.
    for (const row of [0, H / 2]) {
      const at = row * W * 4;
      expect([...px.slice(at, at + 3)]).toEqual(colour);
    }
  });

  it("is half fog overhead, mostly fog at the horizon and all fog under it", () => {
    const sky = skyInputs(plain([200, 100, 0], [0, 100, 200]));
    const at = (y: number) =>
      gameSkyColourAt([Math.sqrt(1 - y * y), y, 0], sky).map((c) =>
        Math.round(c * 255),
      );
    expect(at(1)).toEqual([100, 100, 100]);
    expect(at(-0.2)).toEqual([0, 100, 200]);
    expect(skyShare(0)).toBeCloseTo(0.18);
    // It never gets less on the way up.
    const up = [0, 0.05, 0.1, 0.2, 0.3, 0.5, 1].map(skyShare);
    expect(up).toEqual([...up].sort((a, b) => a - b));
  });

  it("is lightest where the sun is", () => {
    const app = {
      ...plain([20, 20, 20], [20, 20, 20]),
      skySunColor: [1, 1, 1] as Rgb,
      sunDir: [1, 1, 0] as Vec3,
    };
    const px = generateSkyPanorama(app, W, H, gameSkyColourAt);
    let best = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] > px[best]) best = i;
    const place = [(best / 4) % W, Math.floor(best / 4 / W)] as const;
    const [x, y] = panoramaDirection(...place, W, H);
    expect(x * Math.SQRT1_2 + y * Math.SQRT1_2).toBeGreaterThan(0.95);
  });
});

describe("its clouds", () => {
  const white: Rgb = [255, 255, 255];
  const black: Rgb = [0, 0, 0];
  /** The mean over the compass at a height, of 0 to 1, with the fog taken out. */
  const mean = (height: number, sky: Rgb, cloud: Rgb, density: number) => {
    const inputs = skyInputs({
      ...plain(sky, black),
      cloudColor: of255(cloud),
      cloudDensity: density,
    });
    const across = Math.sqrt(1 - height * height);
    const turns = Array.from({ length: 720 }, (_, i) => (i * Math.PI) / 360);
    const sum = turns.reduce((total, turn) => {
      const dir: Vec3 = [
        across * Math.cos(turn),
        height,
        across * Math.sin(turn),
      ];
      return total + gameSkyColourAt(dir, inputs)[0];
    }, 0);
    return sum / turns.length / skyShare(height);
  };
  /** How much of a white sky black clouds hide. */
  const hidden = (height: number, density: number) =>
    1 - mean(height, white, black, density);

  it("hide more of the sky the higher Cloud density is", () => {
    expect(hidden(0.6, 0)).toBeCloseTo(0);
    expect(hidden(0.6, 0.2)).toBeLessThan(0.15);
    expect(hidden(0.6, 0.5)).toBeGreaterThan(0.3);
    expect(hidden(0.6, 0.5)).toBeLessThan(0.55);
    expect(hidden(0.6, 1)).toBeGreaterThan(0.7);
  });

  it("thin out towards the horizon, with none under it", () => {
    expect(hidden(0.05, 1)).toBeLessThan(0.12);
    expect(hidden(0.35, 1)).toBeGreaterThan(0.45);
    const at = (cloudDensity: number) =>
      generateSkyPanorama(
        { ...plain([40, 80, 160], [160, 180, 200]), cloudDensity },
        W,
        H,
        gameSkyColourAt,
      );
    const horizon = Math.ceil(panoramaPixel([1, 0, 0], W, H)[1]) * W * 4;
    expect(at(1).slice(horizon)).toEqual(at(0).slice(horizon));
  });

  it("have Cloud colour, brighter where they are thick", () => {
    const grey: Rgb = [60, 60, 60];
    const shade = (density: number) =>
      mean(0.6, black, grey, density) / hidden(0.6, density) / (60 / 255);
    expect(shade(0.5)).toBeGreaterThan(1);
    expect(shade(0.5)).toBeLessThan(1.7);
    expect(shade(1)).toBeGreaterThan(shade(0.5));
    const sky = skyInputs({
      ...plain(black, black),
      cloudColor: [0.4, 0.2, 0],
      cloudDensity: 1,
    });
    const [r, g, b] = gameSkyColourAt([0, 1, 0], sky);
    expect(r / g).toBeCloseTo(2);
    expect(b).toBe(0);
  });
});
