/**
 * Weathers the ground of a map (issue #7425): rain cuts gullies into the slopes, and what it
 * takes from them settles at their foot. The answer is how far each height moves, which the
 * brush and Weather the whole map both read, so a hill gets the same gullies from either.
 *
 * Rain falls on every cell and runs downhill in rounds. A cell sends its water to all lower
 * neighbours, most to the steepest, so that no lines follow the grid. Water that runs together
 * cuts deeper, and the next round runs in what the last one cut. Where it slows it cannot carry
 * as much soil and sets some down. This is done twice: first on cells of 16 elmos, for the
 * valleys of a mountain, and then on cells of 8, for the gullies of a small hill.
 *
 * The same ground always gives the same moves, in each webview: nothing here uses `Math.sin`
 * and its like, which can differ between them.
 */

import { mulberry32 } from "@/conquest/rng";
import { aroundCell, GENTLE, slopeAt } from "./gentleSlopes";
import type { MapPoint } from "./mapDoc";
import {
  hasMetal,
  type LaidMaterials,
  METAL,
  shareOf as shareOfMaterials,
} from "./materialsAt";
import {
  insideKept,
  isAnyAngleRule,
  type KeepRule,
  sidesOf,
} from "./mirrorPlaced";
import { symmetryCopies } from "./placedCopies";
import { type Heights, maxSlopeValue } from "./playability";
import { insideSide, mirroredChanges, shareOf } from "./sculptedEdits";
import { addCells, halved, settle } from "./settle";
import { PER_ELMO, STEP } from "./strokeHeights";
import { isLine, isRing, ringSides, type Symmetry } from "./symmetry";
import { NO_TILE, type SquareOwners, sampleOwner } from "./tileGround";

/*
 * No source gives numbers for what follows. They were chosen by eye on hills made with one
 * stroke of Raise, 128, 300 and 600 elmos in radius, lit low from the side. Heights are in
 * cells.
 */

/** How often it rains on the cells of 16 elmos, and then on those of 8. With 10 of the
 *  second and a CUT of 0.1 it looks alike and takes half as long again. */
const VALLEY_ROUNDS = 8;
const GULLY_ROUNDS = 6;
/** The square root of the cells that must drain through one of 16 elmos before a valley
 *  starts. With 0 the valleys flatten a hill of 128 before it can get gullies. */
const VALLEY_HEAD = 3;
/** How high the small and the wide bumps are that the water runs round. With wide ones of 2
 *  the gullies of a big hill run side by side and few of them join. */
const SMALL_BUMPS = 0.35;
const WIDE_BUMPS = 3;
/** How much the water of one cell carries down a slope of 45 degrees. With 0.05 the soil is
 *  set down half way, and buries the gullies there. */
const CAPACITY = 1;
/** How deep that water cuts in a round. */
const CUT = 0.17;
/** The most of the way down to the next cell that a round cuts. */
const MOST_CUT = 0.3;
/** The share of the soil it cannot carry that water sets down in a cell, and the most. With
 *  0.25 the foot of a hill is lumpy. */
const SET_DOWN = 0.35;
const MOST_SET_DOWN = 0.15;
/** How fast soil creeps down any slope. From 0.04 on it fills the gullies in again. */
const CREEP = 0.015;
/** The slope past which soil slides, which is 58 degrees, and how fast. */
const HOLDS = 1.6;
const SLIDE = 0.12;

const SEED = 7425;
/** The bumps repeat after so many cells. A power of two. */
const NOISE_SIDE = 512;

/** Bumps that the water runs round, or the gullies of an even slope would be ruled lines. */
function bumps(): Float32Array {
  const side = NOISE_SIDE;
  const mask = side - 1;
  const soften = (from: Float32Array) => {
    const next = new Float32Array(from.length);
    for (let z = 0; z < side; z++)
      for (let x = 0; x < side; x++) {
        const row = z * side;
        const north = ((z - 1) & mask) * side;
        const south = ((z + 1) & mask) * side;
        const west = (x - 1) & mask;
        const east = (x + 1) & mask;
        next[row + x] =
          (4 * from[row + x] +
            2 *
              (from[north + x] +
                from[south + x] +
                from[row + west] +
                from[row + east]) +
            from[north + west] +
            from[north + east] +
            from[south + west] +
            from[south + east]) /
          16;
      }
    return next;
  };
  const random = mulberry32(SEED);
  let small = new Float32Array(side * side);
  for (let at = 0; at < small.length; at++) small[at] = random() * 2 - 1;
  small = soften(small);
  let wide = small;
  for (let n = 0; n < 5; n++) wide = soften(wide);
  return small.map((value, at) => SMALL_BUMPS * value + WIDE_BUMPS * wide[at]);
}

/** The side of the blocks that are left out where nothing slopes. */
const BLOCK = 8;
const BUCKETS = 1 << 18;

/** Heights in cells, so that a rise of 1 from a cell to the next is a slope of 45 degrees. */
interface Ground {
  heights: Float32Array;
  width: number;
  height: number;
  /** 1 for a cell that does not move. */
  still: Uint8Array;
  /** What is added to the bumps by the water, in cells. Null for nothing. */
  hump: ((x: number, z: number) => number) | null;
}

/** The blocks that slope and can move, and those beside them, which soil can run onto. */
function sloping({ heights, width, height, still }: Ground): number[] {
  const across = Math.ceil(width / BLOCK);
  const down = Math.ceil(height / BLOCK);
  const slopes = new Uint8Array(across * down);
  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      const west = column * BLOCK;
      const north = row * BLOCK;
      const first = heights[north * width + west];
      const south = Math.min(height, north + BLOCK + 1);
      const east = Math.min(width, west + BLOCK + 1);
      let slopesHere = false;
      let moves = false;
      search: for (let z = north; z < south; z++)
        for (let x = west; x < east; x++) {
          const at = z * width + x;
          if (heights[at] !== first) slopesHere = true;
          if (!still[at]) moves = true;
          if (!slopesHere || !moves) continue;
          slopes[row * across + column] = 1;
          break search;
        }
    }
  const blocks: number[] = [];
  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      let any = false;
      for (let z = Math.max(0, row - 1); z <= Math.min(down - 1, row + 1); z++)
        for (
          let x = Math.max(0, column - 1);
          x <= Math.min(across - 1, column + 1);
          x++
        )
          if (slopes[z * across + x]) any = true;
      if (any) blocks.push(row * across + column);
    }
  return blocks;
}

/** Each sample on the edge of a map, with the one inside it. */
function edgesOf(width: number, height: number): [number, number][] {
  const inside = (at: number, count: number) =>
    Math.min(count - 2, Math.max(1, at));
  const pairs: [number, number][] = [];
  const add = (x: number, z: number) =>
    pairs.push([z * width + x, inside(z, height) * width + inside(x, width)]);
  for (let x = 0; x < width; x++) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let z = 1; z < height - 1; z++) {
    add(0, z);
    add(width - 1, z);
  }
  return pairs;
}

/** Wears `ground` down in place. Water cuts once the square root of the cells that drain
 *  through one is past `head`. */
function wear(ground: Ground, noise: Float32Array, rounds: number, head = 0) {
  const { heights, width, height, still, hump } = ground;
  const count = heights.length;
  const across = Math.ceil(width / BLOCK);
  const flow = new Float32Array(count);
  const load = new Float32Array(count);
  const change = new Float32Array(count);
  /** How high the bumps are that the water runs round, but the soil does not see. */
  const bump = new Float32Array(count);
  for (let at = 0; at < count; at++) {
    const x = at % width;
    const z = (at - x) / width;
    const side = NOISE_SIDE - 1;
    bump[at] = noise[(z & side) * NOISE_SIDE + (x & side)];
    if (hump) bump[at] += hump(x, z);
  }
  const starts = new Uint32Array(BUCKETS + 1);
  const steps = [-1, 1, -width, width];
  steps.push(-width - 1, width + 1, -width + 1, width - 1);
  const shares = new Float64Array(8);
  // Water runs off the edge, which has nothing beyond it to be worn by. It goes with the
  // ground inside it, or it would be left as a wall.
  const edges = edgesOf(width, height).filter(([edge]) => !still[edge]);
  const insides = edges.map(([, inside]) => heights[inside]);

  for (let round = 0; round < rounds; round++) {
    const blocks = sloping(ground);
    /** Each row of the cells of the blocks that are not on the edge of the map. */
    const eachRow = (each: (from: number, to: number) => void) => {
      for (const block of blocks) {
        const column = block % across;
        const west = column * BLOCK;
        const north = ((block - column) / across) * BLOCK;
        const from = Math.max(1, west);
        const to = Math.min(width - 1, west + BLOCK);
        const last = Math.min(height - 1, north + BLOCK);
        for (let z = Math.max(1, north); z < last; z++)
          each(z * width + from, z * width + to);
      }
    };
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    let cells = 0;
    eachRow((from, to) => {
      for (let at = from; at < to; at++) {
        const level = heights[at] + bump[at];
        if (level < low) low = level;
        if (level > high) high = level;
        flow[at] = 1;
        load[at] = 0;
        cells++;
      }
    });
    if (cells === 0) return;
    // From the highest to the lowest, by how high they are to within a bucket.
    const scale = (BUCKETS - 1) / Math.max(1e-6, high - low);
    const bucketOf = (at: number) =>
      Math.min(
        BUCKETS - 1,
        Math.max(0, Math.floor((high - heights[at] - bump[at]) * scale)),
      );
    starts.fill(0);
    eachRow((from, to) => {
      for (let at = from; at < to; at++) starts[bucketOf(at) + 1]++;
    });
    for (let n = 0; n < BUCKETS; n++) starts[n + 1] += starts[n];
    const order = new Uint32Array(cells);
    eachRow((from, to) => {
      for (let at = from; at < to; at++) order[starts[bucketOf(at)]++] = at;
    });
    for (let n = 0; n < cells; n++) {
      const at = order[n];
      // What reaches the water or a tile is gone.
      if (still[at]) continue;
      const own = heights[at];
      const level = own + bump[at];
      let sum = 0;
      let slope = 0;
      let drop = 0;
      for (let way = 0; way < 8; way++) {
        const to = at + steps[way];
        const far = way < 4 ? 1 : Math.SQRT1_2;
        const fall = own - heights[to];
        if (fall * far > slope) {
          slope = fall * far;
          drop = fall;
        }
        const run = (level - heights[to] - bump[to]) * far;
        shares[way] = run > 0 ? run * run * run : 0;
        sum += shares[way];
      }
      const water = flow[at];
      const carried = load[at];
      const room = CAPACITY * water * slope - carried;
      let by =
        room < 0
          ? Math.min(-room * SET_DOWN, MOST_SET_DOWN)
          : -Math.min(
              room * 0.5,
              drop * MOST_CUT,
              CUT * Math.max(0, Math.sqrt(water) - head) * slope,
            );
      if (sum === 0) by = Math.min(carried, MOST_SET_DOWN);
      change[at] = by;
      if (sum === 0) continue;
      const left = carried - by;
      for (let way = 0; way < 8; way++) {
        if (shares[way] === 0) continue;
        const to = at + steps[way];
        flow[to] += (water * shares[way]) / sum;
        load[to] += (left * shares[way]) / sum;
      }
    }
    eachRow((from, to) => {
      for (let at = from; at < to; at++) {
        heights[at] += change[at];
        change[at] = 0;
      }
    });
    // Soil creeps down every slope, and slides down one that is too steep to hold it.
    eachRow((from, to) => {
      for (let at = from; at < to; at++)
        for (let way = 1; way < 8; way += 2) {
          const next = at + steps[way];
          const slope =
            (heights[at] - heights[next]) * (way < 4 ? 1 : Math.SQRT1_2);
          if (slope === 0) continue;
          const over = Math.abs(slope) - HOLDS;
          let by = slope * CREEP;
          if (over > 0) by += (slope > 0 ? over : -over) * SLIDE;
          change[at] -= by;
          change[next] += by;
        }
    });
    eachRow((from, to) => {
      for (let at = from; at < to; at++) {
        if (!still[at]) heights[at] += change[at];
        change[at] = 0;
      }
    });
    edges.forEach(([edge, inside], n) => {
      heights[edge] += heights[inside] - insides[n];
      insides[n] = heights[inside];
    });
  }
}

/** How far from ground that is held still the moves are whole again, in elmos. */
const FADE = 64;
/** How far a bank reaches from the water, in elmos. On a bank as short and even as that of a
 *  lake made with one stroke, the grooves came out side by side, 80 elmos apart. */
const BANK = 400;
/** How far apart the humps are that lead the water of a bank together, in samples, and how
 *  high they are in cells. With 3 the grooves stay nearly even. */
const HUMP = 5;
const HUMP_HEIGHT = 6;
/** How much less a bank wears by the water. The strip where it does is wide in one place and
 *  narrow in the next, so that only some grooves reach the shore. */
const CALM = 0.8;
/** How wide the join is where a side meets its copy, in elmos to each way. */
const JOIN = 96;
/** What it is kept to, 22 degrees, so that rounding to a word does not take it past. */
const KEPT_TO = maxSlopeValue(22 / 1.5);

export interface WeatherJob {
  /** The ground with what was sculpted, without ramps and paths. */
  heights: Heights;
  /** Which squares show a tile, or null without tiles. */
  tiles: SquareOwners | null;
  /** What the moves of one side are copied by. */
  symmetry: Symmetry;
  /** What the ground is made of. Left out where none of it is metal. */
  materials?: LaidMaterials;
}

export interface Weathered {
  /** How far each height moves, in 1/64 of an elmo. */
  moves: Int32Array;
  /** Whether there is land and all of it is metal or tiles, so that nothing can move. */
  isHeld: boolean;
}

/** Answers whether a sample is at the water or under it. */
const wetIn =
  ({ words, minHeight: low, maxHeight: high }: Heights) =>
  (at: number) =>
    low + (words[at] / 65535) * (high - low) <= 0;

/** 1 for each sample on a square that shows a tile, and for each above the water where at least
 *  half of the ground is metal. Null without any. */
function solidSamples({
  heights,
  tiles,
  materials,
}: WeatherJob): Uint8Array | null {
  const shareAt =
    materials && hasMetal(materials)
      ? shareOfMaterials({ ...materials, heights, tiles }, METAL)
      : null;
  if (!tiles && !shareAt) return null;
  const { width, height } = heights;
  const isWet = wetIn(heights);
  const solid = new Uint8Array(width * height);
  let any = false;
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++) {
      const at = z * width + x;
      const isTiled = tiles !== null && sampleOwner(tiles, x, z) !== NO_TILE;
      const isMetal = () =>
        shareAt !== null && !isWet(at) && shareAt(x * STEP, z * STEP) >= 0.5;
      if (!isTiled && !isMetal()) continue;
      solid[at] = 1;
      any = true;
    }
  return any ? solid : null;
}

/** 1 for each sample that is held: at the water or under it, beside such a one, or `solid`. */
function heldSamples(heights: Heights, solid: Uint8Array | null): Uint8Array {
  const { words, width, height, minHeight } = heights;
  const held = solid?.slice() ?? new Uint8Array(words.length);
  if (minHeight > 0) return held;
  const isWet = wetIn(heights);
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++) {
      if (!isWet(z * width + x)) continue;
      for (let row = Math.max(0, z - 1); row <= z + 1 && row < height; row++)
        for (let to = Math.max(0, x - 1); to <= x + 1 && to < width; to++)
          held[row * width + to] = 1;
    }
  return held;
}

/** Whether there is land and all of it is `solid`. */
function isAllHeld(heights: Heights, solid: Uint8Array): boolean {
  const isWet = wetIn(heights);
  let any = false;
  for (let at = 0; at < solid.length; at++) {
    if (isWet(at)) continue;
    if (!solid[at]) return false;
    any = true;
  }
  return any;
}

/** How far each sample is from the marked ones, in thirds of a step and `reach` elmos at
 *  most. */
function distanceFrom(
  marked: Uint8Array,
  width: number,
  height: number,
  reach: number,
): Uint8Array {
  // Three for a step along a side and four for one across a corner.
  const away = new Uint8Array(marked.length).fill((3 * reach) / STEP);
  const near = (at: number, x: number, row: number, along: number) => {
    let least = marked[at] ? 0 : away[at];
    if (x > 0) least = Math.min(least, away[at + row - 1] + 4);
    if (x < width - 1) least = Math.min(least, away[at + row + 1] + 4);
    least = Math.min(least, away[at + row] + 3);
    const beside = x + along;
    if (beside >= 0 && beside < width)
      least = Math.min(least, away[at + along] + 3);
    away[at] = least;
  };
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++)
      near(z * width + x, x, z > 0 ? -width : 0, -1);
  for (let z = height - 1; z >= 0; z--)
    for (let x = width - 1; x >= 0; x--)
      near(z * width + x, x, z < height - 1 ? width : 0, 1);
  return away;
}

/** From 0 to 1, level at both ends. */
const eased = (share: number) => {
  const t = Math.min(1, Math.max(0, share));
  return t * t * (3 - 2 * t);
};

/** What sets the banks of water apart from other slopes. */
interface Banks {
  /** How far a sample is from the water, from 0 to 1 at {@link BANK}. */
  away: (at: number) => number;
  /** A hump of the ground as the water sees it, from about -1 to 1. */
  humpAt: (x: number, z: number) => number;
}

/** Null on a map without water. */
function banksOf(
  { words, width, height, minHeight: low, maxHeight: high }: Heights,
  noise: Float32Array,
): Banks | null {
  if (low > 0) return null;
  const wet = new Uint8Array(words.length);
  let any = false;
  for (let at = 0; at < wet.length; at++)
    if (low + (words[at] / 65535) * (high - low) <= 0) {
      wet[at] = 1;
      any = true;
    }
  if (!any) return null;
  const away = distanceFrom(wet, width, height, BANK);
  const side = NOISE_SIDE - 1;
  const bumpAt = (x: number, z: number) =>
    noise[(z & side) * NOISE_SIDE + (x & side)];
  const humpAt = (x: number, z: number) => {
    const [u, v] = [x / HUMP, z / HUMP];
    const [west, north] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [eased(u - west), eased(v - north)];
    const top = bumpAt(west, north) * (1 - a) + bumpAt(west + 1, north) * a;
    const below =
      bumpAt(west, north + 1) * (1 - a) + bumpAt(west + 1, north + 1) * a;
    return 2 * (top * (1 - b) + below * b);
  };
  const most = (3 * BANK) / STEP;
  return {
    away: (at) => away[at] / most,
    humpAt,
  };
}

/** How far a place is inside the side that is kept, in elmos. */
export const insideRule = (rule: KeepRule): ((p: MapPoint) => number) =>
  isAnyAngleRule(rule)
    ? insideKept(rule)
    : ({ x, z }) =>
        insideSide(rule, x - rule.worldWidth / 2, z - rule.worldHeight / 2);

/** The rules that each keep one of the sides of a symmetry. */
export const keepRules = (
  symmetry: Exclude<Symmetry, "none">,
  world: { worldWidth: number; worldHeight: number },
): KeepRule[] =>
  isRing(symmetry)
    ? Array.from({ length: ringSides(symmetry) ?? 0 }, (_, slice) => ({
        ...{ symmetry, slice, ...world },
      }))
    : isLine(symmetry)
      ? [
          { symmetry, side: 0, ...world },
          { symmetry, side: 1, ...world },
        ]
      : sidesOf(symmetry).map((keep) => ({ symmetry, keep, ...world }));

/** The rule that keeps the side whose ground moves most, so that a hill on one side alone is
 *  weathered on whichever that is. Null without a symmetry. */
function mostMoved(
  moves: Int32Array,
  { width, height }: Heights,
  symmetry: Symmetry,
): KeepRule | null {
  if (symmetry === "none") return null;
  const rules = keepRules(symmetry, {
    worldWidth: (width - 1) * STEP,
    worldHeight: (height - 1) * STEP,
  });
  let most = -1;
  let best = rules[0];
  for (const rule of rules) {
    const far = insideRule(rule);
    let sum = 0;
    // Every fourth sample tells the sides apart.
    for (let z = 0; z < height; z += 4)
      for (let x = 0; x < width; x += 4) {
        const move = moves[z * width + x];
        if (move !== 0 && far({ x: x * STEP, z: z * STEP }) > 0)
          sum += Math.abs(move);
      }
    if (sum > most) [most, best] = [sum, rule];
  }
  return best;
}

/** The moves of one side on every side. Both sides of a join take part in it, or its two
 *  halves would meet in a crease. */
function onEverySide(
  moves: Int32Array,
  map: Heights,
  rule: KeepRule,
): Int32Array {
  if (isAnyAngleRule(rule)) return mirroredChanges(moves, map, rule, JOIN);
  const { width, height } = map;
  const { worldWidth, worldHeight, symmetry } = rule;
  const placeOf = ({ x, z }: MapPoint) => (z / STEP) * width + x / STEP;
  // Each copy takes the samples onto themselves, so its place goes up evenly.
  const copies = symmetryCopies(symmetry, worldWidth, worldHeight).map(
    (copy) => {
      const first = placeOf(copy.at({ x: 0, z: 0 }));
      return {
        first,
        across: placeOf(copy.at({ x: STEP, z: 0 })) - first,
        down: placeOf(copy.at({ x: 0, z: STEP })) - first,
      };
    },
  );
  const far = insideRule(rule);
  const shareAt = (at: number) => {
    const x = at % width;
    return shareOf(far({ x: x * STEP, z: ((at - x) / width) * STEP }), JOIN);
  };
  const next = new Int32Array(moves.length);
  const places = new Array<number>(copies.length + 1);
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++) {
      const at = z * width + x;
      places[0] = at;
      let isFirst = true;
      let any = moves[at] !== 0;
      for (let n = 0; n < copies.length; n++) {
        const { first, across, down } = copies[n];
        const place = first + x * across + z * down;
        if (place < at) {
          isFirst = false;
          break;
        }
        places[n + 1] = place;
        if (moves[place] !== 0) any = true;
      }
      if (!isFirst || !any) continue;
      let sum = 0;
      let total = 0;
      for (const place of places) {
        const share = shareAt(place);
        sum += share * moves[place];
        total += share;
      }
      const move = total > 0 ? Math.round(sum / total) : 0;
      for (const place of places) next[place] = move;
    }
  return next;
}

/** No share of it that counts is rounded away. */
const MARK = 1 << 20;

/** The held samples, and those that `rule` gives the moves of solid ones. Those have none to
 *  give, so the moves round such a copy would end at a wall. */
function withSolidCopies(
  held: Uint8Array,
  solid: Uint8Array,
  map: Heights,
  rule: KeepRule,
): Uint8Array {
  const marks = onEverySide(
    Int32Array.from(solid, (is) => is * MARK),
    map,
    rule,
  );
  return held.map((is, at) => (marks[at] !== 0 ? 1 : is));
}

/** More than the order of a sum can change a slope. */
const SAME = 1e-9;

/** A square this steep is a cliff: 50 degrees. */
const CLIFF = maxSlopeValue(50 / 1.5);
/** A rim is this level, 15 degrees, and a cliff starts within so many samples of it. The top
 *  of a round hill gets steep more slowly. */
const RIM = maxSlopeValue(10);
const RIM_NEAR = 4;

/** Marks the rim of each cliff in `still`, or the flat top of a mesa would be worn down to a
 *  cone from there. */
function holdRims(before: Float32Array, still: Uint8Array, map: Heights) {
  const { width, height } = map;
  const steepest = (at: number) =>
    Math.max(
      slopeAt(before, at, width, false),
      slopeAt(before, at, width, true),
    );
  for (let z = 1; z < height - 1; z += 2)
    for (let x = 1; x < width - 1; x += 2) {
      const cliff = z * width + x;
      if (steepest(cliff) < CLIFF) continue;
      for (let row = z - RIM_NEAR; row <= z + RIM_NEAR; row += 2)
        for (let to = x - RIM_NEAR; to <= x + RIM_NEAR; to += 2) {
          if (row < 1 || to < 1 || row > height - 2 || to > width - 2) continue;
          const top = row * width + to;
          if (before[top] <= before[cliff] || steepest(top) > RIM) continue;
          for (let north = -width; north <= width; north += width)
            still.fill(1, top + north - 1, top + north + 2);
        }
    }
}

/** How much gentle ground may rise, in elmos to an elmo, where it did not rise more before.
 *  That is 19 degrees, because what gullies come to in a square is more than along a side. */
const GENTLE_RISE = 0.34;
/** The same for any other ground, by how much it rose. It goes up fast from the limit, or the
 *  gullies would start at a line round the hill. */
const steepRise = (was: number) =>
  Math.max(GENTLE_RISE + 3 * Math.max(0, was - 0.414), was);

/** Wears ground down where it came to stand too high above that beside it, as the top of a
 *  hill does when its sides are cut. */
function shave(
  before: Float32Array,
  after: Float32Array,
  still: Uint8Array,
  { width, height }: Heights,
) {
  /** Which of the ways from a sample are on gentle ground: 1 for east and 2 for south. */
  const gentle = new Uint8Array(before.length);
  for (let z = 1; z < height - 1; z += 2)
    for (let x = 1; x < width - 1; x += 2) {
      const middle = z * width + x;
      if (
        slopeAt(before, middle, width, false) > GENTLE &&
        slopeAt(before, middle, width, true) > GENTLE
      )
        continue;
      for (let row = -1; row <= 1; row++)
        for (let to = -1; to <= 1; to++)
          gentle[middle + row * width + to] |=
            (to < 1 ? 1 : 0) | (row < 1 ? 2 : 0);
    }
  /** The lower of the two on both sides of a sample. */
  const lower = (heights: Float32Array, at: number, step: number) =>
    Math.min(heights[at - step], heights[at + step]);
  /** The same of those that are on gentle ground with it. */
  const gentler = (
    heights: Float32Array,
    at: number,
    step: number,
    way: number,
  ) =>
    Math.min(
      gentle[at] & way ? heights[at + step] : Number.POSITIVE_INFINITY,
      gentle[at - step] & way ? heights[at - step] : Number.POSITIVE_INFINITY,
    );
  /** How much a sample rises from `x` along the map and `z` down it, in elmos. */
  const riseOf = (own: number, x: number, z: number) => {
    const across = Math.max(0, own - x);
    const down = Math.max(0, own - z);
    return Math.sqrt(across * across + down * down);
  };
  /** How high it may stand to rise by that. */
  const highest = (x: number, z: number, rise: number) => {
    const apart = Math.abs(x - z);
    return apart < rise
      ? (x + z + Math.sqrt(2 * rise * rise - apart * apart)) / 2
      : Math.min(x, z) + rise;
  };
  const sweep = (from: number, to: number, by: 1 | -1) => {
    let any = false;
    for (let at = from; at !== to; at += by) {
      const x = lower(after, at, 1);
      const z = lower(after, at, width);
      const own = after[at];
      // Most samples stand no higher than any may.
      if (own <= Math.min(x, z) + GENTLE_RISE * STEP * Math.SQRT1_2) continue;
      const column = at % width;
      if (still[at] || column === 0 || column === width - 1) continue;
      const first = before[at];
      const was = riseOf(first, lower(before, at, 1), lower(before, at, width));
      let most = highest(x, z, steepRise(was / STEP) * STEP);
      const gentleX = gentler(after, at, 1, 1);
      const gentleZ = gentler(after, at, width, 2);
      if (Math.min(gentleX, gentleZ) < Number.POSITIVE_INFINITY) {
        const rose = riseOf(
          first,
          gentler(before, at, 1, 1),
          gentler(before, at, width, 2),
        );
        const rise = Math.max(GENTLE_RISE * STEP, rose);
        most = Math.min(most, highest(gentleX, gentleZ, rise));
      }
      if (most < own - 1e-3) {
        after[at] = most;
        any = true;
      }
    }
    return any;
  };
  const last = width * (height - 1);
  // Two each way reach nearly all, and what is left is little.
  for (let turn = 0; turn < 6; turn++) {
    const down = sweep(width, last, 1);
    const up = sweep(last - 1, width - 1, -1);
    if (!down && !up) return;
  }
}

/** So often what is still too steep is eased, before its moves are halved until it is not. A
 *  hill took 15 turns and a long ridge 205, with a few hundred squares or fewer in each. */
const EASED = 1000;

/** Takes back what made gentle ground too steep, in place. */
function keepGentle(
  before: Float32Array,
  moves: Int32Array,
  held: Uint8Array,
  { width, height }: Heights,
) {
  const after = new Float32Array(before.length);
  for (let at = 0; at < after.length; at++)
    after[at] = before[at] + moves[at] / PER_ELMO;
  /** The middles of the cells to look at. */
  let look: number[] | null = null;
  /** What a turn adds to the moves, and how many squares do. */
  const added = new Map<number, { sum: number; count: number }>();
  for (let turn = 0; ; turn++) {
    const steep: number[] = [];
    /** How far each is over its limit. */
    const overs: number[] = [];
    const overAt = (at: number, mirrored: boolean) => {
      const slope = slopeAt(after, at, width, mirrored);
      if (slope <= KEPT_TO + SAME) return 1;
      const was = slopeAt(before, at, width, mirrored);
      if (was > GENTLE + SAME || slope <= was + SAME) return 1;
      return slope / Math.max(KEPT_TO, was);
    };
    const check = (at: number) => {
      const over = Math.max(overAt(at, false), overAt(at, true));
      if (over === 1) return;
      steep.push(at);
      overs.push(over);
    };
    if (look) for (const at of look) check(at);
    else
      for (let z = 1; z < height - 1; z += 2)
        for (let x = 1; x < width - 1; x += 2) check(z * width + x);
    if (steep.length === 0) return;
    steep.forEach((middle, n) => {
      const square: number[] = [];
      for (let row = -width; row <= width; row += width)
        for (let along = -1; along <= 1; along++)
          square.push(middle + row + along);
      const mean = square.reduce((sum, at) => sum + after[at], 0) / 9;
      // A slope goes up by the square of the rise. A little more, so that it ends.
      const by = 1 - 0.98 / Math.sqrt(overs[n]);
      for (const at of square) {
        const ease = (mean - after[at]) * by * PER_ELMO;
        const own = added.get(at);
        if (own) {
          own.sum += ease;
          own.count++;
        } else added.set(at, { sum: ease, count: 1 });
      }
    });
    for (const [at, { sum, count }] of added) {
      const eased = moves[at] + Math.round(sum / count);
      moves[at] = held[at]
        ? 0
        : turn < EASED
          ? eased
          : Math.trunc(moves[at] / 2);
      after[at] = before[at] + moves[at] / PER_ELMO;
    }
    added.clear();
    look = aroundCell(steep, width, height);
  }
}

/** How far the valleys moved each cell of 8 elmos, added to `heights`, in those cells. */
function addValleys(
  heights: Float32Array,
  still: Uint8Array,
  { width, height }: Heights,
  noise: Float32Array,
  hump: Ground["hump"],
) {
  const ground = halved(heights, width, height);
  const { heights: cells, width: across } = ground;
  const stillCells = new Uint8Array(cells.length);
  for (let at = 0; at < cells.length; at++) {
    // Such a cell is twice as wide.
    cells[at] /= 2;
    const x = at % across;
    stillCells[at] = still[2 * ((at - x) / across) * width + 2 * x];
  }
  const before = cells.slice();
  wear(
    {
      ...{ ...ground, still: stillCells },
      hump: hump && ((x, z) => hump(2 * x, 2 * z) / 2),
    },
    noise,
    VALLEY_ROUNDS,
    VALLEY_HEAD,
  );
  for (let at = 0; at < cells.length; at++)
    cells[at] = 2 * (cells[at] - before[at]);
  addCells(heights, cells, { width, height });
}

/** How far weathering moves each height of the map, in 1/64 of an elmo. */
export const weathered = (job: WeatherJob): Int32Array => weather(job).moves;

/** The same, with whether anything could move. */
export function weather(job: WeatherJob): Weathered {
  const { heights: map, symmetry } = job;
  const { words, width, height, minHeight: low, maxHeight: high } = map;
  const moves = new Int32Array(words.length);
  if (high <= low || width < 3 || height < 3) return { moves, isHeld: false };
  const heightOf = (word: number) => low + (word / 65535) * (high - low);
  const solid = solidSamples(job);
  if (solid && isAllHeld(map, solid)) return { moves, isHeld: true };
  const held = heldSamples(map, solid);
  const before = Float32Array.from(words, heightOf);
  {
    const noise = bumps();
    const cells = before.map((value) => value / STEP);
    const still = held.slice();
    holdRims(before, still, map);
    const banks = banksOf(map, noise);
    const hump =
      banks &&
      ((x: number, z: number) => {
        const near = 1 - eased(banks.away(z * width + x));
        return near > 0 ? HUMP_HEIGHT * near * banks.humpAt(x, z) : 0;
      });
    addValleys(cells, still, map, noise, hump);
    const ground = { heights: cells, width, height, still, hump };
    wear(ground, noise, GULLY_ROUNDS, 0);
    for (let at = 0; at < cells.length; at++) cells[at] *= STEP;
    shave(before, cells, still, map);
    settle(before, cells, still, map);
    for (let at = 0; at < moves.length; at++) {
      let move = (cells[at] - before[at]) * PER_ELMO;
      if (banks && move !== 0) {
        const x = at % width;
        const wide = 0.45 + 0.55 * banks.humpAt(x, (at - x) / width);
        move *= 1 - CALM * (1 - eased(banks.away(at) / Math.max(0.01, wide)));
      }
      moves[at] = Math.round(move);
    }
    for (const [edge, inside] of edgesOf(width, height))
      if (!held[edge]) moves[edge] = moves[inside];
  }
  const rule = mostMoved(moves, map, symmetry);
  const made = rule ? onEverySide(moves, map, rule) : moves;
  const stays = solid && rule ? withSolidCopies(held, solid, map, rule) : held;
  const away = distanceFrom(stays, width, height, FADE);
  const fades = Float32Array.from({ length: (3 * FADE) / STEP + 1 }, (_, n) =>
    eased((n * STEP) / (3 * FADE)),
  );
  // The lowest that land can be without the waterline moving.
  const shore =
    low > 0 ? low : heightOf(Math.floor((-low / (high - low)) * 65535) + 1);
  for (let at = 0; at < made.length; at++) {
    if (made[at] === 0) continue;
    const move = Math.round(made[at] * fades[away[at]]);
    const least = Math.ceil((shore - before[at]) * PER_ELMO);
    const most = Math.floor((high - before[at]) * PER_ELMO);
    made[at] = Math.min(Math.max(0, most), Math.max(Math.min(0, least), move));
  }
  keepGentle(before, made, stays, map);
  return { moves: made, isHeld: false };
}
