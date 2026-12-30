/**
 * Ramps between the decks of a map (issue #7467), so that units get from each to the others.
 *
 * A ramp goes straight up a wall, in front of it, cut into the deck above it or partly both.
 * Each place where one fits joins two parts of the map that a unit cannot drive between, and
 * the best of them are taken until no two parts are left that one can join. So a deck that is
 * too high for a ramp from the ground can be reached by way of a lower one.
 */

import { CORNERS, type DeckCells } from "./deckOutlines";
import { layLandforms } from "./landforms";
import type { Landform, LandformPoint, MapPoint, Ramp } from "./mapDoc";
import { symmetryCopies } from "./placedCopies";
import {
  areas,
  type Heights,
  heightsOf,
  maxSlopeValue,
  slopeMap,
} from "./playability";
import { STEP } from "./strokeHeights";
import type { Symmetry } from "./symmetry";

/** The side of a deck cell in elmos. */
const CELL = 128;
/** The side of a cell of the engine's slope map. */
const SLOPE_CELL = 2 * STEP;

/** How wide a ramp is, how much flat ground is past its top and its foot, how far apart places
 *  for it are tried, how much straight wall there is to each side of it in steps of
 *  {@link SIDES}, and whether it can be cut into the deck. Each is for decks that those before it
 *  cannot reach. Closer to a corner a ramp would cut that. In a slot the largest units get stuck. */
const SIZES = [
  { width: 192, landing: 128, tried: 64, room: 2, isCut: false },
  { width: 192, landing: 128, tried: 64, room: 1, isCut: false },
  { width: 160, landing: 96, tried: 32, room: 1, isCut: false },
  { width: 192, landing: 128, tried: 64, room: 1, isCut: true },
  { width: 160, landing: 96, tried: 32, room: 1, isCut: true },
];
type Size = (typeof SIZES)[number];
/** This far past the end of a ramp a wide unit stands clear of it. */
const PAST = 48;
/** What stays free between a ramp and another, and a start or a metal spot. */
const APART = 64;
/** Room beside a ramp counts in steps of this. */
const SIDES = 64;
/** A unit is taken to be so many slope cells wide to each side of its middle, and one more. */
const HALF_UNIT = 2;
/** A deck of so many cells gets a second way up, this far from the first in elmos. */
const WIDE_DECK = 36;
const SECOND_APART = 640;
/** What may not go where: a ramp, or its landings neither. */
const NO_RAMP = 1;
const NOTHING = 2;

/** One ramp, without its copies. */
export type DeckRamp = Pick<Ramp, "from" | "to" | "width" | "bank">;

export interface RampJob {
  cells: DeckCells;
  /** Which cells are of other ground. */
  held: Uint8Array;
  /** Which are of it in part too. */
  still: Uint8Array;
  heightOf: (level: number) => number;
  /** The ground as decks, without ramps and paths. */
  ground: Heights;
  /** The ramps and paths that are there. */
  landforms: readonly Landform[];
  /** The starts and the metal spots, with those of every side. */
  places: readonly MapPoint[];
  symmetry: Symmetry;
  /** The steepest that the slowest tank climbs, in degrees. */
  climb: number;
  /** What the sides of a ramp fall for each elmo, as the walls of the decks do. */
  bank: number;
  /** Whether ramps are wanted. Without them only the decks that are cut off are counted. */
  add: boolean;
  /** More than rounding can change a height, in elmos. */
  same: number;
}

/** A place where a ramp fits. */
interface Choice {
  ramp: DeckRamp;
  isSlanted: boolean;
  length: number;
  /** How far its top is into the deck. */
  into: number;
  /** How far it is from the middle of the map, for two that are alike in all else. */
  far: number;
}

/** The parts of a map that a wide unit can drive about in, by the slope cell. -1 for none. */
function partsOf(ground: Heights, climb: number) {
  const { slope, top, cellsX, cellsZ } = slopeMap(ground);
  // The slope map has its limit in degrees of two thirds.
  // Half a degree is for rounding.
  const limit = maxSlopeValue((climb + 0.5) / 1.5);
  const isFree = slope.map((own, at) => (own <= limit && top[at] >= 0 ? 1 : 0));
  // Narrower by half a unit from each side, along the map and then down it.
  const narrowed = (from: ArrayLike<number>, by: number, count: number) => {
    const next = new Uint8Array(from.length);
    for (let at = 0; at < from.length; at++) {
      const place = by === 1 ? at % cellsX : Math.floor(at / cellsX);
      let is = 1;
      for (let n = -HALF_UNIT; n <= HALF_UNIT && is; n++) {
        const to = place + n;
        if (to >= 0 && to < count && !from[at + n * by]) is = 0;
      }
      next[at] = is;
    }
    return next;
  };
  const wide = narrowed(narrowed(isFree, 1, cellsX), cellsX, cellsZ);
  const { labels } = areas(wide, cellsX, cellsZ);
  const cell = (at: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.floor(at / SLOPE_CELL)));
  return ({ x, z }: MapPoint) =>
    labels[cell(z, cellsZ) * cellsX + cell(x, cellsX)];
}

const withLandforms = (ground: Heights, landforms: readonly Landform[]) => {
  const { width, height, minHeight: low, maxHeight: high } = ground;
  const words = ground.words.slice();
  layLandforms(words, ground, { low, high }, landforms);
  return heightsOf({ words, width, height }, low, high);
};

/** The land cells that are flat, by the deck that they are part of. */
function decksOf({ cells, held }: RampJob): number[][] {
  const { across, low, high } = cells;
  const seen = new Uint8Array(low.length);
  const isDeck = (cell: number) =>
    !held[cell] && low[cell] >= 0 && low[cell] === high[cell];
  const decks: number[][] = [];
  low.forEach((level, first) => {
    if (seen[first] || !isDeck(first)) return;
    const deck = [first];
    seen[first] = 1;
    for (const cell of deck) {
      const x = cell % across;
      const beside = [
        x > 0 ? cell - 1 : -1,
        x < across - 1 ? cell + 1 : -1,
        cell - across,
        cell + across,
      ];
      for (const to of beside) {
        if (to < 0 || to >= low.length || seen[to]) continue;
        if (!isDeck(to) || low[to] !== level) continue;
        seen[to] = 1;
        deck.push(to);
      }
    }
    decks.push(deck);
  });
  return decks;
}

/** The line round a deck, as pieces of two places each. It goes across the cells that are half
 *  on it, also where the other half is a deck that stands on this one. So the lines of the two
 *  lie on each other. */
export function edgeOf(
  deck: readonly number[],
  { across, down, ...cells }: DeckCells,
) {
  const { high, low, corner } = cells;
  const level = high[deck[0]];
  /** The way to the corner of a cell that is on the deck, or null where not just half of it is. */
  const cornerOn = (cell: number) => {
    if (corner[cell] < 0) return null;
    if (high[cell] === level) return CORNERS[corner[cell]];
    return low[cell] === level ? CORNERS[(corner[cell] + 2) % 4] : null;
  };
  /** The cells of the deck, and those that are half on it, which are added on the way. */
  const own = new Set(deck);
  const pieces: MapPoint[] = [];
  const add = (...places: [number, number][]) => {
    for (const [x, z] of places) pieces.push({ x: x * CELL, z: z * CELL });
  };
  for (const cell of own) {
    const [x, z] = [cell % across, Math.floor(cell / across)];
    const half = cornerOn(cell);
    // From corner to corner, past the one that is on the deck.
    if (half && half[0] === half[1]) add([x + 1, z], [x, z + 1]);
    else if (half) add([x, z], [x + 1, z + 1]);
    for (const [toX, toZ] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      // Half a cell has two sides on the deck.
      if (half && toX !== half[0] && toZ !== half[1]) continue;
      const [nextX, nextZ] = [x + toX, z + toZ];
      const isOn = nextX >= 0 && nextZ >= 0 && nextX < across && nextZ < down;
      const next = isOn ? nextZ * across + nextX : -1;
      if (isOn && corner[next] < 0 && own.has(next)) continue;
      const nextHalf = isOn ? cornerOn(next) : null;
      // The half that is on it is on this side.
      if (nextHalf && (nextHalf[0] === -toX || nextHalf[1] === -toZ)) {
        own.add(next);
        continue;
      }
      // Along that side of the cell.
      const [sideX, sideZ] = [x + Math.max(0, toX), z + Math.max(0, toZ)];
      add([sideX, sideZ], [sideX + Math.abs(toZ), sideZ + Math.abs(toX)]);
    }
  }
  return pieces;
}

/** The middle of each piece of wall below a deck, with the way out from it. */
function wallsOf({ cells, held }: RampJob, tried: number) {
  const { across, down, low, high, corner } = cells;
  const walls: { at: MapPoint; way: MapPoint; level: number }[] = [];
  const ways = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  low.forEach((_, cell) => {
    if (held[cell]) return;
    const [x, z] = [cell % across, Math.floor(cell / across)];
    const middle = { x: (x + 0.5) * CELL, z: (z + 0.5) * CELL };
    const add = (at: MapPoint, way: MapPoint, level: number) => {
      // From its middle on into the next one.
      for (let along = 0; along < CELL; along += tried)
        walls.push({
          at: { x: at.x - way.z * along, z: at.z + way.x * along },
          ...{ way, level },
        });
    };
    if (corner[cell] >= 0) {
      const [east, south] = CORNERS[corner[cell]];
      const way = { x: -east * Math.SQRT1_2, z: -south * Math.SQRT1_2 };
      add(middle, way, high[cell]);
      return;
    }
    for (const [toX, toZ] of ways) {
      const [nextX, nextZ] = [x + toX, z + toZ];
      if (nextX < 0 || nextZ < 0 || nextX >= across || nextZ >= down) continue;
      if (low[nextZ * across + nextX] >= low[cell]) continue;
      const at = {
        x: middle.x + (toX * CELL) / 2,
        z: middle.z + (toZ * CELL) / 2,
      };
      add(at, { x: toX, z: toZ }, low[cell]);
    }
  });
  return walls;
}

type HeightAt = (at: MapPoint) => number;
/** The height of the sample nearest to a place, and NaN off the map. */
const heightIn =
  ({ words, width, height, minHeight: low, maxHeight: high }: Heights) =>
  ({ x, z }: MapPoint): number => {
    const [column, row] = [Math.round(x / STEP), Math.round(z / STEP)];
    if (column < 0 || row < 0 || column >= width || row >= height)
      return Number.NaN;
    return low + (words[row * width + column] / 65535) * (high - low);
  };

/** The places on the sides of a ramp where they change the ground, with how high that is. */
function* sidesOf(
  { from, to, width, bank }: DeckRamp,
  heightAt: HeightAt,
): Generator<{ at: MapPoint; own: number }> {
  if (bank === undefined) return;
  const length = apart(from, to);
  const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
  const reach = Math.abs(to.height - from.height) / bank;
  for (let s = 0; s <= length; s += SLOPE_CELL) {
    const height = from.height + ((to.height - from.height) * s) / length;
    for (let past = STEP; past < reach; past += SLOPE_CELL)
      for (const way of [-1, 1]) {
        const a = way * (width / 2 + past);
        const at = { x: from.x + ux * s - uz * a, z: from.z + uz * s + ux * a };
        const own = heightAt(at);
        if (Math.abs(own - height) > past * bank) yield { at, own };
      }
  }
}

/** The ground that no ramp may touch, by the slope cell. */
function takenBy(job: RampJob, heightAt: HeightAt) {
  const { ground, still, cells, places, landforms } = job;
  const across = (ground.width - 1) / 2;
  const down = (ground.height - 1) / 2;
  /** 0, {@link NO_RAMP} or {@link NOTHING}. */
  const taken = new Uint8Array(across * down);
  const perCell = CELL / SLOPE_CELL;
  for (let at = 0; at < taken.length; at++) {
    const x = Math.floor((at % across) / perCell);
    const z = Math.floor(Math.floor(at / across) / perCell);
    taken[at] = still[z * cells.across + x] ? NO_RAMP : 0;
  }
  const cellOf = ({ x, z }: MapPoint) => {
    const [column, row] = [
      Math.floor(x / SLOPE_CELL),
      Math.floor(z / SLOPE_CELL),
    ];
    return column < 0 || row < 0 || column >= across || row >= down
      ? -1
      : row * across + column;
  };
  /** Takes the ground so near to a line. */
  const takeLine = (from: MapPoint, to: MapPoint, near: number, by: number) => {
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const steps = Math.max(1, Math.ceil(length / SLOPE_CELL));
    for (let n = 0; n <= steps; n++) {
      const x = from.x + ((to.x - from.x) * n) / steps;
      const z = from.z + ((to.z - from.z) * n) / steps;
      for (let dz = -near; dz <= near; dz += SLOPE_CELL)
        for (let dx = -near; dx <= near; dx += SLOPE_CELL) {
          const cell = cellOf({ x: x + dx, z: z + dz });
          if (cell >= 0) taken[cell] = Math.max(taken[cell], by);
        }
    }
  };
  for (const place of places) takeLine(place, place, APART, NO_RAMP);
  const takeRamp = (ramp: DeckRamp, side = 0) => {
    const { from, to, width } = ramp;
    takeLine(from, to, width / 2 + side + APART, NOTHING);
    for (const { at } of sidesOf(ramp, heightAt)) {
      const cell = cellOf(at);
      if (cell >= 0) taken[cell] = NOTHING;
    }
    takeLine(footOf({ from, to }), topOf({ from, to }), width / 2, NO_RAMP);
  };
  for (const one of landforms)
    if (one.kind === "ramp") takeRamp(one, one.bank ? 0 : one.side);
    else
      one.points.forEach((point, n) => {
        const near = one.width / 2 + APART;
        if (n > 0) takeLine(one.points[n - 1], point, near, NOTHING);
      });
  return {
    taken,
    takeRamp,
    takenAt: (at: MapPoint) => taken[cellOf(at)] ?? NOTHING,
  };
}

/** Answers for a ramp whether it fits, and how much room it has to its sides. */
function fitIn(
  same: number,
  heightAt: HeightAt,
  takenAt: (at: MapPoint) => number,
) {
  return (ramp: DeckRamp, landing: number, more = 0): boolean => {
    const { from, to, width: wide } = ramp;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
    const half = wide / 2 + more;
    // What is most often in the way first: the two landings.
    const isRight = (s: number, a: number) => {
      const own = heightAt({
        x: from.x + ux * s - uz * a,
        z: from.z + uz * s + ux * a,
      });
      if (s <= 0) return Math.abs(own - from.height) < same;
      if (s >= length) return Math.abs(own - to.height) < same;
      return own > from.height - same && own < to.height + same;
    };
    for (const s of [length + landing, -landing, length, 0])
      if (!isRight(s, 0) || !isRight(s, half) || !isRight(s, -half))
        return false;
    for (let s = -landing; s <= length + landing; s += SLOPE_CELL)
      for (let a = -half; a <= half; a += SLOPE_CELL) {
        if (!isRight(s, a)) return false;
        if (more > 0) continue;
        const at = { x: from.x + ux * s - uz * a, z: from.z + uz * s + ux * a };
        const isRamp = s > 0 && s < length;
        if (takenAt(at) >= (isRamp ? NO_RAMP : NOTHING)) return false;
      }
    if (more > 0) return true;
    // Its sides come down on ground between its two ends, and on nothing that stays.
    for (const { at, own } of sidesOf(ramp, heightAt))
      if (
        own < from.height - same ||
        own > to.height + same ||
        takenAt(at) >= NO_RAMP
      )
        return false;
    return true;
  };
}

const middleOf = ({ from, to }: DeckRamp): MapPoint => ({
  x: (from.x + to.x) / 2,
  z: (from.z + to.z) / 2,
});
const apart = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** A place on the ground past the foot of a ramp, and past its top. */
const footOf = ({ from, to }: Pick<Ramp, "from" | "to">): MapPoint =>
  past(to, from);
const topOf = ({ from, to }: Pick<Ramp, "from" | "to">): MapPoint =>
  past(from, to);
function past(a: LandformPoint, b: LandformPoint): MapPoint {
  const share = PAST / apart(a, b);
  return { x: b.x + (b.x - a.x) * share, z: b.z + (b.z - a.z) * share };
}

export interface PlannedRamps {
  /** The new ramps, one for each set of copies. */
  ramps: DeckRamp[];
  /** How many decks a wide unit cannot get to from the rest. */
  cutOff: number;
  /** The line round each of those, as pieces of two places each. */
  cutOffEdges: MapPoint[][];
}

/** A ramp as a landform, for the ground alone. */
const asLandform = (ramp: DeckRamp, n: number): Ramp => ({
  ...{ id: `deck-${n}`, kind: "ramp", ...ramp },
  ...{ side: 0, runIn: 0, runOut: 0 },
});

export function planRamps(job: RampJob): PlannedRamps {
  const { ground, landforms, heightOf, climb, symmetry } = job;
  const world = [
    (ground.width - 1) * STEP,
    (ground.height - 1) * STEP,
  ] as const;
  const copies = symmetryCopies(symmetry, ...world);
  /** A ramp with its copies, each once. */
  const everySide = (ramp: DeckRamp): DeckRamp[] => {
    const all = [ramp];
    for (const copy of copies) {
      const to = (end: LandformPoint) => ({ ...end, ...copy.at(end) });
      const one = { ...ramp, from: to(ramp.from), to: to(ramp.to) };
      if (all.every((other) => apart(middleOf(other), middleOf(one)) > 1))
        all.push(one);
    }
    return all;
  };
  const partOf = partsOf(withLandforms(ground, landforms), climb);
  const heightAt = heightIn(ground);
  const { taken, takeRamp, takenAt } = takenBy(job, heightAt);
  const fits = fitIn(job.same, heightAt, takenAt);
  const levels = [...new Set(job.cells.low)]
    .filter((level) => level >= 0)
    .sort((a, b) => b - a);
  const tan = Math.tan((climb * Math.PI) / 180);

  /** The best place at each wall, of those that are wanted. */
  const choicesNow = (
    { width, landing, tried, room, isCut }: Size,
    isWanted: (ramp: DeckRamp) => boolean,
  ) => {
    const choices: Choice[] = [];
    const seen = new Set<string>();
    for (const { at, way, level } of wallsOf(job, tried))
      for (const lower of levels) {
        if (lower >= level) continue;
        const rise = heightOf(level) - heightOf(lower);
        const length = Math.ceil(rise / tan / STEP) * STEP;
        let best: Choice | null = null;
        const most = isCut ? length : 0;
        // From all of it before the wall to all of it in the deck.
        for (let into = 0; into < most + tried; into += tried) {
          const start = Math.min(most, into);
          const out = (by: number, height: number) => ({
            ...{ x: at.x + way.x * by, z: at.z + way.z * by, height },
          });
          const ramp = {
            from: out(length - start, heightOf(lower)),
            to: out(-start, heightOf(level)),
            ...{ width, bank: job.bank },
          };
          if (!isWanted(ramp) || !fits(ramp, landing)) continue;
          if (!fits(ramp, landing, room * SIDES)) continue;
          const middle = { x: world[0] / 2, z: world[1] / 2 };
          best = {
            ...{ ramp, length, into: start },
            isSlanted: way.x !== 0 && way.z !== 0,
            far: Math.round(apart(middleOf(ramp), middle)),
          };
          break;
        }
        if (!best) continue;
        const { from, to } = best.ramp;
        const key = [from.x, from.z, to.x, to.z].map(Math.round).join();
        if (seen.has(key)) continue;
        seen.add(key);
        choices.push(best);
      }
    return choices.sort(
      (a, b) =>
        Number(a.isSlanted) - Number(b.isSlanted) ||
        a.length - b.length ||
        a.into - b.into ||
        a.far - b.far ||
        a.ramp.from.x - b.ramp.from.x ||
        a.ramp.from.z - b.ramp.from.z,
    );
  };

  const joined = new Map<number, number>();
  const partIn = (part: number): number => {
    const other = joined.get(part);
    return other === undefined ? part : partIn(other);
  };
  const ramps: DeckRamp[] = [];
  const all: DeckRamp[] = [];
  /** Lays a ramp on every side, if it still fits on each. */
  const take = (ramp: DeckRamp, landing: number): boolean => {
    const before = taken.slice();
    const sides = everySide(ramp);
    for (const one of sides) {
      if (!fits(one, landing)) {
        taken.set(before);
        return false;
      }
      takeRamp(one);
    }
    ramps.push(ramp);
    for (const one of sides) {
      all.push(one);
      const [a, b] = [partIn(partOf(footOf(one))), partIn(partOf(topOf(one)))];
      if (a !== b) joined.set(Math.max(a, b), Math.min(a, b));
    }
    return true;
  };
  /** Whether a ramp joins two parts that no other does. */
  const isNew = (ramp: DeckRamp) => {
    const [foot, top] = [partOf(footOf(ramp)), partOf(topOf(ramp))];
    return foot >= 0 && top >= 0 && partIn(foot) !== partIn(top);
  };
  // Again while one was laid, for a wall whose best place that one took has others.
  for (const size of job.add ? SIZES : [])
    for (let isMore = true; isMore; ) {
      isMore = false;
      for (const { ramp } of choicesNow(size, isNew))
        if (isNew(ramp) && take(ramp, size.landing)) isMore = true;
    }

  const { across } = job.cells;
  const middleIn = (cell: number): MapPoint => ({
    x: ((cell % across) + 0.5) * CELL,
    z: (Math.floor(cell / across) + 0.5) * CELL,
  });
  const decks = decksOf(job);
  const old = landforms.filter((one): one is Ramp => one.kind === "ramp");
  // A wide deck with one way up is easy to close.
  for (const deck of job.add ? decks : []) {
    if (deck.length < WIDE_DECK) continue;
    const isOn = (at: MapPoint) =>
      deck.some((cell) => apart(middleIn(cell), at) < CELL * Math.SQRT1_2);
    const ways = [...all, ...old].filter((ramp) =>
      isOn(ramp.from.height > ramp.to.height ? footOf(ramp) : topOf(ramp)),
    );
    if (ways.length !== 1) continue;
    const isSecond = (ramp: DeckRamp) =>
      apart(middleOf(ramp), middleOf(ways[0])) > SECOND_APART &&
      partOf(footOf(ramp)) >= 0 &&
      isOn(topOf(ramp));
    choicesNow(SIZES[0], isSecond).some(
      ({ ramp, isSlanted }) => !isSlanted && take(ramp, SIZES[0].landing),
    );
  }

  const partNow = partsOf(
    withLandforms(ground, [...landforms, ...all.map(asLandform)]),
    climb,
  );
  /** How many cells of decks each part has. A deck counts as one where a unit can stand. */
  const cellsIn = new Map<number, number>();
  const partsWith = decks.map((deck) => {
    const own = new Map<number, number>();
    for (const cell of deck) {
      const part = partNow(middleIn(cell));
      if (part < 0) continue;
      own.set(part, (own.get(part) ?? 0) + 1);
      cellsIn.set(part, (cellsIn.get(part) ?? 0) + 1);
    }
    return own;
  });
  const [main] = [...cellsIn].reduce(
    (most, one) => (one[1] > most[1] ? one : most),
    [-1, 0],
  );
  // Where water parts the sides of a symmetry, each has its own.
  const home = new Set([main]);
  for (const deck of decks)
    for (const cell of deck) {
      const at = middleIn(cell);
      if (partNow(at) !== main) continue;
      for (const copy of copies) home.add(partNow(copy.at(at)));
    }
  const cutOff = decks.filter((_, n) => {
    const parts = [...partsWith[n].keys()];
    return parts.length > 0 && !parts.some((part) => home.has(part));
  });
  return {
    ramps,
    cutOff: cutOff.length,
    cutOffEdges: cutOff.map((deck) => edgeOf(deck, job.cells)),
  };
}
