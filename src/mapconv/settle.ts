/**
 * Lays the soil that weathering took from the slopes of a map at their foot (issue #7445).
 *
 * The rain of `weather.ts` sets little of it down, because water that runs out onto level
 * ground takes its load along. Counted on a hill of 600 elmos, 1% of what was cut came to rest.
 * So all that is missing is taken down the way that water runs. Where the slope ends it piles
 * up and spreads, as an apron before each gully.
 */

import type { Heights } from "./playability";
import { STEP } from "./strokeHeights";

/*
 * These were chosen by eye, on hills of one stroke of Raise with a radius of 128, 300 and 600,
 * from above and from low beside them. Heights are in cells of 16 elmos.
 */

/** Soil starts to come to rest where the way down gets flatter than this, in elmos to an elmo.
 *  With 0.3 it lies all round a hill like a skirt, and with 0.2 it filled gullies. */
const REST = 0.16;
/** How steep a thick layer lies, and how thick one is that lies half as steep. With 0.07
 *  nobody sees it, and from 0.13 on it makes knobs on a wide hill. With the same slope for thin
 *  layers it ends in a rim. */
const LIES = 0.12;
const THIN = 1.5;
/** The least slope that it lies at, or a thin layer would run on for ever. */
const FLAT = 0.02;
/** The soil arrives in so many parts. Each runs round those before it, and spreads this often.
 *  In one part it leaves a ditch behind it at the foot of the slope. */
const PARTS = 16;
const SPREADS = 10;
/** The ground is smoothed so often for the soil to run on, or it would stay in every hollow of
 *  a slope. */
const SMOOTHED = 8;
/** The share of what lies too steep that goes to each lower cell at a time. */
const SPREAD = 0.1;

/** A layer thinner than this, in cells, does not spread. It is a sixtieth of an elmo. */
const TRACE = 1e-3;
/** How far from ground that wears soil is followed, in cells. It rests long before that. */
const NEAR = 24;

const BUCKETS = 1 << 18;

/** These cells from the highest to the lowest, by how high they are to within a bucket. */
function fromTheTop(heights: Float32Array, cells: Uint32Array): Uint32Array {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let n = 0; n < cells.length; n++) {
    const height = heights[cells[n]];
    if (height < low) low = height;
    if (height > high) high = height;
  }
  const scale = (BUCKETS - 1) / Math.max(1e-6, high - low);
  const bucketOf = (height: number) => Math.floor((high - height) * scale);
  const starts = new Uint32Array(BUCKETS + 1);
  for (let n = 0; n < cells.length; n++)
    starts[bucketOf(heights[cells[n]]) + 1]++;
  for (let n = 0; n < BUCKETS; n++) starts[n + 1] += starts[n];
  const order = new Uint32Array(cells.length);
  for (let n = 0; n < cells.length; n++)
    order[starts[bucketOf(heights[cells[n]])]++] = cells[n];
  return order;
}

/** Every second value each way of `from`, as a mean weighted 1, 2, 1, so that the first and
 *  the last stay on the edges. */
export function halved(from: Float32Array, width: number, height: number) {
  const across = (width + 1) >> 1;
  const down = (height + 1) >> 1;
  const next = new Float32Array(across * down);
  for (let z = 0; z < down; z++)
    for (let x = 0; x < across; x++) {
      const at = 2 * z * width + 2 * x;
      const west = x > 0 ? -1 : 0;
      const east = 2 * x < width - 1 ? 1 : 0;
      const north = z > 0 ? -width : 0;
      const south = 2 * z < height - 1 ? width : 0;
      next[z * across + x] =
        (4 * from[at] +
          2 *
            (from[at + west] +
              from[at + east] +
              from[at + north] +
              from[at + south]) +
          from[at + north + west] +
          from[at + north + east] +
          from[at + south + west] +
          from[at + south + east]) /
        16;
    }
  return { heights: next, width: across, height: down };
}

/** Adds what is on the cells of {@link halved} to the samples, between their middles. */
export function addCells(
  heights: Float32Array,
  cells: Float32Array,
  { width, height }: { width: number; height: number },
  still?: Uint8Array,
) {
  const across = (width + 1) >> 1;
  const down = (height + 1) >> 1;
  for (let z = 0; z < height; z++) {
    const north = (z >> 1) * across;
    const south = Math.min(down - 1, (z + 1) >> 1) * across;
    for (let x = 0; x < width; x++) {
      const at = z * width + x;
      if (still?.[at]) continue;
      const west = x >> 1;
      const east = Math.min(across - 1, (x + 1) >> 1);
      heights[at] +=
        (cells[north + west] +
          cells[north + east] +
          cells[south + west] +
          cells[south + east]) /
        4;
    }
  }
}

/** The mean of each value and those round it, weighted 1, 2, 1. Those on the edge stay. */
function softened(from: Float32Array, across: number) {
  const next = new Float32Array(from);
  for (let row = across; row < from.length - across; row += across)
    for (let at = row + 1; at < row + across - 1; at++) {
      const sides =
        from[at - 1] + from[at + 1] + from[at - across] + from[at + across];
      const corners =
        from[at - across - 1] +
        from[at - across + 1] +
        from[at + across - 1] +
        from[at + across + 1];
      next[at] = (4 * from[at] + 2 * sides + corners) / 16;
    }
  return next;
}

/** The cells within {@link NEAR} of one that has lost some, by whole blocks of that size. */
function nearLoad(load: Float32Array, across: number): Uint32Array {
  const wide = Math.ceil(across / NEAR);
  const high = Math.ceil(load.length / across / NEAR);
  const blocks = new Uint8Array(wide * high);
  for (let at = 0; at < load.length; at++) {
    if (load[at] === 0) continue;
    const x = at % across;
    const column = Math.floor(x / NEAR);
    const row = Math.floor((at - x) / across / NEAR);
    const west = Math.max(0, column - 1);
    const east = Math.min(wide, column + 2);
    for (let z = Math.max(0, row - 1); z < Math.min(high, row + 2); z++)
      blocks.fill(1, z * wide + west, z * wide + east);
  }
  const isNear = (at: number) => {
    const x = at % across;
    const row = Math.floor((at - x) / across / NEAR);
    return blocks[row * wide + Math.floor(x / NEAR)] === 1;
  };
  let count = 0;
  const cells = new Uint32Array(load.length);
  for (let at = 0; at < load.length; at++) if (isNear(at)) cells[count++] = at;
  return cells.slice(0, count);
}

/** How high the soil lies on each cell of `ground` once `load` has run down and come to rest,
 *  in cells. What gets to one that is `fixed` is gone. */
function laid(
  ground: Float32Array,
  load: Float32Array,
  fixed: Uint8Array,
  across: number,
): Float32Array {
  const steps = [-1, 1, -across, across];
  steps.push(-across - 1, across + 1, -across + 1, across - 1);
  const soil = new Float32Array(ground.length);
  const change = new Float32Array(ground.length);
  const shares = new Float64Array(8);
  /** The cells that have had some. */
  const cells: number[] = [];
  const isListed = new Uint8Array(ground.length);
  const list = (at: number) => {
    if (isListed[at]) return;
    isListed[at] = 1;
    cells.push(at);
  };
  const farOf = (way: number) => (way < 4 ? 1 : Math.SQRT1_2);

  let even = ground;
  for (let time = 0; time < SMOOTHED; time++) even = softened(even, across);
  const ways = nearLoad(load, across);
  // Those round them are looked at too.
  const level = new Float32Array(even);
  const running = new Float32Array(ground.length);
  const arrive = () => {
    for (let n = 0; n < ways.length; n++) {
      const at = ways[n];
      level[at] = even[at] + soil[at];
      running[at] = load[at] / PARTS;
    }
    const order = fromTheTop(level, ways);
    for (let n = 0; n < order.length; n++) {
      const at = order[n];
      if (running[at] <= 0 || fixed[at]) continue;
      let sum = 0;
      let slope = 0;
      for (let way = 0; way < 8; way++) {
        const fall = (level[at] - level[at + steps[way]]) * farOf(way);
        if (fall > slope) slope = fall;
        // Most of it keeps to the steepest way. With the cube it did not run together, and the
        // soil had no aprons.
        const cube = fall * fall * fall;
        shares[way] = fall > 0 ? cube * cube : 0;
        sum += shares[way];
      }
      const slack = Math.min(1, Math.max(0, (REST - slope) / (REST - LIES)));
      const stays = running[at] * slack * slack;
      if (stays > 0) {
        soil[at] += stays;
        list(at);
      }
      const goes = running[at] - stays;
      for (let way = 0; way < 8; way++)
        if (shares[way] > 0)
          running[at + steps[way]] += (goes * shares[way]) / sum;
    }
  };

  const spread = () => {
    const count = cells.length;
    for (let n = 0; n < count; n++) {
      const at = cells[n];
      if (soil[at] <= TRACE) continue;
      const own = ground[at] + soil[at];
      const lies = Math.max(FLAT, (LIES * soil[at]) / (soil[at] + THIN));
      let sum = 0;
      for (let way = 0; way < 8; way++) {
        const to = at + steps[way];
        const fall = (own - ground[to] - soil[to]) * farOf(way);
        shares[way] = Math.max(0, fall - lies) * SPREAD;
        sum += shares[way];
      }
      if (sum === 0) continue;
      const most = Math.min(1, soil[at] / sum);
      for (let way = 0; way < 8; way++) {
        if (shares[way] === 0) continue;
        const to = at + steps[way];
        if (fixed[to]) continue;
        change[to] += shares[way] * most;
        list(to);
      }
      change[at] -= sum * most;
    }
    for (let n = 0; n < cells.length; n++) {
      const at = cells[n];
      soil[at] = Math.max(0, soil[at] + change[at]);
      change[at] = 0;
    }
  };

  for (let part = 0; part < PARTS; part++) {
    arrive();
    for (let time = 0; time < SPREADS; time++) spread();
  }
  return soil;
}

/** Adds the soil to `after`, which was `before` until it was worn. A sample that is `still`
 *  gets none, and what runs into water, onto a tile or off the map is gone. */
export function settle(
  before: Float32Array,
  after: Float32Array,
  still: Uint8Array,
  map: Heights,
) {
  const { width, height } = map;
  const missing = before.map((own, at) => own - after[at]);
  const { heights: load } = halved(missing, width, height);
  const {
    heights: ground,
    width: across,
    height: down,
  } = halved(after, width, height);
  const cell = 2 * STEP;
  const fixed = new Uint8Array(ground.length);
  for (let at = 0; at < ground.length; at++) {
    ground[at] /= cell;
    load[at] /= cell;
    const x = at % across;
    const z = (at - x) / across;
    const isEdge = x === 0 || z === 0 || x === across - 1 || z === down - 1;
    if (isEdge || still[2 * z * width + 2 * x]) fixed[at] = 1;
  }
  const soil = laid(ground, load, fixed, across);
  for (let at = 0; at < soil.length; at++) soil[at] *= cell;
  addCells(after, soil, map, still);
}
