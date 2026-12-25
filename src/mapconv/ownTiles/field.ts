/**
 * Noise fields for one tile of coilbox's own set, and the pull that takes a field to a line
 * shared by every tile with the same side (issue #6450).
 *
 * The same piece has to give the same bytes on every computer, so nothing in this
 * folder uses more than add, subtract, multiply, divide and `Math.sqrt`, as in
 * `conquest/terrainGen.ts`.
 */

import { fractalNoise } from "../../conquest/noise";
import { hashString, mulberry32, type Rng } from "../../conquest/rng";

/** The length of a standard side, in elmos. */
export const SIDE = 512;
export type Field = Float32Array;
export type SideKind = "level" | "slope" | "cliff" | "shore" | "bed" | "river";
/** A side is a profile, or the same one read from its other end. */
export interface Side {
  kind: SideKind;
  flip?: boolean;
}
/** North, south, west and east. North and south are read from the west, the others from
 *  the north. */
export type Sides = readonly [Side, Side, Side, Side];

export const rngOf = (name: string): Rng => mulberry32(hashString(name));
export const smooth = (t: number) =>
  t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
export const clamp = (v: number, low: number, high: number) =>
  v < low ? low : Math.min(v, high);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Noise with a mean of 0 and a spread of about 1, whose shapes are `cell` elmos wide. */
export function unit(
  x: number,
  z: number,
  cell: number,
  seed: number,
  octaves: number,
) {
  return (
    (fractalNoise(x / cell + 311, z / cell + 97, seed, octaves) - 0.5) *
    (octaves > 1 ? 7 : 5)
  );
}

/** Mean over a square 2r+1 wide, twice. Past the grid its nearest value counts. */
function blurred(field: ArrayLike<number>, n: number, r: number): Float64Array {
  let from = Float64Array.from(field);
  for (let pass = 0; pass < 2; pass++)
    for (const [step, row] of [
      [1, n],
      [n, 1],
    ]) {
      const to = new Float64Array(n * n);
      for (let k = 0; k < n; k++) {
        const at = (m: number) => from[k * row + clamp(m, 0, n - 1) * step];
        let sum = 0;
        for (let q = -r; q <= r; q++) sum += at(q);
        for (let m = 0; m < n; m++) {
          to[k * row + m * step] = sum / (2 * r + 1);
          sum += at(m + r + 1) - at(m - r);
        }
      }
      from = to;
    }
  return from;
}
export const blur = (field: Field, n: number, r: number): Field =>
  Float32Array.from(blurred(field, n, r));

/** Noise with nothing in it wider than about 130 elmos, so no part of a tile is darker
 *  than another. */
function flatNoise(n: number, cell: number, seed: number, octaves: number) {
  const step = 4;
  const pad = 160;
  const w = (n + 2 * pad) / step + 1;
  const grid = new Float64Array(w * w);
  for (let j = 0; j < w; j++)
    for (let i = 0; i < w; i++)
      grid[j * w + i] = unit(
        i * step - pad,
        j * step - pad,
        cell,
        seed,
        octaves,
      );
  const wide = blurred(grid, w, 11);
  for (let i = 0; i < grid.length; i++) grid[i] -= wide[i];
  return (x: number, z: number) => {
    const u = (x + pad) / step;
    const v = (z + pad) / step;
    const i = Math.min(w - 2, Math.floor(u));
    const j = Math.min(w - 2, Math.floor(v));
    const k = j * w + i;
    return mix(
      mix(grid[k], grid[k + 1], u - i),
      mix(grid[k + w], grid[k + w + 1], u - i),
      v - j,
    );
  };
}

/**
 * The line of a field that every tile with this kind of side ends on. It is 0 at its
 * ends, so it meets any other at a corner. A side that is the same from both ends has a
 * line that is too. Level ground repeats after 256, so that a tile half as long fits.
 */
function sharedLine(
  set: string,
  name: string,
  kind: SideKind,
  cell: number,
  octaves: number,
  along: number,
) {
  const seed = hashString(`${set}/${name}/${kind}`);
  const long = kind === "level" ? SIDE / 2 : SIDE;
  const s = along % long;
  const ends = Math.min(1, Math.min(s, long - s) / Math.min(40, cell));
  const at = (p: number) => unit(p, 7, cell, seed, octaves);
  return kind === "level" || kind === "bed" || kind === "river"
    ? 0.42 * ends * (at(s) + at(long - s))
    : ends * at(s);
}

export interface FieldOptions {
  flat?: boolean;
  /** How far in from a side the shared line is felt. */
  reach?: number;
}

export function makeField(
  set: string,
  tile: string,
  name: string,
  n: number,
  sides: Sides,
  cell: number,
  octaves: number,
  options: FieldOptions = {},
): Field {
  const seed = hashString(`${set}/${tile}/${name}`);
  const at = options.flat
    ? flatNoise(n, cell, seed, octaves)
    : (x: number, z: number) => unit(x, z, cell, seed, octaves);
  const reach = options.reach ?? clamp(cell * 1.5, 26, 96);
  const own = [
    (s: number) => at(s, 0),
    (s: number) => at(s, n),
    (s: number) => at(0, s),
    (s: number) => at(n, s),
  ];
  const [north, south, west, east] = sides.map((side, k) =>
    Float32Array.from({ length: n }, (_, i) => {
      const s = i + 0.5;
      return (
        sharedLine(set, name, side.kind, cell, octaves, side.flip ? n - s : s) -
        own[k](s)
      );
    }),
  );
  const [nw, ne, sw, se] = [-at(0, 0), -at(n, 0), -at(0, n), -at(n, n)];
  const near = Float32Array.from(
    { length: n },
    (_, i) => 1 - smooth((i + 0.5) / reach),
  );
  const out = new Float32Array(n * n);
  for (let z = 0; z < n; z++)
    for (let x = 0; x < n; x++) {
      const a = near[z];
      const b = near[n - 1 - z];
      const l = near[x];
      const r = near[n - 1 - x];
      out[z * n + x] =
        at(x + 0.5, z + 0.5) +
        a * north[x] +
        b * south[x] +
        l * west[z] +
        r * east[z] -
        a * (l * nw + r * ne) -
        b * (l * sw + r * se);
    }
  return out;
}
