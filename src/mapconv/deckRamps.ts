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

/** How wide a ramp is, how much flat ground is past its top and its foot, and how far apart
 *  places for it are tried. The second is for decks that the first cannot reach. */
const SIZES = [
  { width: 192, landing: 128, tried: 64 },
  { width: 160, landing: 96, tried: 32 },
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
export type DeckRamp = Pick<Ramp, "from" | "to" | "width">;

export interface RampJob {
  cells: DeckCells;
  /** Which cells are of other ground. */
  held: Uint8Array;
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
  /** How much more room there is to its sides, in steps of {@link SIDES}. */
  room: number;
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

/** The middles of the land cells that are flat, by the deck that they are part of. */
function decksOf({ cells, held }: RampJob): MapPoint[][] {
  const { across, low, high } = cells;
  const seen = new Uint8Array(low.length);
  const isDeck = (cell: number) =>
    !held[cell] && low[cell] >= 0 && low[cell] === high[cell];
  const decks: MapPoint[][] = [];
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
    decks.push(
      deck.map((cell) => ({
        x: ((cell % across) + 0.5) * CELL,
        z: (Math.floor(cell / across) + 0.5) * CELL,
      })),
    );
  });
  return decks;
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

/** The ground that no ramp may touch, by the slope cell. */
function takenBy(job: RampJob) {
  const { ground, held, cells, places, landforms } = job;
  const across = (ground.width - 1) / 2;
  const down = (ground.height - 1) / 2;
  /** 0, {@link NO_RAMP} or {@link NOTHING}. */
  const taken = new Uint8Array(across * down);
  const perCell = CELL / SLOPE_CELL;
  for (let at = 0; at < taken.length; at++) {
    const x = Math.floor((at % across) / perCell);
    const z = Math.floor(Math.floor(at / across) / perCell);
    taken[at] = held[z * cells.across + x] ? NO_RAMP : 0;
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
  const takeRamp = ({ from, to, width }: DeckRamp) => {
    takeLine(from, to, width / 2 + APART, NOTHING);
    takeLine(footOf({ from, to }), topOf({ from, to }), width / 2, NO_RAMP);
  };
  for (const one of landforms)
    if (one.kind === "ramp") takeRamp(one);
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
function fitIn({ ground, same }: RampJob, takenAt: (at: MapPoint) => number) {
  const { words, width, height, minHeight: low, maxHeight: high } = ground;
  const heightAt = (x: number, z: number) => {
    const [column, row] = [Math.round(x / STEP), Math.round(z / STEP)];
    if (column < 0 || row < 0 || column >= width || row >= height)
      return Number.NaN;
    return low + (words[row * width + column] / 65535) * (high - low);
  };
  return (
    { from, to, width: wide }: DeckRamp,
    landing: number,
    more = 0,
  ): boolean => {
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
    const half = wide / 2 + more;
    // What is most often in the way first: the two landings.
    const isRight = (s: number, a: number) => {
      const [x, z] = [from.x + ux * s - uz * a, from.z + uz * s + ux * a];
      const own = heightAt(x, z);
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
  const { taken, takeRamp, takenAt } = takenBy(job);
  const fits = fitIn(job, takenAt);
  const levels = [...new Set(job.cells.low)]
    .filter((level) => level >= 0)
    .sort((a, b) => b - a);
  const tan = Math.tan((climb * Math.PI) / 180);

  /** The best place at each wall, of those that are wanted. */
  const choicesNow = (
    { width, landing, tried }: Size,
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
        // From all of it before the wall to all of it in the deck.
        for (let into = 0; into < length + tried; into += tried) {
          const start = Math.min(length, into);
          const out = (by: number, height: number) => ({
            ...{ x: at.x + way.x * by, z: at.z + way.z * by, height },
          });
          const ramp = {
            from: out(length - start, heightOf(lower)),
            to: out(-start, heightOf(level)),
            width,
          };
          if (!isWanted(ramp) || !fits(ramp, landing)) continue;
          let room = 0;
          while (room < 3 && fits(ramp, landing, (room + 1) * SIDES)) room++;
          if (best && best.room >= room) continue;
          const middle = { x: world[0] / 2, z: world[1] / 2 };
          best = {
            ...{ ramp, length, room, into: start },
            isSlanted: way.x !== 0 && way.z !== 0,
            far: Math.round(apart(middleOf(ramp), middle)),
          };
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
        b.room - a.room ||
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

  const decks = decksOf(job);
  const old = landforms.filter((one): one is Ramp => one.kind === "ramp");
  // A wide deck with one way up is easy to close.
  for (const deck of job.add ? decks : []) {
    if (deck.length < WIDE_DECK) continue;
    const isOn = (at: MapPoint) =>
      deck.some((cell) => apart(cell, at) < CELL * Math.SQRT1_2);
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
    for (const at of deck) {
      const part = partNow(at);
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
  return {
    ramps,
    cutOff: partsWith.filter((own) => own.size > 0 && !own.has(main)).length,
  };
}
