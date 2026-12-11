/**
 * How a road meets an open town's street grid. The roads are routed before
 * the ground is levelled, so each is first cut short of anywhere the town
 * could reach, judged from its shape alone: every block with a lot inside
 * the town and the streets round it. Once the town is laid out, the road
 * bends onto the street nearest it and runs on to where that street ends.
 * Pure, so it is tested without a scene.
 */
import { type Town, type TownApproach, townEdge } from "../towns";
import { blockStart, type TownGrid } from "./layout";
import {
  ACROSS_U,
  ACROSS_V,
  MODE_U,
  MODE_V,
  slotSpan,
  stripMiddle,
  type TownStreets,
} from "./streets";

/** How far a road runs straight along its street before the paving. */
const STUB = 0.15;
/** How far along the street the road takes to bend onto it. */
const BEND = 0.6;
/** How far onto its street's last cell a road runs, so no gap shows. */
const ONTO = 0.05;
/** The step a line is walked in when looking for paving. */
const STEP = 0.05;
/** Directions the paving's reach is judged in, round the town. */
const BEARINGS = 180;
/** How far either side of a road's direction the paving's reach is judged, in radians. */
const WINDOW = 0.5;

/**
 * Where `t` lies along one axis of the grid, counting blocks out from 0 one
 * way and from -1 the other: the block on its inner side and on its outer
 * side, the same block twice inside one.
 */
export function gridCell(
  t: number,
  block: number,
  grid: TownGrid,
): { inner: number; outer: number } {
  const a = Math.abs(t) - grid.avenue / 2;
  if (a < 0) return { inner: -1, outer: 0 };
  const pitch = block + grid.street;
  const period = grid.avenueEvery * pitch + grid.avenue - grid.street;
  const n = Math.floor(a / period);
  const r = a - n * period;
  const j = Math.min(Math.floor(r / pitch), grid.avenueEvery - 1);
  const i = n * grid.avenueEvery + j;
  const inBlock = r - j * pitch < block;
  if (t >= 0) return { inner: i, outer: inBlock ? i : i + 1 };
  return { inner: -1 - i, outer: inBlock ? -1 - i : -2 - i };
}

/** Where a road into an open town laid out on `grid` is cut. */
export function gridApproach(town: Town, grid: TownGrid): TownApproach {
  const cos = Math.cos(town.axis);
  const sin = Math.sin(town.axis);
  const [nu, nv] = grid.blockLots;
  const blockLen = [nu * grid.lot, nv * grid.lot];
  // `layoutTown` judges the blocks that start inside this.
  const judged = town.radius * 1.3;
  const count = blockLen.map((b) => {
    let i = 0;
    while (blockStart(i, b, grid) < judged) i++;
    return i;
  });
  const far = Math.hypot(
    ...blockLen.map(
      (b, k) => blockStart(count[k] - 1, b, grid) + b + grid.avenue,
    ),
  );

  /** How far out the point `u, v` in the town's frame lies, 1 at its edge. */
  const outAt = (u: number, v: number) => {
    const dx = u * cos - v * sin;
    const dz = u * sin + v * cos;
    return Math.hypot(dx, dz) / townEdge(town, Math.atan2(dz, dx));
  };
  const low = (k: number, axis: number) =>
    k >= 0
      ? blockStart(k, blockLen[axis], grid)
      : -blockStart(-1 - k, blockLen[axis], grid) - blockLen[axis];
  const memo = new Map<string, boolean>();
  /** Whether block `ku, kv` is paved: any of its lots' centres is in the town. */
  const blockPaved = (ku: number, kv: number): boolean => {
    if (ku < -count[0] || ku >= count[0] || kv < -count[1] || kv >= count[1])
      return false;
    const key = `${ku},${kv}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    const [bu, bv] = [low(ku, 0), low(kv, 1)];
    let paved = false;
    for (let a = 0; a < nu && !paved; a++)
      for (let b = 0; b < nv && !paved; b++)
        paved =
          outAt(bu + (a + 0.5) * grid.lot, bv + (b + 0.5) * grid.lot) <= 1;
    memo.set(key, paved);
    return paved;
  };
  /** Whether the point `u, v` in the town's frame is paved, block or street. */
  const pavedAt = (u: number, v: number): boolean => {
    const cu = gridCell(u, blockLen[0], grid);
    const cv = gridCell(v, blockLen[1], grid);
    for (const ku of [cu.inner, cu.outer])
      for (const kv of [cv.inner, cv.outer])
        if (blockPaved(ku, kv)) return true;
    return false;
  };

  // How far the paving reaches in each direction from the anchor.
  const paving = Array.from({ length: BEARINGS }, (_, k) => {
    const angle = (k / BEARINGS) * 2 * Math.PI;
    const [du, dv] = [Math.cos(angle - town.axis), Math.sin(angle - town.axis)];
    let furthest = 0;
    for (let r = 0; r < far; r += STEP)
      if (pavedAt(r * du, r * dv)) furthest = r;
    return furthest;
  });
  const span = Math.ceil((WINDOW / (2 * Math.PI)) * BEARINGS);
  const stops = paving.map((_, k) => {
    let most = 0;
    for (let d = -span; d <= span; d++)
      most = Math.max(most, paving[(k + d + BEARINGS) % BEARINGS]);
    return most + STUB + BEND;
  });

  return {
    reach: Math.max(...stops),
    stop(angle) {
      const k = Math.round((angle / (2 * Math.PI)) * BEARINGS);
      return stops[((k % BEARINGS) + BEARINGS) % BEARINGS];
    },
  };
}

/**
 * The way on from `at`, where a road into `town` was cut, onto the street of
 * `streets` nearest it that reaches out towards it, in world x and z. It
 * bends onto the street's line and ends a little way onto the street's last
 * cell. Leaves `at` out, and is empty for a town with no streets.
 */
export function joinStreets(
  town: Town,
  grid: TownGrid,
  streets: TownStreets,
  at: [number, number],
): [number, number][] {
  const cos = Math.cos(town.axis);
  const sin = Math.sin(town.axis);
  const dx = at[0] - town.x;
  const dz = at[1] - town.z;
  const u = dx * cos + dz * sin;
  const v = -dx * sin + dz * cos;
  const { count, slots, cells } = streets;
  const per = [grid.blockLots[0] + 1, grid.blockLots[1] + 1];
  /** The best street running along `along`, the axis the road arrives on. */
  const best = (along: 0 | 1) => {
    const across: 0 | 1 = along === 0 ? 1 : 0;
    const [s, w] = along === 0 ? [u, v] : [v, u];
    const side = s < 0 ? -1 : 1;
    // A street along `along` sits in a gap slot across it.
    const bit = along === 0 ? ACROSS_V : ACROSS_U;
    const shift = along === 0 ? MODE_V : MODE_U;
    let pick: { middle: number; end: number; off: number } | null = null;
    for (let g = 0; g < slots[across]; g += per[across]) {
      let end = Number.NEGATIVE_INFINITY;
      let mode = 0;
      for (let k = 0; k < slots[along]; k++) {
        const cell =
          along === 0 ? cells[g * slots[0] + k] : cells[k * slots[0] + g];
        if (!(cell & bit)) continue;
        const span = slotSpan(k, along, grid, count);
        const out = side > 0 ? span.low + span.width : -span.low;
        if (out > end) {
          end = out;
          mode = (cell >> shift) & 3;
        }
      }
      if (end <= 0) continue;
      const middle = stripMiddle(g, across, mode, grid, count);
      const off = Math.abs(middle - w);
      if (!pick || off < pick.off) pick = { middle, end, off };
    }
    return pick && { ...pick, s, w, side, along };
  };
  const nearU = Math.abs(u) >= Math.abs(v);
  const pick = best(nearU ? 0 : 1) ?? best(nearU ? 1 : 0);
  if (!pick) return [];
  const { middle, end, s, w, side, along } = pick;
  const frame = (ss: number, ww: number): [number, number] => {
    const [pu, pv] = along === 0 ? [ss, ww] : [ww, ss];
    return [town.x + pu * cos - pv * sin, town.z + pu * sin + pv * cos];
  };
  const join = end + STUB;
  const from = Math.max(Math.abs(s), join);
  const out: [number, number][] = [];
  // A smooth sideways shift onto the street, over the stretch before it.
  const steps = Math.max(1, Math.ceil((from - join) / (BEND / 6)));
  for (let k = 1; k < steps; k++) {
    const f = k / steps;
    const ease = f * f * (3 - 2 * f);
    out.push(frame(side * (from + (join - from) * f), w + (middle - w) * ease));
  }
  out.push(frame(side * join, middle), frame(side * (end - ONTO), middle));
  return out;
}
