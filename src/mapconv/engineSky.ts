/**
 * The sky the engine draws for a map with no sky picture, as `ModernSkyFS.glsl` makes it and
 * `ModernSky.cpp` puts it on the screen (issue #7585). It is not the sky that Write sky makes,
 * which is `skyColourAt` in `skyPanorama.ts`.
 */

import type { Rgb, SkyInputs, Vec3 } from "./skyPanorama";

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** How much of the sky the engine lays over the colour of the fog, at this height of a
 *  direction. It is half straight up, and none a little below the horizon. */
export const skyCover = (y: number): number =>
  clamp(0.5 - smoothstep(-0.8, 0, y) * (1 - smoothstep(-0.5, 0.3, y)));

/**
 * The colour in one world direction, 0 to 1 per channel, on the values the screen shows. The
 * clouds drift in a game, and here they are where they start. `planeColor` is left out,
 * because the view draws the sea past the map's edge over it.
 */
export function engineSkyColourAt(dir: Vec3, sky: SkyInputs): Rgb {
  const [x, y, z] = dir;
  const [sx, sy, sz] = sky.sunDir;
  const out: Rgb = [...sky.skyColor];
  const lay = (colour: Rgb, by: number, cover: number) => {
    for (let i = 0; i < 3; i++) out[i] = mix(out[i], colour[i] * by, cover);
  };
  lay(sky.sunColor, 1.3, Math.max(0, x * sx + y * sy + z * sz) ** 64);

  if (y > 0 && sky.cloudDensity > 0) {
    const night = (1 - Math.exp(sy)) * 0.2;
    const light = mix(1, night, 0.5 - sy * 0.2);
    const cirrus = 1 - sky.cloudDensity * 0.9;
    const high = smoothstep(cirrus, 1, fbm((x / y) * 2, 2, (z / y) * 2)) * 0.3;
    lay(sky.cloudColor, light * 4, high * y);
    const cumulus = 1 - sky.cloudDensity * 1.8;
    const up = smoothstep(-0.5, 1.5, y);
    for (const near of [0.7, 0.71]) {
      const noise = fbm((near * x) / up, near * up, (near * z) / up);
      const low = smoothstep(cumulus, 1, noise);
      lay(sky.cloudColor, light * low * 5, low * y);
    }
  }

  const cover = skyCover(y);
  for (let i = 0; i < 3; i++)
    out[i] = mix(sky.fogColor[i], clamp(out[i]), cover);
  return out;
}

const fract = (x: number) => x - Math.floor(x);

/** `Value3D`, by Brian Sharpe. */
function noise(x: number, y: number, z: number): number {
  const wrap = (v: number) => v - Math.floor(v / 69) * 69;
  const next = (v: number) => (v <= 67.5 ? v + 1 : 0);
  const ease = (f: number) => f * f * f * (f * (f * 6 - 15) + 10);
  const [x0, y0, z0] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [ease(x - x0), ease(y - y0), ease(z - z0)];
  const [ix, iy, iz] = [wrap(x0), wrap(y0), wrap(z0)];
  const square = (n: number) => n * n;
  const [ax, bx] = [square(ix + 50), square(next(ix) + 50)];
  const [ay, by] = [square(iy + 161), square(next(iy) + 161)];
  const near = 1 / (635.298681 + iz * 48.500388);
  const far = 1 / (635.298681 + next(iz) * 48.500388);
  const at = (p: number) => mix(fract(p * near), fract(p * far), w);
  return mix(
    mix(at(ax * ay), at(bx * ay), u),
    mix(at(ax * by), at(bx * by), u),
    v,
  );
}

/** What each octave adds, and how much the place is stretched before the next. */
const OCTAVES = [
  [1 / 2, 1.1],
  [1 / 4, 1.2],
  [1 / 6, 1.3],
  [1 / 12, 1.4],
  [1 / 24, 1],
] as const;

function fbm(x: number, y: number, z: number): number {
  let sum = 0;
  let p: Vec3 = [x, y, z];
  for (const [part, by] of OCTAVES) {
    sum += noise(...p) * part;
    const [a, b, c] = p;
    p = [
      (-1.6 * b - 1.2 * c) * by,
      (1.6 * a + 0.72 * b - 0.96 * c) * by,
      (1.2 * a - 0.96 * b + 1.28 * c) * by,
    ];
  }
  return sum;
}
