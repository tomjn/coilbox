/**
 * How a road meets an open town's street grid. The road is cut short of the
 * town's paving, bends onto the grid street nearest where it arrived and runs
 * on along it, ending under the paving. Pure, so it is tested without a
 * scene. The roads are planned before the ground is known, so the paving is
 * judged from the town's shape alone: every block with a lot inside the
 * town. `layoutTown` paves only the blocks something stands on, which is
 * never more, so a road may run on along its street a little way before the
 * paving starts.
 */
import { type Town, type TownApproach, townEdge } from "../towns";
import { blockStart, type TownGrid } from "./layout";

/** How far a road runs straight along its street before the paving. */
const STUB = 0.15;
/** How far along the street the road takes to bend onto it. */
const BEND = 0.6;
/** How far the road runs on under the paving, so no gap shows at its end. */
const INSET = 0.15;
/** The step a line is walked in when looking for paving. */
const STEP = 0.05;
/** Directions the paving's reach is judged in, round the town. */
const BEARINGS = 180;
/** How far either side of a road's direction the paving's reach is judged, in radians. */
const WINDOW = 0.5;

/**
 * Where `t` lies along one axis of the grid, as `TownBlocks` counts them: the
 * block on its inner side and on its outer side, the same block twice inside
 * one. The street shader's `townCell` does the same sum.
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

/** The approach of an open town laid out on `grid`. */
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

  /** The middle of every street across `axis`, out to the paving's reach. */
  const streetLines = (axis: number): number[] => {
    const b = blockLen[axis];
    const out = [0];
    for (let i = 0; blockStart(i, b, grid) < far; i++) {
      const width =
        i % grid.avenueEvery === grid.avenueEvery - 1
          ? grid.avenue
          : grid.street;
      const c = blockStart(i, b, grid) + b + width / 2;
      out.push(c, -c);
    }
    return out;
  };
  const lines = [streetLines(1), streetLines(0)];

  return {
    reach: Math.max(...stops),
    stop(angle) {
      const k = Math.round((angle / (2 * Math.PI)) * BEARINGS);
      return stops[((k % BEARINGS) + BEARINGS) % BEARINGS];
    },
    entry([x, z]) {
      const dx = x - town.x;
      const dz = z - town.z;
      const u = dx * cos + dz * sin;
      const v = -dx * sin + dz * cos;
      // The road runs on along the axis it arrives closest to: `s` along
      // the street, `w` across it.
      const alongU = Math.abs(u) >= Math.abs(v);
      const [s, w] = alongU ? [u, v] : [v, u];
      const side = s < 0 ? -1 : 1;
      const frame = (ss: number, ww: number): [number, number] => {
        const [pu, pv] = alongU ? [ss, ww] : [ww, ss];
        return [town.x + pu * cos - pv * sin, town.z + pu * sin + pv * cos];
      };
      // The street nearest the road, and how far out its paving goes.
      let best: { at: number; end: number } | null = null;
      for (const at of lines[alongU ? 0 : 1]) {
        if (best && Math.abs(at - w) >= Math.abs(best.at - w)) continue;
        let end = -1;
        for (let r = 0; r < far; r += STEP) {
          const [pu, pv] = alongU ? [side * r, at] : [at, side * r];
          if (pavedAt(pu, pv)) end = r;
        }
        if (end >= 0) best = { at, end };
      }
      if (!best) return [];
      const join = best.end + STUB;
      const out: [number, number][] = [];
      // A smooth sideways shift onto the street, over the stretch before it.
      const from = Math.abs(s);
      const steps = Math.max(1, Math.ceil((from - join) / (BEND / 6)));
      for (let k = 1; k < steps && from > join; k++) {
        const f = k / steps;
        const ease = f * f * (3 - 2 * f);
        out.push(
          frame(side * (from + (join - from) * f), w + (best.at - w) * ease),
        );
      }
      out.push(
        frame(side * join, best.at),
        frame(side * Math.max(0, best.end - INSET), best.at),
      );
      return out;
    },
  };
}
