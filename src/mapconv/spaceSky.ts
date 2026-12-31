/**
 * The starry sky of a map that hangs in space (issue #7506), as a flat 2:1 panorama that
 * `skyPanorama.ts` says how to read. Stars are placed by direction, so there are as many straight
 * below as at the horizon. A player looks down past a ship most of the time.
 */

import {
  jpegOf,
  panoramaDirection,
  panoramaPixel,
  type Rgb,
  type Vec3,
} from "./skyPanorama";

/** Its cube map gets faces as wide as this is high. At 1,024 the stars are soft blobs in a game. */
export const SPACE_WIDTH = 3072;
export const SPACE_HEIGHT = SPACE_WIDTH / 2;

/** The sky of every map, so that a view that is built again keeps its stars. */
export const SPACE_SEED = 5;

/** Three sizes of stars: how many there are on the whole sky, how wide the point is in rows of
 *  the picture, and how bright the dimmest and the brightest are. */
const SIZES = [
  { count: 9000, wide: 0.45, from: 0.2, to: 0.6 },
  { count: 1700, wide: 0.55, from: 0.6, to: 1.2 },
  { count: 190, wide: 0.8, from: 1.4, to: 2.4 },
];
const TINTS: readonly Rgb[] = [
  [1, 1, 1],
  [1, 0.85, 0.69],
  [0.69, 0.78, 1],
];

const BLACK: Rgb = [3, 3, 5];
/** The dust, at the two ends of its band. */
const WARM: Rgb = [42, 27, 15];
const COLD: Rgb = [14, 23, 44];
/** What the band of dust goes round, and where it is warm. */
const POLE: Vec3 = [0.48, 0.6, 0.64];
const WARM_SIDE: Vec3 = [0.8, -0.6, 0];
/** The dust is worked out on a picture of this many rows, which is smooth enough for it. */
const DUST_ROWS = 128;

/** Numbers from 0 to 1 that are the same for the same seed. */
function randomOf(seed: number) {
  let at = seed >>> 0;
  return () => {
    at = (at + 0x6d2b79f5) >>> 0;
    let word = Math.imul(at ^ (at >>> 15), at | 1);
    word ^= word + Math.imul(word ^ (word >>> 7), word | 61);
    return ((word ^ (word >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Star {
  towards: Vec3;
  wide: number;
  bright: number;
  tint: Rgb;
}

/** No star is nearer to another than this, in radians. Chance alone puts them in pairs, which
 *  look like one long star, and in rows. */
const GAP = 0.016;

/** The stars of a seed, with as many in any part of the sky as in another of its size. */
export function starsOf(seed: number): Star[] {
  const random = randomOf(seed);
  const near = new Map<string, Vec3[]>();
  const cellOf = (to: Vec3) => to.map((part) => Math.floor(part / GAP));
  const isFree = (to: Vec3) => {
    const [i, j, k] = cellOf(to);
    for (let n = 0; n < 27; n++) {
      const at = [
        i + (n % 3),
        j + (Math.floor(n / 3) % 3),
        k + Math.floor(n / 9),
      ];
      const others = near.get(at.map((part) => part - 1).join());
      if (others?.some((one) => distance(one, to) < GAP)) return false;
    }
    return true;
  };
  const place = (): Vec3 => {
    const y = 2 * random() - 1;
    const turn = 2 * Math.PI * random();
    const out = Math.sqrt(1 - y * y);
    return [out * Math.cos(turn), y, out * Math.sin(turn)];
  };
  return SIZES.flatMap(({ count, wide, from, to }) =>
    Array.from({ length: count }, (): Star => {
      let towards = place();
      while (!isFree(towards)) towards = place();
      const cell = cellOf(towards).join();
      near.set(cell, [...(near.get(cell) ?? []), towards]);
      const tint = random();
      return {
        ...{ towards, wide, bright: from + (to - from) * random() ** 2 },
        tint: TINTS[tint < 0.55 ? 0 : tint < 0.8 ? 1 : 2],
      };
    }),
  );
}

/** Smooth noise from 0 to 1 at a place in space. */
function noiseAt(seed: number, [x, y, z]: Vec3): number {
  const at = [x, y, z].map(Math.floor);
  const [u, v, w] = [x - at[0], y - at[1], z - at[2]].map(
    (part) => part * part * (3 - 2 * part),
  );
  const corner = (i: number, j: number, k: number) => {
    let word =
      Math.imul(at[0] + i, 374761393) ^ Math.imul(at[1] + j, 668265263);
    word ^= Math.imul(at[2] + k, 1440662683) ^ Math.imul(seed, 1274126177);
    word = Math.imul(word ^ (word >>> 13), 1274126177);
    return ((word ^ (word >>> 16)) >>> 0) / 4294967296;
  };
  const mix = (a: number, b: number, share: number) => a + (b - a) * share;
  const along = (j: number, k: number) =>
    mix(corner(0, j, k), corner(1, j, k), u);
  return mix(
    mix(along(0, 0), along(1, 0), v),
    mix(along(0, 1), along(1, 1), v),
    w,
  );
}

const distance = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** What the sky is behind the stars in one direction, up to 255. */
function dustAt(seed: number, to: Vec3): Rgb {
  let cloud = 0;
  for (const [scale, share] of [
    [1.7, 0.5],
    [3.6, 0.28],
    [7.3, 0.15],
    [15, 0.07],
  ])
    cloud +=
      share * noiseAt(seed, [to[0] * scale, to[1] * scale, to[2] * scale]);
  const band = Math.exp(-((dot(to, POLE) / 0.42) ** 2));
  const thick = Math.max(0, cloud * 1.9 - 0.55) * (0.22 + 0.78 * band);
  const warm = 0.5 + 0.5 * dot(to, WARM_SIDE);
  return [0, 1, 2].map(
    (n) => BLACK[n] + thick * (COLD[n] + (WARM[n] - COLD[n]) * warm),
  ) as Rgb;
}

/** RGBA bytes of the sky, top row first, as an image stores them. */
export function spaceSky(
  seed: number,
  width = SPACE_WIDTH,
  height = SPACE_HEIGHT,
): Uint8ClampedArray<ArrayBuffer> {
  const [across, down] = [2 * DUST_ROWS, DUST_ROWS];
  const dust = new Float32Array(across * down * 3);
  for (let n = 0; n < across * down; n++)
    dust.set(
      dustAt(
        seed,
        panoramaDirection(n % across, Math.floor(n / across), across, down),
      ),
      n * 3,
    );
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const random = randomOf(seed + 1);
  for (let row = 0; row < height; row++) {
    const y = Math.max(
      0,
      Math.min(down - 1, ((row + 0.5) / height) * down - 0.5),
    );
    const north = Math.floor(y);
    const south = Math.min(down - 1, north + 1);
    for (let column = 0; column < width; column++) {
      const x = ((column + 0.5) / width) * across - 0.5 + across;
      const [west, east] = [Math.floor(x) % across, Math.floor(x + 1) % across];
      const [u, v] = [x - Math.floor(x), y - north];
      // Less than one step of colour, so that no two steps meet in a line.
      const grain = random();
      for (let part = 0; part < 3; part++) {
        const at = (col: number, line: number) =>
          dust[(line * across + col) * 3 + part];
        const top = at(west, north) * (1 - u) + at(east, north) * u;
        const foot = at(west, south) * (1 - u) + at(east, south) * u;
        pixels[(row * width + column) * 4 + part] = Math.floor(
          top * (1 - v) + foot * v + grain,
        );
      }
    }
  }
  for (const star of starsOf(seed)) putStar(pixels, width, height, star);
  return pixels;
}

/** Adds a star, round on the sky and so wider in the picture the nearer it is to a pole. */
function putStar(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  { towards, wide, bright, tint }: Star,
) {
  const [column, line] = panoramaPixel(towards, width, height);
  const reach = Math.ceil(3 * wide);
  const [first, last] = [Math.floor(line) - reach, Math.floor(line) + reach];
  for (let row = Math.max(0, first); row <= Math.min(height - 1, last); row++) {
    const out = Math.sin(((row + 0.5) / height) * Math.PI);
    const span = Math.min(width / 2 - 1, Math.ceil(reach / out));
    for (let by = -span; by <= span; by++) {
      const col = Math.floor(column) + by;
      const to = panoramaDirection(col, row, width, height);
      // Short enough for a chord to be as long as the arc.
      const away = (distance(to, towards) * height) / Math.PI;
      const light = bright * 255 * Math.exp(-((away / wide) ** 2) / 2);
      if (light < 0.5) continue;
      const n = (row * width + ((col + width) % width)) * 4;
      for (let part = 0; part < 3; part++)
        pixels[n + part] += light * tint[part];
    }
  }
}

/** The sky as JPEG bytes, for `mcWriteSkybox` to make a cube map from. The best quality, because
 *  the dark dust gets patches of another colour with less. */
export const spaceJpeg = () =>
  jpegOf(spaceSky(SPACE_SEED), SPACE_WIDTH, SPACE_HEIGHT, 1);
