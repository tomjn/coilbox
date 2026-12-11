/**
 * Which of an open town's grid streets are drawn. A street runs from the
 * town's middle out to the last lot something stands on beside it, and stops
 * there, so no street runs past the buildings or round an empty block. An
 * avenue on the town's edge, with buildings on one side only, is drawn as an
 * ordinary street on that side. Pure, so it is tested without a scene. The
 * street shader reads the same cells.
 *
 * The grid is counted in slots along each axis: a street, then the lots of a
 * block, then the next street, and so on, out from block `-count` to the
 * street past block `count - 1`. Slot `k * (lots + 1)` is the street on the
 * low side of block `k - count`, and the lots of that block follow it.
 */
import { blockStart, type TownGrid, type TownLots } from "./layout";

/** Set on a cell of a street across the town's axis, one that runs along `v`. */
export const ACROSS_U = 1;
/** Set on a cell of a street along the town's axis, one that runs along `u`. */
export const ACROSS_V = 2;
/** How an avenue is drawn, in the two bits from {@link MODE_U} or {@link MODE_V}: its full width. */
export const FULL = 0;
/** Kept to the low side of its gap, an ordinary street wide. */
export const LOW_SIDE = 1;
/** Kept to the high side of its gap, an ordinary street wide. */
export const HIGH_SIDE = 2;
export const MODE_U = 2;
export const MODE_V = 4;

export interface TownStreets {
  /** Blocks each side of the centre, along the town's axis and across it. */
  count: [number, number];
  /** Slots along the town's axis and across it. */
  slots: [number, number];
  /** One byte a cell, row by row, one row for each slot across the axis. */
  cells: Uint8Array;
}

/** Where `t` lies along `axis` of the grid, in slots, or undefined past the last. */
export interface Slot {
  slot: number;
  /** Set in a street, clear on a lot. */
  gap: boolean;
  /** How far `t` lies past the slot's low edge. */
  within: number;
  /** The slot's width. */
  width: number;
}

const gapAfter = (i: number, grid: TownGrid) =>
  i % grid.avenueEvery === grid.avenueEvery - 1 ? grid.avenue : grid.street;

/** The slot `t` lies in along `axis`, 0 along the town's axis and 1 across it. */
export function slotAt(
  t: number,
  axis: 0 | 1,
  grid: TownGrid,
  count: readonly [number, number],
): Slot | undefined {
  const lots = grid.blockLots[axis];
  const block = lots * grid.lot;
  const n = count[axis];
  const per = lots + 1;
  const a = Math.abs(t) - grid.avenue / 2;
  let out: Slot;
  if (a < 0) {
    out = {
      slot: n * per,
      gap: true,
      within: t + grid.avenue / 2,
      width: grid.avenue,
    };
  } else {
    const pitch = block + grid.street;
    const period = grid.avenueEvery * pitch + grid.avenue - grid.street;
    const m = Math.floor(a / period);
    const r = a - m * period;
    const j = Math.min(Math.floor(r / pitch), grid.avenueEvery - 1);
    const q = r - j * pitch;
    const i = m * grid.avenueEvery + j;
    if (q < block) {
      const lot = Math.min(Math.floor(q / grid.lot), lots - 1);
      out =
        t >= 0
          ? {
              slot: (i + n) * per + 1 + lot,
              gap: false,
              within: q - lot * grid.lot,
              width: grid.lot,
            }
          : {
              slot: (n - 1 - i) * per + lots - lot,
              gap: false,
              within: (lot + 1) * grid.lot - q,
              width: grid.lot,
            };
    } else {
      const w = gapAfter(i, grid);
      out =
        t >= 0
          ? { slot: (i + 1 + n) * per, gap: true, within: q - block, width: w }
          : {
              slot: (n - 1 - i) * per,
              gap: true,
              within: w - (q - block),
              width: w,
            };
    }
  }
  return out.slot >= 0 && out.slot <= 2 * n * per ? out : undefined;
}

/** Where slot `slot` starts along `axis`, and its width. */
export function slotSpan(
  slot: number,
  axis: 0 | 1,
  grid: TownGrid,
  count: readonly [number, number],
): { low: number; width: number } {
  const lots = grid.blockLots[axis];
  const block = lots * grid.lot;
  const per = lots + 1;
  const k = Math.floor(slot / per) - count[axis];
  const r = slot % per;
  const lowOf = (b: number) =>
    b >= 0
      ? blockStart(b, block, grid)
      : -blockStart(-1 - b, block, grid) - block;
  if (r > 0) return { low: lowOf(k) + (r - 1) * grid.lot, width: grid.lot };
  if (k === 0) return { low: -grid.avenue / 2, width: grid.avenue };
  if (k > 0)
    return {
      low: blockStart(k - 1, block, grid) + block,
      width: gapAfter(k - 1, grid),
    };
  const i = -1 - k;
  const w = gapAfter(i, grid);
  return { low: -(blockStart(i, block, grid) + block + w), width: w };
}

/** The middle of the strip a street in slot `slot` is drawn on, drawn `mode`. */
export function stripMiddle(
  slot: number,
  axis: 0 | 1,
  mode: number,
  grid: TownGrid,
  count: readonly [number, number],
): number {
  const { low, width } = slotSpan(slot, axis, grid, count);
  if (mode === LOW_SIDE) return low + grid.street / 2;
  if (mode === HIGH_SIDE) return low + width - grid.street / 2;
  return low + width / 2;
}

/** Plan the streets of a town laid out as `lots` on `grid`. */
export function planStreets(lots: TownLots, grid: TownGrid): TownStreets {
  const { count } = lots;
  const [nu, nv] = grid.blockLots;
  const per: [number, number] = [nu + 1, nv + 1];
  const slots: [number, number] = [
    2 * count[0] * per[0] + 1,
    2 * count[1] * per[1] + 1,
  ];
  const row = 2 * count[0] * nu;
  const cells = new Uint8Array(slots[0] * slots[1]);
  const isGap = (s: number, axis: 0 | 1) => s % per[axis] === 0;
  /** Whether something stands on the lot in slots `i, j`. */
  const taken = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= slots[0] || j >= slots[1]) return false;
    if (isGap(i, 0) || isGap(j, 1)) return false;
    const c = i - Math.floor(i / per[0]) - 1;
    const r = j - Math.floor(j / per[1]) - 1;
    return lots.taken[r * row + c] === 1;
  };

  /**
   * One street, the gap in slot `g` across `axis`, which runs along the other
   * axis. `beside(s, side)` is the lot at slot `s` along it on its low side,
   * -1, or its high side, 1.
   */
  const street = (
    g: number,
    axis: 0 | 1,
    beside: (s: number, side: -1 | 1) => boolean,
    mark: (s: number, mode: number) => void,
  ) => {
    const along: 0 | 1 = axis === 0 ? 1 : 0;
    let first = -1;
    let last = -1;
    for (let s = 0; s < slots[along]; s++)
      if (!isGap(s, along) && (beside(s, -1) || beside(s, 1))) {
        if (first < 0) first = s;
        last = s;
      }
    if (first < 0) return;
    // On to the next crossing towards the middle, so the street joins the rest.
    const middle = count[along] * per[along];
    if (first > middle) first = Math.floor(first / per[along]) * per[along];
    if (last < middle) last = Math.ceil(last / per[along]) * per[along];
    // An avenue is kept to one side along each block it passes that has
    // buildings on that side only, and is drawn whole where it has them on
    // both, or none.
    const wide = slotSpan(g, axis, grid, count).width > grid.street;
    const p = per[along];
    // How the stretch beside each block, counted in slots from 0, is drawn,
    // or null beside a block with nothing either side.
    const modes: (number | null)[] = [];
    for (let b = 0; b * p < slots[along] - 1; b++) {
      let low = false;
      let high = false;
      for (let s = b * p + 1; s < (b + 1) * p; s++) {
        low ||= beside(s, -1);
        high ||= beside(s, 1);
      }
      modes.push(
        !low && !high
          ? null
          : wide && low !== high
            ? low
              ? LOW_SIDE
              : HIGH_SIDE
            : FULL,
      );
    }
    /** A stretch with nothing beside it is drawn as the nearest one that has. */
    const stretch = (b: number): number => {
      for (let d = 0; d < modes.length; d++) {
        const near = modes[b - d] ?? modes[b + d];
        if (near !== undefined && near !== null) return near;
      }
      return FULL;
    };
    for (let s = first; s <= last; s++) {
      if (!isGap(s, along)) {
        mark(s, stretch(Math.floor(s / p)));
        continue;
      }
      // A crossing follows the stretches either side of it that are drawn,
      // and is whole where they differ.
      const sides = [s - 1, s + 1]
        .filter((n) => n >= first && n <= last)
        .map((n) => stretch(Math.floor(n / p)));
      mark(s, sides.every((m) => m === sides[0]) ? (sides[0] ?? FULL) : FULL);
    }
  };

  for (let i = 0; i < slots[0]; i += per[0])
    street(
      i,
      0,
      (j, side) => taken(i + side, j),
      (j, mode) => {
        cells[j * slots[0] + i] |= ACROSS_U | (mode << MODE_U);
      },
    );
  for (let j = 0; j < slots[1]; j += per[1])
    street(
      j,
      1,
      (i, side) => taken(i, j + side),
      (i, mode) => {
        cells[j * slots[0] + i] |= ACROSS_V | (mode << MODE_V);
      },
    );
  return { count, slots, cells };
}

/** A rectangle in the town's frame: its low corner and its size. */
export interface FrameRect {
  u: number;
  v: number;
  w: number;
  d: number;
}

/** Every drawn street cell of `streets` and every lot something stands on, in the town's frame. */
export function groundRects(
  lots: TownLots,
  streets: TownStreets,
  grid: TownGrid,
): FrameRect[] {
  const out: FrameRect[] = [];
  const { count, slots, cells } = streets;
  const [nu, nv] = grid.blockLots;
  const row = 2 * count[0] * nu;
  for (let j = 0; j < slots[1]; j++)
    for (let i = 0; i < slots[0]; i++) {
      const gu = i % (nu + 1) === 0;
      const gv = j % (nv + 1) === 0;
      const lot =
        !gu &&
        !gv &&
        lots.taken[
          (j - Math.floor(j / (nv + 1)) - 1) * row +
            i -
            Math.floor(i / (nu + 1)) -
            1
        ] === 1;
      if (!lot && cells[j * slots[0] + i] === 0) continue;
      const su = slotSpan(i, 0, grid, count);
      const sv = slotSpan(j, 1, grid, count);
      out.push({ u: su.low, v: sv.low, w: su.width, d: sv.width });
    }
  return out;
}
