/**
 * Fills the gaps in the solid round rooms that no wall piece fits in (issue #7502).
 *
 * The outside of solid gets hull pieces. They have corners for turns of 45 and 90 degrees and are 44
 * elmos deep, so there is none for a point or a notch of 45 degrees, nor for a slot that is narrower
 * than two of them. The solid round a hall and that round a room often leave those where they meet.
 *
 * Only a drop or land becomes solid, and nothing is ever taken off. No floor, wall or deck edge
 * changes.
 */

import {
  besides,
  DROP,
  FLOOR,
  type GridSize,
  indexAt,
  LAND,
  SOLID,
} from "./roomQuarters";

interface Grid extends GridSize {
  state: Uint8Array;
  shape: Int16Array;
}

/** A quarter that a look from the middle of another one goes through. */
interface LookStep {
  /** Its square, from the one where the look starts. */
  i: number;
  j: number;
  q: number;
  /** How far away it begins, in squares. */
  from: number;
  /** Whether the look goes into it at a right angle to its edge. */
  isSquare: boolean;
}

/** Looks both ways along a line, and how far apart what they end at has to be for a gap to stay. */
interface Look {
  ways: [LookStep[], LookStep[]];
  least: number;
}

/** The middle of each quarter, in squares. */
const MIDDLES = [
  [1 / 2, 1 / 6],
  [5 / 6, 1 / 2],
  [1 / 2, 5 / 6],
  [1 / 6, 1 / 2],
];

/** The quarters that a line goes through up to `far` from its start. An edge is on a line where x,
 *  z, x + z or x - z is a whole number. */
function stepsOf(
  [x, z]: number[],
  [dx, dz]: number[],
  far: number,
): LookStep[] {
  const crossings = [
    [x, dx, 1],
    [z, dz, 1],
    [x + z, dx + dz, Math.SQRT2],
    [x - z, dx - dz, Math.SQRT2],
  ].flatMap(([start, by, steepest]) => {
    if (Math.abs(by) < 1e-9) return [];
    const way = Math.sign(by);
    const first = way > 0 ? Math.floor(start) + 1 : Math.ceil(start) - 1;
    const isSquare = Math.abs(Math.abs(by) - steepest) < 1e-9;
    return Array.from({ length: 6 }, (_, n) => ({
      at: (first + way * n - start) / by,
      isSquare,
    }));
  });
  const all = crossings
    .filter(({ at }) => at < far)
    .toSorted((a, b) => a.at - b.at)
    // Two at once are the middle of a square, which is a corner of quarters and no edge.
    .filter(({ at }, n, all) => n === 0 || at - all[n - 1].at > 1e-9);
  return all.map(({ at, isSquare }, n) => {
    const inside = (at + (all[n + 1]?.at ?? far)) / 2;
    const [px, pz] = [x + dx * inside, z + dz * inside];
    const [i, j] = [Math.floor(px), Math.floor(pz)];
    const [u, v] = [px - i, pz - j];
    const q = v < u ? (v < 1 - u ? 0 : 1) : v > 1 - u ? 2 : 3;
    return { i, j, q, from: at, isSquare };
  });
}

/** For each quarter of a square, the looks along the grid and at 45 degrees. A straight gap has to
 *  be two squares wide, and a slanted one two halves of a square's diagonal. */
const LOOKS: Look[][] = MIDDLES.map((middle) =>
  [
    [1, 0],
    [0, 1],
    [Math.SQRT1_2, Math.SQRT1_2],
    [Math.SQRT1_2, -Math.SQRT1_2],
  ].map(([dx, dz]) => {
    const least = dx * dz === 0 ? 2 : Math.SQRT2;
    return {
      ways: [
        stepsOf(middle, [dx, dz], least),
        stepsOf(middle, [-dx, -dz], least),
      ],
      least,
    };
  }),
);
/** How far a look goes at most, in whole squares. */
const REACH = 2;

const isOpen = (state: number) => state === DROP || state === LAND;

/** The squares within reach of solid, by their number. */
function squaresNearSolid({ across, down, state }: Grid): number[] {
  const near = new Uint8Array(across * down);
  for (let square = 0; square < near.length; square++) {
    const n = square * 4;
    if (
      state[n] !== SOLID &&
      state[n + 1] !== SOLID &&
      state[n + 2] !== SOLID &&
      state[n + 3] !== SOLID
    )
      continue;
    const i = square % across;
    const j = (square - i) / across;
    const west = Math.max(0, i - REACH);
    const east = Math.min(across - 1, i + REACH);
    const south = Math.min(down - 1, j + REACH);
    for (let v = Math.max(0, j - REACH); v <= south; v++)
      near.fill(1, v * across + west, v * across + east + 1);
  }
  return Array.from(near.keys()).filter((square) => near[square]);
}

/** Where a look ends at solid, or null where it is open for as far as it goes, or ends at a floor
 *  or the end of the map. */
function solidAlong(grid: Grid, square: number, steps: readonly LookStep[]) {
  const i = square % grid.across;
  const j = (square - i) / grid.across;
  for (const step of steps) {
    const n = indexAt(grid, i + step.i, j + step.j, step.q);
    if (n < 0) return null;
    if (grid.state[n] === SOLID) return { n, step };
    if (!isOpen(grid.state[n])) return null;
  }
  return null;
}

/** The two quarters of solid that a quarter lies between, too near for wall pieces, or null. */
function gapAt(grid: Grid, n: number): [number, number] | null {
  const { state } = grid;
  const [across, left, right] = besides(grid, n);
  // A deck edge would become a wall.
  if ([across, left, right].some((one) => state[one] === FLOOR)) return null;
  if (state[left] === SOLID && state[right] === SOLID) return [left, right];
  for (const { ways, least } of LOOKS[n & 3]) {
    const one = solidAlong(grid, n >> 2, ways[0]);
    const other = one && solidAlong(grid, n >> 2, ways[1]);
    if (!one || !other) continue;
    // Near an honest corner of 90 degrees a slanted look is short too, and meets both sides at 45.
    if (!one.step.isSquare && !other.step.isSquare) continue;
    if (one.step.from + other.step.from < least - 1e-6) return [one.n, other.n];
  }
  return null;
}

/** Leaves out the land that units can walk through from one end to another, such as an alley
 *  between two buildings. What stays is dead ends. */
function deadEnds(grid: Grid, gaps: ReadonlyMap<number, number>): number[] {
  const { state } = grid;
  const isGap = (n: number) => gaps.has(n) && state[n] === LAND;
  const seen = new Set<number>();
  /** All that hang together with one, and are `among` those that count. */
  const together = (
    first: number,
    among: (n: number) => boolean,
    seen: Set<number>,
  ) => {
    seen.add(first);
    const all = [first];
    for (const one of all)
      for (const next of besides(grid, one))
        if (next >= 0 && !seen.has(next) && among(next)) {
          seen.add(next);
          all.push(next);
        }
    return all;
  };
  const dead: number[] = [];
  for (const n of gaps.keys()) {
    if (state[n] !== LAND) {
      dead.push(n);
      continue;
    }
    if (seen.has(n)) continue;
    const gap = together(n, isGap, seen);
    // The land round it, one square far. Its two ends hang together further away in most cases, and
    // the way through is still one that units would take.
    const near = new Set(
      gap.flatMap((one) => {
        const square = one >> 2;
        const i = square % grid.across;
        const j = (square - i) / grid.across;
        return [-1, 0, 1].flatMap((v) =>
          [-1, 0, 1].map((u) => indexAt(grid, i + u, j + v, 0) >> 2),
        );
      }),
    );
    const isAround = (one: number) =>
      state[one] === LAND && !isGap(one) && near.has(one >> 2);
    const ends = gap
      .flatMap((one) => besides(grid, one))
      .filter((one) => one >= 0 && isAround(one));
    const reached = new Set<number>();
    if (ends.length > 0) together(ends[0], isAround, reached);
    if (ends.every((one) => reached.has(one))) dead.push(...gap);
  }
  return dead;
}

/** Makes solid of every gap that no wall piece fits in, and gives how many quarters that were. What
 *  an author laid over both of its sides stays. */
export function fillSolidGaps(grid: Grid): number {
  const { state, shape } = grid;
  const squares = squaresNearSolid(grid);
  let count = 0;
  for (;;) {
    const gaps = new Map<number, number>();
    for (const square of squares)
      for (let n = square * 4; n < square * 4 + 4; n++) {
        const ends = isOpen(state[n]) ? gapAt(grid, n) : null;
        if (!ends) continue;
        const [one, other] = ends.map((end) => shape[end]);
        if (shape[n] > Math.max(one, other)) continue;
        gaps.set(n, Math.max(one, other));
      }
    const filled = deadEnds(grid, gaps);
    if (filled.length === 0) return count;
    for (const n of filled) {
      state[n] = SOLID;
      shape[n] = gaps.get(n) ?? shape[n];
    }
    count += filled.length;
  }
}
