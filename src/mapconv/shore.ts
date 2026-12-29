/**
 * How close the waterline is, for the Shore rule of Automatic ground (issue #7359). A shader
 * can only look at the ground round a pixel, so this is worked out for the whole map, for each
 * 4 elmos. `auto_ground.rs` gives Compile the same bytes.
 */

import type { Heights } from "./playability";

export interface ShoreJob {
  heights: Heights;
  /** How far the shore reaches from the waterline on either side, in elmos. */
  land: number;
  water: number;
}

/** The elmos between two samples of the heightmap. */
const STEP = 8;
const NONE = 0xffffffff;

/** From 0 at `a` to 1 at `b`, with no bend at either. */
export function smooth(a: number, b: number, x: number): number {
  if (b <= a) return x >= b ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * For each sample how many rows away the nearest one of a sort is in its column, or
 * {@link NONE} where that is past `most`.
 */
function downColumns(
  wet: Uint8Array,
  sort: number,
  width: number,
  height: number,
  most: number,
): Uint32Array {
  const rows = new Uint32Array(width * height);
  const last = new Int32Array(width).fill(-1);
  for (let z = 0, at = 0; z < height; z++)
    for (let x = 0; x < width; x++, at++) {
      if (wet[at] === sort) last[x] = z;
      rows[at] = last[x] < 0 ? NONE : z - last[x];
    }
  last.fill(-1);
  for (let z = height - 1, at = width * height - 1; z >= 0; z--)
    for (let x = width - 1; x >= 0; x--, at--) {
      if (wet[at] === sort) last[x] = z;
      if (last[x] >= 0) rows[at] = Math.min(rows[at], last[x] - z);
      if (rows[at] > most) rows[at] = NONE;
    }
  return rows;
}

/** The lowest of the parabolas `(x - n)² + rows[n]²` at each place of a row, which is the
 *  square of the straight distance (Felzenszwalb and Huttenlocher). */
class AlongRow {
  private readonly tops: Int32Array;
  private readonly starts: Float64Array;

  constructor(private readonly width: number) {
    this.tops = new Int32Array(width);
    this.starts = new Float64Array(width + 1);
  }

  /** Answers whether there is any. */
  work(rows: Uint32Array, from: number, out: Float64Array): boolean {
    const { tops, starts, width } = this;
    let count = 0;
    for (let n = 0; n < width; n++) {
      const own = rows[from + n];
      if (own === NONE) continue;
      const height = own * own + n * n;
      while (count > 0) {
        const top = tops[count - 1];
        const other = rows[from + top];
        const start = (height - other * other - top * top) / (2 * (n - top));
        if (start > starts[count - 1]) {
          starts[count] = start;
          break;
        }
        count--;
      }
      if (count === 0) starts[0] = Number.NEGATIVE_INFINITY;
      tops[count++] = n;
    }
    if (count === 0) return false;
    starts[count] = Number.POSITIVE_INFINITY;
    for (let x = 0, k = 0; x < width; x++) {
      while (starts[k + 1] < x) k++;
      const [across, down] = [x - tops[k], rows[from + tops[k]]];
      out[x] = across * across + down * down;
    }
    return true;
  }
}

/** A byte for each 4 elmos of the map, row by row from the north west: 255 at the waterline,
 *  and 0 where that is out of reach. */
export function shoreNear({ heights, land, water }: ShoreJob): Uint8Array {
  const { words, width, height, minHeight, maxHeight } = heights;
  const across = (width - 1) * 2;
  const near = new Uint8Array(across * (height - 1) * 2);
  const range = maxHeight - minHeight;
  const wet = new Uint8Array(width * height);
  let count = 0;
  for (let at = 0; at < wet.length; at++)
    if (minHeight + (words[at] / 65535) * range < 0) {
      wet[at] = 1;
      count++;
    }
  if (count === 0 || count === wet.length) return near;

  const most = (reach: number) => (reach + STEP / 2) / STEP;
  const toWet = downColumns(wet, 1, width, height, most(land));
  const toDry = downColumns(wet, 0, width, height, most(water));
  const line = new AlongRow(width);
  const [fromWet, fromDry] = [new Float64Array(width), new Float64Array(width)];
  /** The shares of the row `z`. */
  const shares = (z: number, out: Float64Array) => {
    const [anyWet, anyDry] = [
      line.work(toWet, z * width, fromWet),
      line.work(toDry, z * width, fromDry),
    ];
    for (let x = 0; x < width; x++) {
      const isWet = wet[z * width + x] === 1;
      const reach = isWet ? water : land;
      if (reach <= 0 || !(isWet ? anyDry : anyWet)) {
        out[x] = 0;
        continue;
      }
      const away = STEP * Math.sqrt(isWet ? fromDry[x] : fromWet[x]) - STEP / 2;
      out[x] = away >= reach ? 0 : 1 - smooth(reach / 2, reach, away);
    }
  };

  let [north, south] = [new Float64Array(width), new Float64Array(width)];
  shares(0, south);
  for (let z = 0; z < height - 1; z++) {
    [north, south] = [south, north];
    shares(z + 1, south);
    // Two values lie between two samples, a quarter of the way from either.
    for (const down of [0.25, 0.75]) {
      const to = (z * 2 + (down > 0.5 ? 1 : 0)) * across;
      for (let x = 0; x < width - 1; x++) {
        const west = north[x] * (1 - down) + south[x] * down;
        const east = north[x + 1] * (1 - down) + south[x + 1] * down;
        if (west === 0 && east === 0) continue;
        near[to + x * 2] = Math.floor((west * 0.75 + east * 0.25) * 255 + 0.5);
        near[to + x * 2 + 1] = Math.floor(
          (west * 0.25 + east * 0.75) * 255 + 0.5,
        );
      }
    }
  }
  return near;
}
