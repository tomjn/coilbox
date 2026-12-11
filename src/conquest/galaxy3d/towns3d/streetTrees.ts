/**
 * Where a town's street trees stand: a row down the planted middle of every
 * avenue the town draws at its full width. Pure, and seeded from the town,
 * so a map always grows the same ones.
 */
import { seeded } from "../landmarks/kit";
import type { Town } from "../towns";
import type { TownGrid } from "./layout";
import {
  ACROSS_U,
  ACROSS_V,
  FULL,
  MODE_U,
  MODE_V,
  slotSpan,
  type TownStreets,
} from "./streets";

export interface StreetTree {
  x: number;
  z: number;
}

/** How many trees stand down an avenue beside each lot. */
export const TREES_A_LOT = 2;
/** The share of places in a row left empty, so no row is ruled. */
const MISSING = 0.08;
/** The most a tree is moved off its place in the row, each way. */
const JITTER = 0.015;

/**
 * The street trees of `town`, down the avenues `streets` keeps. `free`
 * answers whether a tree may stand at a point: on ground fit to build on,
 * and clear of every building.
 */
export function streetTrees(
  town: Town,
  grid: TownGrid,
  streets: TownStreets,
  free: (x: number, z: number) => boolean,
): StreetTree[] {
  const out: StreetTree[] = [];
  const rand = seeded(Math.floor(town.seed * 1e9) + 29);
  const cos = Math.cos(town.axis);
  const sin = Math.sin(town.axis);
  const { count, slots, cells } = streets;
  const per = [grid.blockLots[0] + 1, grid.blockLots[1] + 1];
  const put = (u: number, v: number) => {
    const skip = rand() < MISSING;
    const ju = (rand() * 2 - 1) * JITTER;
    const jv = (rand() * 2 - 1) * JITTER;
    const x = town.x + u * cos - v * sin;
    const z = town.z + u * sin + v * cos;
    if (skip || !free(x, z)) return;
    out.push({
      x: x + ju * cos - jv * sin,
      z: z + ju * sin + jv * cos,
    });
  };
  /** A row down the middle of the avenue in gap `g` across `axis`, beside each lot it runs past. */
  const row = (g: number, axis: 0 | 1) => {
    const gap = slotSpan(g, axis, grid, count);
    if (gap.width <= grid.street) return;
    const along: 0 | 1 = axis === 0 ? 1 : 0;
    const bit = axis === 0 ? ACROSS_U : ACROSS_V;
    const shift = axis === 0 ? MODE_U : MODE_V;
    const middle = gap.low + gap.width / 2;
    for (let s = 0; s < slots[along]; s++) {
      if (s % per[along] === 0) continue;
      const cell =
        axis === 0 ? cells[s * slots[0] + g] : cells[g * slots[0] + s];
      if (!(cell & bit) || ((cell >> shift) & 3) !== FULL) continue;
      const lot = slotSpan(s, along, grid, count);
      for (let k = 0; k < TREES_A_LOT; k++) {
        const t = lot.low + ((k + 0.5) / TREES_A_LOT) * lot.width;
        if (axis === 0) put(middle, t);
        else put(t, middle);
      }
    }
  };
  for (let g = 0; g < slots[0]; g += per[0]) row(g, 0);
  for (let g = 0; g < slots[1]; g += per[1]) row(g, 1);
  return out;
}
