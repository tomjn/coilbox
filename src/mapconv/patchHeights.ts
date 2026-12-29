/**
 * The heights of a map with the patches that have a heightmap on it, what was sculpted, and
 * its ramps and paths, for the 3D view and for what measures the map before it is compiled (issue #6655). `Placed::raise` in
 * `patch_heights.rs` gives Compile the same words, and `shared/patch-heights.json` tests
 * both.
 */

import { layLandforms } from "./landforms";
import type { Landform, MapPatch } from "./mapDoc";
import { fadeShare } from "./patchArt";
import { halfBox } from "./patchEdits";
import { type Heights, heightsOf } from "./playability";
import { layChange, layChanges } from "./strokeHeights";
import { turnOf } from "./tileTurn";

/** The elmos between two height samples. */
const STEP = 8;

/** A heightmap, row by row from the north. Its first and last samples are on the edges of
 *  its patch. */
export interface PatchRelief {
  words: Uint16Array;
  columns: number;
  rows: number;
}

/** How solid a picture is, from 0 to 255, by its pixels from the north. */
export interface PatchAlpha {
  values: ArrayLike<number>;
  columns: number;
  rows: number;
}

/** A patch with its heightmap. */
export interface LaidPatch {
  patch: MapPatch;
  relief: PatchRelief;
  /** Null for a picture that is solid everywhere. */
  alpha: PatchAlpha | null;
}

/** A heightmap with no more samples than the map has under its patch, from 0 for its
 *  darkest to 1 for its brightest. */
interface Shares {
  values: Float64Array;
  columns: number;
  rows: number;
  /** Whether it is all of one height. */
  flat: boolean;
}

/** The samples that are put together for each of `count`, out of `from` along a side. */
function runs(from: number, count: number): [number, number][] {
  const all = Array.from({ length: count }, (_, n) => n);
  if (count < 2 || count === from) return all.map((n) => [n, n]);
  const last = from - 1;
  const step = last / (count - 1);
  return all.map((n) => {
    const middle = n * step;
    return [
      Math.max(0, Math.ceil(middle - step / 2)),
      Math.min(last, Math.floor(middle + step / 2)),
    ];
  });
}

const known = new WeakMap<PatchRelief, Map<string, Shares>>();

/** Kept, because a patch that is moved or turned has the same ones. */
function sharesOf(
  relief: PatchRelief,
  { sizeX, sizeZ }: Pick<MapPatch, "sizeX" | "sizeZ">,
): Shares {
  let sizes = known.get(relief);
  if (!sizes) {
    sizes = new Map();
    known.set(relief, sizes);
  }
  const along = (from: number, size: number) =>
    Math.min(from, Math.ceil(size / STEP) + 1);
  const columns = along(relief.columns, sizeX);
  const rows = along(relief.rows, sizeZ);
  const key = `${columns}x${rows}`;
  const found = sizes.get(key);
  if (found) return found;
  const { words } = relief;
  let low = 65535;
  let high = 0;
  for (const word of words) {
    if (word < low) low = word;
    if (word > high) high = word;
  }
  const values = new Float64Array(columns * rows);
  const across = runs(relief.columns, columns);
  let at = 0;
  for (const [north, south] of runs(relief.rows, rows))
    for (const [west, east] of across) {
      let sum = 0;
      for (let z = north; z <= south; z++)
        for (let x = west; x <= east; x++) sum += words[z * relief.columns + x];
      const mean = sum / ((south - north + 1) * (east - west + 1));
      values[at++] = high > low ? (mean - low) / (high - low) : 0;
    }
  const shares = {
    values,
    columns,
    rows,
    flat: values.every((value) => value === 0),
  };
  sizes.set(key, shares);
  return shares;
}

/** What is at a place between the four samples round it. It runs for each sample of a map in
 *  a drag, so it makes no arrays. */
function between(
  values: ArrayLike<number>,
  columns: number,
  rows: number,
  x: number,
  z: number,
): number {
  const atX = Math.min(columns - 1, Math.max(0, x));
  const atZ = Math.min(rows - 1, Math.max(0, z));
  const west = Math.floor(atX);
  const north = Math.floor(atZ);
  const across = atX - west;
  const east = west + 1 < columns ? 1 : 0;
  const first = north * columns + west;
  const second = north + 1 < rows ? first + columns : first;
  const top = values[first] + (values[first + east] - values[first]) * across;
  const below =
    values[second] + (values[second + east] - values[second]) * across;
  return top + (below - top) * (atZ - north);
}

/** The columns or rows of samples that a patch can be on. */
function reach(middle: number, half: number, count: number): [number, number] {
  return [
    Math.max(0, Math.ceil((middle - half) / STEP)),
    Math.min(count - 1, Math.floor((middle + half) / STEP)),
  ];
}

export class PatchHeights {
  /** The ground's own words on the range of the last answer. */
  private scaled: { low: number; high: number; words: Uint16Array };

  /** The same with the changes on them. */
  private changed: { low: number; high: number; words: Uint16Array } | null =
    null;

  /** `ground` is the map without patches, with its tiles. `changes` are what was sculpted,
   *  as `strokeHeights.ts` has them. They lie over the patches. */
  constructor(
    private readonly ground: Heights,
    private readonly changes: Int32Array | null = null,
  ) {
    const { minHeight: low, maxHeight: high, words } = ground;
    this.scaled = { low, high, words };
  }

  /** The heights with `patches` on the ground, from the bottom to the top. Only the samples
   *  under them are worked out, unless they change the range. */
  update(
    patches: readonly LaidPatch[],
    landforms: readonly Landform[] = [],
  ): Heights {
    return this.stages(patches, landforms).heights;
  }

  /** The heights, those `bare` of the landforms, and those `under` what was sculpted. */
  stages(
    patches: readonly LaidPatch[],
    landforms: readonly Landform[] = [],
  ): { heights: Heights; bare: Heights; under: Heights } {
    const { bare, under } = this.both(patches);
    if (landforms.length === 0) return { heights: bare, bare, under };
    const { width, height, minHeight: low, maxHeight: high } = bare;
    const words = bare.words.slice();
    layLandforms(words, bare, { low, high }, landforms);
    const heights = heightsOf({ words, width, height }, low, high);
    return { heights, bare, under };
  }

  private both(patches: readonly LaidPatch[]): {
    bare: Heights;
    under: Heights;
  } {
    const { width, height, minHeight, maxHeight } = this.ground;
    let low = Math.min(minHeight, maxHeight);
    let high = Math.max(minHeight, maxHeight);
    const on = patches.flatMap(({ patch, relief, alpha }) => {
      const half = halfBox(patch);
      const across = reach(patch.x, half.x, width);
      const down = reach(patch.z, half.z, height);
      if (across[0] > across[1] || down[0] > down[1]) return [];
      const shares = sharesOf(relief, patch);
      const ends = [patch.low ?? 0, patch.high ?? 0] as const;
      // By what the patch can reach and not by what it does where it lies, so that the
      // range stays the same while it is dragged.
      for (const end of shares.flat ? [ends[0]] : ends) {
        low = Math.min(low, end);
        high = Math.max(high, end);
      }
      return [{ patch, alpha, shares, ends, across, down }];
    });
    const words = this.onRange(low, high).slice();
    const span = high - low;
    for (const { patch, alpha, shares, ends, across, down } of on) {
      const { sizeX, sizeZ, mirror } = patch;
      const { cos, sin } = turnOf(patch.angle);
      const fade = Math.min(patch.blend, sizeX / 2, sizeZ / 2);
      for (let z = down[0]; z <= down[1]; z++)
        for (let x = across[0]; x <= across[1]; x++) {
          const dx = x * STEP - patch.x;
          const dz = z * STEP - patch.z;
          const east = dx * cos + dz * sin;
          const u = (mirror ? -east : east) + sizeX / 2;
          const v = dz * cos - dx * sin + sizeZ / 2;
          // A sample on the edge is the patch's own.
          if (u < 0 || v < 0 || u > sizeX || v > sizeZ) continue;
          let share = fadeShare(Math.min(u, sizeX - u, v, sizeZ - v), fade);
          if (alpha)
            share *=
              between(
                alpha.values,
                alpha.columns,
                alpha.rows,
                (u / sizeX) * alpha.columns - 0.5,
                (v / sizeZ) * alpha.rows - 0.5,
              ) / 255;
          if (share <= 0) continue;
          const own =
            ends[0] +
            between(
              shares.values,
              shares.columns,
              shares.rows,
              (u / sizeX) * (shares.columns - 1),
              (v / sizeZ) * (shares.rows - 1),
            ) *
              (ends[1] - ends[0]);
          const at = z * width + x;
          const under = low + (words[at] / 65535) * span;
          const height = under + (own - under) * share;
          // Ground that is all at one height has no share.
          words[at] =
            span > 0 ? Math.round(((height - low) / span) * 65535) : 0;
        }
    }
    const under = heightsOf({ words, width, height }, low, high);
    const { changes } = this;
    if (!changes) return { bare: under, under };
    const laid = this.withChanges(changes, low, high).slice();
    for (const { across, down } of on)
      for (let z = down[0]; z <= down[1]; z++)
        for (let x = across[0]; x <= across[1]; x++) {
          const at = z * width + x;
          laid[at] = layChange(words[at], changes[at], low, high);
        }
    const grid = { words: laid, width, height };
    return { bare: heightsOf(grid, low, high), under };
  }

  /** The ground with the changes and no patches. Kept, because a patch that is dragged
   *  leaves most of it as it is. */
  private withChanges(
    changes: Int32Array,
    low: number,
    high: number,
  ): Uint16Array {
    if (this.changed?.low !== low || this.changed.high !== high) {
      const words = layChanges(this.onRange(low, high), changes, low, high);
      this.changed = { low, high, words };
    }
    return this.changed.words;
  }

  private onRange(low: number, high: number): Uint16Array {
    const { words, minHeight, maxHeight } = this.ground;
    if (low === minHeight && high === maxHeight) return words;
    const { scaled } = this;
    if (scaled.low === low && scaled.high === high) return scaled.words;
    const next = new Uint16Array(words.length);
    const [from, by] = [minHeight - low, (maxHeight - minHeight) / 65535];
    for (let at = 0; at < next.length; at++)
      next[at] = Math.round(((from + words[at] * by) / (high - low)) * 65535);
    this.scaled = { low, high, words: next };
    return next;
  }
}
