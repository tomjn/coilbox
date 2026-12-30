/**
 * The ramps and paths of a map (issues #7356 and #7357), worked out from their numbers over
 * the tiles, the patches and the strokes. `landforms.rs` gives Compile the same words, so
 * this uses only `+ - * /`, `sqrt` and `floor`, which give both the same numbers.
 */

import type { HeightRect } from "@/lib/mapScene";
import type { Landform, MapPoint, Path, Ramp } from "./mapDoc";
import { type Heights, heightsOf } from "./playability";
import { heightOn, SQUARE, STEP } from "./strokeHeights";

/** The longest piece of a path, in elmos. */
const PIECE = 16;
/** Points of a path closer than this to the one before are left out, in elmos. */
const LEAST_APART = 1;
/** The second noise has another seed than the first. */
const NEXT_SEED = 7919;

/** Two elmos, one along the map and one across it, are as far apart as their `sqrt`. */
const distance = (a: MapPoint, b: MapPoint) => {
  const x = b.x - a.x;
  const z = b.z - a.z;
  return Math.sqrt(x * x + z * z);
};

/** Where the values of a map lie that landforms have a share in. */
export interface Lattice {
  /** The elmos between two of them, and from the edge of the map to the first. */
  step: number;
  first: number;
  /** How many a square of the map has along a side. */
  square: number;
  /** How far past its share the flat middle of a landform counts for a value, in elmos. */
  margin: number;
}

const HEIGHTS: Lattice = { step: STEP, first: 0, square: SQUARE, margin: 0 };

const smooth = (t: number) => t * t * (3 - 2 * t);

/** The share that is left `d` past the middle, where it takes `w` to reach the ground. */
function fall(d: number, w: number): number {
  if (d <= 0) return 1;
  if (w <= 0 || d >= w) return 0;
  return 1 - smooth(d / w);
}

/** How steep a ramp is, in degrees. */
export function rampAngle({ from, to }: Pick<Ramp, "from" | "to">): number {
  const rise = Math.abs(to.height - from.height);
  return (Math.atan2(rise, distance(from, to)) * 180) / Math.PI;
}

/** `hash` of `splat.rs`, from 0 to 1. */
function hash(x: number, y: number, seed: number): number {
  let h =
    Math.imul(x, 0x8da6b343) ^
    Math.imul(y, 0xd8163841) ^
    Math.imul(seed, 0xcb1ab31f);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967295;
}

function value(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const a = hash(x0, y0, seed);
  const c = hash(x0, y0 + 1, seed);
  const top = a + (hash(x0 + 1, y0, seed) - a) * fx;
  const bottom = c + (hash(x0 + 1, y0 + 1, seed) - c) * fx;
  return top + (bottom - top) * smooth(y - y0);
}

/** How far the edge of a path moves, from -1 to 1, `s` along it and `a` beside it. */
export function edgeNoise(
  s: number,
  a: number,
  { size, seed }: Pick<Path["rough"], "size" | "seed">,
): number {
  const first = 2 * value(s / size, a / size, seed) - 1;
  const second =
    2 * value((2 * s) / size, (2 * a) / size, seed + NEXT_SEED) - 1;
  return (first + 0.5 * second) / 1.5;
}

/** A piece of a path, with what is at its two ends. */
interface Piece {
  from: MapPoint;
  to: MapPoint;
  length: number;
  /** How far along the path it starts, and how far along its span. */
  start: number;
  before: number;
  /** The span between two points that it is part of. */
  span: number;
}

interface Span {
  /** The number of the point at its end, in the points of the path. */
  to: number;
  start: number;
  length: number;
  half: [number, number];
  height: [number, number];
}

/** How a place lies beside the line of a piece: below 0 on its left as the path goes. */
const crossOf = ({ from, to }: Piece, x: number, z: number) =>
  (to.x - from.x) * (z - from.z) - (to.z - from.z) * (x - from.x);

/** A turn between two pieces of a path up to this, for each elmo of their lengths, is rounding.
 *  On a map of 16,384 elmos that is about 1e-12. */
const NO_TURN = 1e-9;

/** Whether a sample whose nearest place is the joint of two pieces is left of the path. It is
 *  on the outer side of the turn, wherever that is from either piece. */
function isLeftOfJoint(first: Piece, second: Piece, x: number, z: number) {
  const turn =
    (first.to.x - first.from.x) * (second.to.z - second.from.z) -
    (first.to.z - first.from.z) * (second.to.x - second.from.x);
  return Math.abs(turn) <= NO_TURN * first.length * second.length
    ? crossOf(first, x, z) < 0
    : turn > 0;
}

/** The place `k` of the way from `b` to `c` on the curve that goes through both. */
function onCurve(
  [a, b, c, d]: readonly [MapPoint, MapPoint, MapPoint, MapPoint],
  k: number,
): MapPoint {
  const t1 = Math.sqrt(distance(a, b));
  const t2 = t1 + Math.sqrt(distance(b, c));
  const t3 = t2 + Math.sqrt(distance(c, d));
  const t = t1 + (t2 - t1) * k;
  const mix = (a: MapPoint, b: MapPoint, ta: number, tb: number) => ({
    x: ((tb - t) * a.x + (t - ta) * b.x) / (tb - ta),
    z: ((tb - t) * a.z + (t - ta) * b.z) / (tb - ta),
  });
  const a1 = mix(a, b, 0, t1);
  const a2 = mix(b, c, t1, t2);
  const a3 = mix(c, d, t2, t3);
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
}

interface Pieces {
  pieces: Piece[];
  spans: Span[];
}

const known = new WeakMap<Path, Pieces>();

/** The pieces of a path, and what is at the points between which they lie. None with fewer
 *  than two places. */
export function pathPieces(path: Path): Pieces {
  const made = known.get(path) ?? cutPath(path);
  known.set(path, made);
  return made;
}

function cutPath(path: Path): Pieces {
  const points: { at: Path["points"][number]; n: number }[] = [];
  for (const [n, at] of path.points.entries()) {
    const last = points.at(-1);
    if (!last || distance(last.at, at) >= LEAST_APART) points.push({ at, n });
  }
  const pieces: Piece[] = [];
  const spans: Span[] = [];
  if (points.length < 2) return { pieces, spans };
  const past = (end: MapPoint, next: MapPoint) => ({
    x: 2 * end.x - next.x,
    z: 2 * end.z - next.z,
  });
  let start = 0;
  for (let n = 0; n + 1 < points.length; n++) {
    const [{ at: from }, { at: to }] = [points[n], points[n + 1]];
    const round = [
      points[n - 1]?.at ?? past(from, to),
      from,
      to,
      points[n + 2]?.at ?? past(to, from),
    ] as const;
    const count = Math.ceil(distance(from, to) / PIECE);
    let last: MapPoint = from;
    // Added up for each span by itself, so that a change before it does not round it anew.
    let before = 0;
    for (let k = 1; k <= count; k++) {
      const share = k / count;
      const next =
        k === count
          ? to
          : path.curved
            ? onCurve(round, share)
            : {
                x: from.x + (to.x - from.x) * share,
                z: from.z + (to.z - from.z) * share,
              };
      const length = distance(last, next);
      pieces.push({
        ...{ from: last, to: next, length },
        ...{ start: start + before, before, span: n },
      });
      before += length;
      last = next;
    }
    spans.push({
      ...{ to: points[n + 1].n, start, length: before },
      half: [(from.width ?? path.width) / 2, (to.width ?? path.width) / 2],
      height: [from.height, to.height],
    });
    start += before;
  }
  return { pieces, spans };
}

/** The samples of a map, or its values of another kind. */
export interface Grid {
  width: number;
  height: number;
  /** Absent for heights. */
  lattice?: Lattice;
}

const samplesIn = (
  [x0, z0, x1, z1]: readonly [number, number, number, number],
  within: HeightRect,
  { step, first }: Lattice,
): HeightRect | null => {
  const rect = {
    x0: Math.max(within.x0, Math.ceil((x0 - first) / step)),
    z0: Math.max(within.z0, Math.ceil((z0 - first) / step)),
    x1: Math.min(within.x1, Math.floor((x1 - first) / step) + 1),
    z1: Math.min(within.z1, Math.floor((z1 - first) / step) + 1),
  };
  return rect.x0 < rect.x1 && rect.z0 < rect.z1 ? rect : null;
};

/** How far from the middle of a path its share can reach. */
export const pathReach = ({ width, side, rough, points }: Path) =>
  Math.max(width, ...points.map((point) => point.width ?? width)) / 2 +
  side +
  rough.strength;

const rampLength = ({ from, to }: Ramp) => distance(from, to);

/** How far past its middle the sides of a ramp can reach. */
const rampSide = ({ from, to, side, bank }: Ramp) =>
  bank === undefined ? side : Math.abs(to.height - from.height) / bank;

/** The four corners of all that a ramp reaches, going round it. None for one whose ends are
 *  at one place. */
export function rampCorners(
  ramp: Ramp,
  /** Without its sides and its run in and run out. */
  middleOnly = false,
): MapPoint[] {
  const { from, to } = ramp;
  const length = rampLength(ramp);
  if (length === 0) return [];
  const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
  const out = ramp.width / 2 + (middleOnly ? 0 : rampSide(ramp));
  const first = middleOnly ? 0 : -ramp.runIn;
  const last = length + (middleOnly ? 0 : ramp.runOut);
  return [
    [first, -out],
    [last, -out],
    [last, out],
    [first, out],
  ].map(([s, d]) => ({
    x: from.x + ux * s - uz * d,
    z: from.z + uz * s + ux * d,
  }));
}

/** Called with a sample, the share that a landform has in it, the height it wants, and how
 *  far inside its flat middle the sample is, in elmos. */
export type Visit = (
  x: number,
  z: number,
  share: number,
  target: number,
  inside: number,
) => void;

/** `groundAt` is the ground under a ramp with a `bank`. Without it that is taken to lie as low as
 *  the lower end. */
export function visitRamp(
  ramp: Ramp,
  rect: HeightRect,
  visit: Visit,
  lattice: Lattice = HEIGHTS,
  groundAt?: (x: number, z: number) => number,
) {
  const { step, first: edge, margin } = lattice;
  const { from, to, width, side, runIn, runOut, bank } = ramp;
  const lower = Math.min(from.height, to.height);
  const length = rampLength(ramp);
  const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
  const half = width / 2;
  const reach = rampSide(ramp);
  const out = half + Math.max(reach, margin);
  for (let z = rect.z0; z < rect.z1; z++) {
    const pz = z * step + edge - from.z;
    // The part of the row that the ramp and its sides cross, and a sample more each way. Most
    // of the box round a long slanted ramp is not on it.
    let [first, last] = [rect.x0, rect.x1];
    if (uz !== 0) {
      const ends = [pz * ux - out, pz * ux + out].map(
        (across) => (from.x + across / uz - edge) / step,
      );
      first = Math.max(first, Math.floor(Math.min(...ends)) - 1);
      last = Math.min(last, Math.ceil(Math.max(...ends)) + 2);
    }
    for (let x = first; x < last; x++) {
      const px = x * step + edge - from.x;
      const s = px * ux + pz * uz;
      const across = px * uz - pz * ux;
      const d = across < 0 ? -across : across;
      const inside = Math.min(half - d, s, length - s);
      const along = Math.min(length, Math.max(0, s));
      const rise = to.height - from.height;
      const own = from.height + (rise * along) / length;
      const past = d - half;
      if (bank !== undefined && past > 0 && s >= 0 && s <= length) {
        // Further out it would cut into walls and basins that it does not touch.
        if (past > reach && inside <= -margin) continue;
        const drop = past * bank;
        const ground = groundAt ? groundAt(x, z) : lower;
        const target = Math.min(own + drop, Math.max(own - drop, ground));
        const share = target === ground ? 0 : 1;
        if (share > 0 || inside > -margin) visit(x, z, share, target, inside);
        continue;
      }
      const share =
        fall(past, bank === undefined ? side : 0) *
        (s < 0 ? fall(-s, runIn) : fall(s - length, runOut));
      if (share <= 0 && inside <= -margin) continue;
      visit(x, z, share, own, inside);
    }
  }
}

/** How far past its end a piece is the nearest one, on the outer side of the turn there. */
function pastEnd(piece: Piece, next: Piece | undefined, reach: number): number {
  if (!next) return reach;
  const [ax, az] = [piece.to.x - piece.from.x, piece.to.z - piece.from.z];
  const [bx, bz] = [next.to.x - next.from.x, next.to.z - next.from.z];
  if (ax * bx + az * bz <= 0) return reach;
  const turn = Math.abs(ax * bz - az * bx);
  return Math.min(reach, (reach * turn) / (piece.length * next.length));
}

/** The most values that a square of any lattice has. */
const MOST = 128 * 128;

/** The nearest place on a path of each sample of a square: how far it is, squared, how far
 *  along its span and along the path, the span and how far beside it. */
const near = new Float64Array(MOST);
const inSpan = new Float64Array(MOST);
const along = new Float64Array(MOST);
const spanOf = new Int32Array(MOST);
const beside = new Float64Array(MOST);

/** `numbers` are those of the pieces that reach `rect`, which is no larger than a square. */
export function visitPath(
  path: Path,
  numbers: readonly number[],
  rect: HeightRect,
  groundAt: (x: number, z: number) => number,
  visit: Visit,
  lattice: Lattice = HEIGHTS,
) {
  const { step, first: rim, margin } = lattice;
  const { mode, side, rough, amount, height, flip = false } = path;
  const { pieces, spans } = pathPieces(path);
  const across = rect.x1 - rect.x0;
  const count = across * (rect.z1 - rect.z0);
  near.fill(Infinity, 0, count);
  const reach = pathReach(path) + margin;
  for (const n of numbers) {
    const piece = pieces[n];
    const { from, to, length, start, before, span } = piece;
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const squared = dx * dx + dz * dz;
    if (squared === 0) continue;
    // A sample is nearest to a place on the piece, or past its end where the path turns away
    // from it. An elmo more each way leaves room for rounding.
    const first = n === 0 ? -reach : -1;
    const last = length + pastEnd(piece, pieces[n + 1], reach) + 1;
    const [least, most] = [first * length, last * length];
    const out = (reach + 1) * length;
    // The rows that reach the piece.
    const over = reach + step;
    const z0 = Math.ceil((Math.min(from.z, to.z) - over - rim) / step);
    const z1 = Math.floor((Math.max(from.z, to.z) + over - rim) / step) + 1;
    for (let z = Math.max(rect.z0, z0); z < Math.min(rect.z1, z1); z++) {
      const pz = z * step + rim - from.z;
      // The part of the row that is on the piece, and in reach on both sides.
      let west = -Infinity;
      let east = Infinity;
      const ahead = pz * dz;
      const aside = -pz * dx;
      if (dx !== 0) {
        const a = (least - ahead) / dx;
        const b = (most - ahead) / dx;
        west = Math.min(a, b);
        east = Math.max(a, b);
      } else if (ahead < least || ahead > most) continue;
      if (dz !== 0) {
        const a = (-out - aside) / dz;
        const b = (out - aside) / dz;
        west = Math.max(west, Math.min(a, b));
        east = Math.min(east, Math.max(a, b));
      } else if (aside < -out || aside > out) continue;
      const x0 = Math.max(rect.x0, Math.ceil((from.x + west - rim) / step));
      const x1 = Math.min(
        rect.x1,
        Math.floor((from.x + east - rim) / step) + 1,
      );
      for (let x = x0; x < x1; x++) {
        const px = x * step + rim - from.x;
        const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / squared));
        const ox = px - dx * t;
        const oz = pz - dz * t;
        const away = ox * ox + oz * oz;
        const at = (z - rect.z0) * across + x - rect.x0;
        if (away >= near[at]) continue;
        near[at] = away;
        inSpan[at] = before + length * t;
        along[at] = start + length * t;
        spanOf[at] = span;
        // Only a rough edge asks for the side.
        if (rough.strength === 0) continue;
        const cross = dx * pz - dz * px;
        const d = Math.sqrt(away);
        // The number of the piece before the joint that is nearest.
        const joint = t === 0 ? n - 1 : t === 1 ? n : null;
        if (joint === -1 || joint === pieces.length - 1)
          // Round an end of the path it goes evenly through 0, or the edge would step there.
          beside[at] = cross / length;
        else {
          const isLeft =
            joint === null
              ? cross < 0
              : isLeftOfJoint(
                  pieces[joint],
                  pieces[joint + 1],
                  x * step + rim,
                  z * step + rim,
                );
          beside[at] = isLeft ? -d : d;
        }
      }
    }
  }
  const { strength } = rough;
  for (let at = 0; at < count; at++) {
    if (near[at] === Infinity) continue;
    const span = spans[spanOf[at]];
    const part = inSpan[at] / span.length;
    const half = span.half[0] + (span.half[1] - span.half[0]) * part;
    const past = Math.sqrt(near[at]) - half;
    if (past - strength >= Math.max(side, margin) && past - strength > 0)
      continue;
    let edge = 0;
    // Far enough inside, the edge does not reach the sample wherever it goes.
    if (strength > 0 && past + strength > -margin) {
      const a = flip ? -beside[at] : beside[at];
      edge = strength * edgeNoise(along[at], a, rough);
    }
    const share = fall(past + edge, side);
    const inside = -(past + edge);
    if (share <= 0 && inside <= -margin) continue;
    const x = rect.x0 + (at % across);
    const z = rect.z0 + Math.floor(at / across);
    const target =
      mode === "change"
        ? groundAt(x, z) + amount
        : mode === "level"
          ? height
          : span.height[0] + (span.height[1] - span.height[0]) * part;
    visit(x, z, share, target, inside);
  }
}

/** The squares of a map that a landform can have a share in, by their number. Those of a path
 *  have the numbers of the pieces that reach them. */
type Squares = ReadonlyMap<number, readonly number[]>;

const latticeOf = ({ lattice = HEIGHTS }: Grid) => lattice;

/** How many squares a map has from west to east. */
export const acrossOf = (grid: Grid) =>
  Math.ceil(grid.width / latticeOf(grid).square);

/** The samples of a square that are on the map. */
export function squareRect(square: number, grid: Grid): HeightRect {
  const across = acrossOf(grid);
  const { square: side } = latticeOf(grid);
  const x0 = (square % across) * side;
  const z0 = Math.floor(square / across) * side;
  return {
    ...{ x0, z0 },
    x1: Math.min(grid.width, x0 + side),
    z1: Math.min(grid.height, z0 + side),
  };
}

/** Calls `found` with the squares that are no further than `reach` from a line. */
function squaresNear(
  { from, to }: { from: MapPoint; to: MapPoint },
  reach: number,
  grid: Grid,
  found: (square: number) => void,
) {
  const lattice = latticeOf(grid);
  const box = samplesIn(
    [
      Math.min(from.x, to.x) - reach,
      Math.min(from.z, to.z) - reach,
      Math.max(from.x, to.x) + reach,
      Math.max(from.z, to.z) + reach,
    ],
    { x0: 0, z0: 0, x1: grid.width, z1: grid.height },
    lattice,
  );
  if (!box) return;
  const side = lattice.square * lattice.step;
  const most = reach + (side / 2) * Math.SQRT2;
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  const squared = dx * dx + dz * dz;
  const across = acrossOf(grid);
  const of = (sample: number) => Math.floor(sample / lattice.square);
  for (let row = of(box.z0); row <= of(box.z1 - 1); row++)
    for (let column = of(box.x0); column <= of(box.x1 - 1); column++) {
      const px = (column + 0.5) * side - from.x;
      const pz = (row + 0.5) * side - from.z;
      const t =
        squared > 0
          ? Math.min(1, Math.max(0, (px * dx + pz * dz) / squared))
          : 0;
      const [ox, oz] = [px - dx * t, pz - dz * t];
      if (ox * ox + oz * oz <= most * most) found(row * across + column);
    }
}

type Reached = WeakMap<Landform, Grid & { squares: Squares }>;
const reachedOf = new Map<Lattice, Reached>();

export function squaresOf(landform: Landform, grid: Grid): Squares {
  const { width, height } = grid;
  const lattice = latticeOf(grid);
  const { margin } = lattice;
  const reached: Reached = reachedOf.get(lattice) ?? new WeakMap();
  reachedOf.set(lattice, reached);
  const last = reached.get(landform);
  if (last?.width === width && last.height === height) return last.squares;
  const squares = new Map<number, number[]>();
  if (landform.kind === "ramp") {
    const [a, b, c, d] = rampCorners(landform);
    if (a) {
      const middle = (a: MapPoint, b: MapPoint) => ({
        x: (a.x + b.x) / 2,
        z: (a.z + b.z) / 2,
      });
      squaresNear(
        { from: middle(a, d), to: middle(b, c) },
        landform.width / 2 + Math.max(rampSide(landform), margin),
        grid,
        (square) => squares.set(square, []),
      );
    }
  } else if (lattice !== HEIGHTS || landform.mode !== "none") {
    const reach = pathReach(landform) + margin;
    for (const [n, piece] of pathPieces(landform).pieces.entries())
      squaresNear(piece, reach, grid, (square) => {
        const numbers = squares.get(square);
        if (numbers) numbers.push(n);
        else squares.set(square, [n]);
      });
  }
  reached.set(landform, { width, height, squares });
  return squares;
}

/** The landforms in the order they are laid: a group is as one, at the place of the first of
 *  its members. */
export function inOrder(all: readonly Landform[]): Landform[] {
  const first = new Map<string, number>();
  const places = all.map(({ group }, at) => {
    if (group === undefined) return at;
    const place = first.get(group) ?? at;
    first.set(group, place);
    return place;
  });
  return all
    .map((landform, at) => ({ landform, place: places[at] }))
    .sort((a, b) => a.place - b.place)
    .map(({ landform }) => landform);
}

const changesHeights = (one: Landform) =>
  one.kind === "ramp" || one.mode !== "none";

/** Those that have a part in the heights. */
const shaping = (landforms: readonly Landform[]) =>
  inOrder(landforms.filter(changesHeights));

const isEmpty = ({ x0, z0, x1, z1 }: HeightRect) => x0 >= x1 || z0 >= z1;

/**
 * Lays landforms on the heights of a map in place, the first at the bottom, on the range
 * from `low` to `high`. With `within`, only its samples are read and written, and they get
 * what they would get without it. The same goes for `only`, the numbers of some squares.
 */
export function layLandforms(
  words: Uint16Array,
  grid: Grid,
  { low, high }: { low: number; high: number },
  landforms: readonly Landform[],
  within: HeightRect = { x0: 0, z0: 0, x1: grid.width, z1: grid.height },
  only?: ReadonlySet<number>,
): void {
  if (high <= low) return;
  const all = shaping(landforms).map((landform) => ({
    landform,
    squares: squaresOf(landform, grid),
  }));
  const wanted =
    only ?? new Set(all.flatMap(({ squares }) => [...squares.keys()]));
  // The ground so far in elmos, not rounded between landforms. NaN where it has its word.
  const ground = new Float64Array(SQUARE * SQUARE);
  // Of a group: the largest share, and the targets put together by their shares.
  const [most, sum, total] = [ground.slice(), ground.slice(), ground.slice()];
  for (const square of wanted) {
    const whole = squareRect(square, grid);
    const part = {
      x0: Math.max(whole.x0, within.x0),
      z0: Math.max(whole.z0, within.z0),
      x1: Math.min(whole.x1, within.x1),
      z1: Math.min(whole.z1, within.z1),
    };
    const own = all.filter(({ squares }) => squares.has(square));
    if (own.length === 0 || isEmpty(part)) continue;
    ground.fill(Number.NaN);
    const across = part.x1 - part.x0;
    const placeOf = (x: number, z: number) =>
      (z - part.z0) * across + x - part.x0;
    const groundAt = (x: number, z: number) => {
      const own = ground[placeOf(x, z)];
      return Number.isNaN(own)
        ? low + (words[z * grid.width + x] / 65535) * (high - low)
        : own;
    };
    const lay = ({ landform, squares }: (typeof own)[number], visit: Visit) =>
      landform.kind === "ramp"
        ? visitRamp(landform, part, visit, HEIGHTS, groundAt)
        : visitPath(landform, squares.get(square) ?? [], part, groundAt, visit);
    const done = new Set<string>();
    for (const one of own) {
      const { group } = one.landform;
      const members =
        group === undefined
          ? [one]
          : own.filter(({ landform }) => landform.group === group);
      if (members.length === 1) {
        lay(one, (x, z, share, target) => {
          const g = groundAt(x, z);
          ground[placeOf(x, z)] = g + (target - g) * share;
        });
        continue;
      }
      if (group === undefined || done.has(group)) continue;
      done.add(group);
      for (const values of [most, sum, total]) values.fill(0);
      for (const member of members)
        lay(member, (x, z, share, target) => {
          const at = placeOf(x, z);
          most[at] = Math.max(most[at], share);
          sum[at] += share * target;
          total[at] += share;
        });
      for (let z = part.z0; z < part.z1; z++)
        for (let x = part.x0; x < part.x1; x++) {
          const at = placeOf(x, z);
          if (total[at] === 0) continue;
          const g = groundAt(x, z);
          ground[at] = g + (sum[at] / total[at] - g) * most[at];
        }
    }
    for (let z = part.z0; z < part.z1; z++)
      for (let x = part.x0; x < part.x1; x++) {
        const own = ground[placeOf(x, z)];
        if (Number.isNaN(own)) continue;
        const height = Math.min(high, Math.max(low, own));
        words[z * grid.width + x] = Math.floor(
          ((height - low) / (high - low)) * 65535 + 0.5,
        );
      }
  }
}

const scratch = new WeakMap<Heights, Uint16Array>();

/** The height at a place of the map with some landforms, without laying them on all of it.
 *  `ground` is the map without any. */
export function heightUnder(
  ground: Heights,
  landforms: readonly Landform[],
  at: MapPoint,
): number {
  const words = scratch.get(ground) ?? ground.words.slice();
  scratch.set(ground, words);
  const { width, height, minHeight: low, maxHeight: high } = ground;
  // The four samples round the place, as `heightOn` has them.
  const from = (n: number, side: number) =>
    Math.max(0, Math.min(side - 2, Math.floor(n / STEP)));
  const [x0, z0] = [from(at.x, width), from(at.z, height)];
  const within = { x0, z0, x1: x0 + 2, z1: z0 + 2 };
  layLandforms(words, ground, { low, high }, landforms, within);
  const found = heightOn(words, ground, at);
  for (const row of [z0 * width + x0, (z0 + 1) * width + x0])
    words.set(ground.words.subarray(row, row + 2), row);
  return found;
}

/** The nearest place on a path, what is there, and how far it is. Null for a path with fewer
 *  than two places. */
export function nearestOnPath(path: Path, at: MapPoint) {
  const { pieces, spans } = pathPieces(path);
  let best: { x: number; z: number; away: number; along: number } | null = null;
  let on: Span | null = null;
  for (const { from, to, length, before, span } of pieces) {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const along =
      ((at.x - from.x) * dx + (at.z - from.z) * dz) / (length * length);
    const t = Math.min(1, Math.max(0, along));
    const [x, z] = [from.x + dx * t, from.z + dz * t];
    const away = Math.hypot(at.x - x, at.z - z);
    if (best && away >= best.away) continue;
    best = { x, z, away, along: before + length * t };
    on = spans[span];
  }
  if (!best || !on) return null;
  const { x, z, away, along } = best;
  const part = along / on.length;
  const between = ([a, b]: [number, number]) => a + (b - a) * part;
  return {
    ...{ x, z, away },
    /** The number of the point after it. */
    before: on.to,
    half: between(on.half),
    height: between(on.height),
  };
}

/** Whether a place is on the flat middle of a landform. */
export function isOnMiddle(landform: Landform, at: MapPoint): boolean {
  if (landform.kind === "ramp") {
    const { from, to, width } = landform;
    const length = distance(from, to);
    if (length === 0) return false;
    const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
    const [px, pz] = [at.x - from.x, at.z - from.z];
    const s = px * ux + pz * uz;
    return s >= 0 && s <= length && Math.abs(px * uz - pz * ux) <= width / 2;
  }
  const { pieces, spans } = pathPieces(landform);
  return pieces.some(({ from, to, length, before, span }) => {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const [px, pz] = [at.x - from.x, at.z - from.z];
    const along = (px * dx + pz * dz) / (length * length);
    const t = Math.min(1, Math.max(0, along));
    const { half, length: whole } = spans[span];
    const part = (before + length * t) / whole;
    return (
      Math.hypot(px - dx * t, pz - dz * t) <=
      half[0] + (half[1] - half[0]) * part
    );
  });
}

/** How many lines the round end of a path is drawn with. */
const END_LINES = 12;

/** The lines round the flat middle of a path, for the view. */
export function pathSides(path: Path): { from: MapPoint; to: MapPoint }[] {
  const { pieces, spans } = pathPieces(path);
  const halfAt = ({ span, before }: Piece, more: number) => {
    const { half, length } = spans[span];
    return half[0] + ((half[1] - half[0]) * (before + more)) / length;
  };
  /** The way of the path at the start of each piece and at its end, one elmo long. */
  const ways = Array.from({ length: pieces.length + 1 }, (_, n) => {
    let [x, z] = [0, 0];
    for (const piece of [pieces[n - 1], pieces[n]]) {
      if (!piece) continue;
      x += (piece.to.x - piece.from.x) / piece.length;
      z += (piece.to.z - piece.from.z) / piece.length;
    }
    const long = Math.hypot(x, z) || 1;
    return { x: x / long, z: z / long };
  });
  const beside = ({ x, z }: MapPoint, way: MapPoint, out: number) => ({
    x: x - way.z * out,
    z: z + way.x * out,
  });
  const longest = Math.max(...pieces.map(({ length }) => length));
  const widest = Math.max(...spans.flatMap(({ half }) => half));
  /** Whether a place is on the path, and not only at its side. */
  const isInside = (at: MapPoint) => {
    for (let n = 0; n < pieces.length; ) {
      const piece = pieces[n];
      const { from, to, length } = piece;
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const px = at.x - from.x;
      const pz = at.z - from.z;
      const along = (px * dx + pz * dz) / (length * length);
      const t = Math.min(1, Math.max(0, along));
      const ox = px - dx * t;
      const oz = pz - dz * t;
      const away = Math.sqrt(ox * ox + oz * oz);
      if (away < halfAt(piece, length * t) * 0.95) return true;
      // The pieces after a far one are not near yet.
      n += Math.max(1, Math.floor((away - widest) / longest));
    }
    return false;
  };
  const lines: { from: MapPoint; to: MapPoint }[] = [];
  const add = (from: MapPoint, to: MapPoint) => {
    // Where the path crosses itself, or on the inner side of a bend that is tighter than the
    // path is wide, its sides would go over it.
    const middle = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
    if (!isInside(middle)) lines.push({ from, to });
  };
  for (const sign of [-1, 1])
    for (const [n, piece] of pieces.entries())
      add(
        beside(piece.from, ways[n], sign * halfAt(piece, 0)),
        beside(piece.to, ways[n + 1], sign * halfAt(piece, piece.length)),
      );
  const [first, last] = [pieces.at(0), pieces.at(-1)];
  if (!first || !last) return lines;
  for (const [{ x, z }, piece, half, turn] of [
    [first.from, first, halfAt(first, 0), Math.PI / 2],
    [last.to, last, halfAt(last, last.length), -Math.PI / 2],
  ] as const) {
    const ahead = Math.atan2(
      piece.to.z - piece.from.z,
      piece.to.x - piece.from.x,
    );
    const at = (k: number) => {
      const angle = ahead + turn + (Math.PI * k) / END_LINES;
      return { x: x + Math.cos(angle) * half, z: z + Math.sin(angle) * half };
    };
    for (let k = 0; k < END_LINES; k++) add(at(k), at(k + 1));
  }
  return lines;
}

/** Whether a landform brings the ground to heights of its own, so that nothing under it
 *  shows. A path that raises or lowers takes the ground as it is. */
export const hidesGround = (one: Landform): boolean =>
  one.kind === "ramp" || one.mode === "level" || one.mode === "follow";

/** The kind of the top landform with a share in a sample that `is` answers for, or null. */
export function kindOver(
  landforms: readonly Landform[],
  grid: Grid,
  is: (x: number, z: number) => boolean,
): Landform["kind"] | null {
  for (const landform of shaping(landforms).toReversed()) {
    let found = false;
    const visit: Visit = (x, z) => {
      found ||= is(x, z);
    };
    for (const [square, numbers] of squaresOf(landform, grid)) {
      const rect = squareRect(square, grid);
      if (landform.kind === "ramp") visitRamp(landform, rect, visit);
      else visitPath(landform, numbers, rect, () => 0, visit);
      if (found) return landform.kind;
    }
  }
  return null;
}

/** Whether two lists have the same landforms in the same places, whatever their numbers. */
const sameOrder = (a: readonly Landform[], b: readonly Landform[]) =>
  a.length === b.length &&
  a.every((one, n) => one.id === b[n].id && one.group === b[n].group);

/** Whether two paths differ in no more than their points. */
const isSameButPoints = (a: Path, b: Path) =>
  a.material === b.material &&
  a.sideMaterial === b.sideMaterial &&
  a.mode === b.mode &&
  a.amount === b.amount &&
  a.height === b.height &&
  a.side === b.side &&
  a.flip === b.flip &&
  a.rough.strength === b.rough.strength &&
  a.rough.size === b.rough.size &&
  a.rough.seed === b.rough.seed;

/** Whether piece `n` of a path does the same to the ground as piece `m` of another, but for
 *  its rough edge, which goes by how far along the whole path it is. */
function isSamePiece(a: Path, n: number, b: Path, m: number): boolean {
  const [ours, theirs] = [pathPieces(a), pathPieces(b)];
  const [one, other] = [ours.pieces[n], theirs.pieces[m]];
  const [from, to] = [ours.spans[one.span], theirs.spans[other.span]];
  return (
    one.from.x === other.from.x &&
    one.from.z === other.from.z &&
    one.to.x === other.to.x &&
    one.to.z === other.to.z &&
    one.before === other.before &&
    from.length === to.length &&
    [0, 1].every(
      (end) =>
        from.half[end] === to.half[end] && from.height[end] === to.height[end],
    )
  );
}

/** Adds the squares where two landforms, or none and one, give other heights. Those where
 *  only the rough edge is another, because the path before it is longer, go in `behind`. */
function addChanged(
  { changed, behind }: { changed: Set<number>; behind: Set<number> },
  a: Landform | null,
  b: Landform | null,
  grid: Grid,
) {
  // The pieces that are alike from the start, and from the end.
  let [first, last] = [0, 0];
  let isShifted = false;
  if (a?.kind === "path" && b?.kind === "path" && isSameButPoints(a, b)) {
    const [ours, theirs] = [pathPieces(a).pieces, pathPieces(b).pieces];
    const least = Math.min(ours.length, theirs.length);
    while (first < least && isSamePiece(a, first, b, first)) first++;
    while (
      last < least - first &&
      isSamePiece(a, ours.length - 1 - last, b, theirs.length - 1 - last)
    )
      last++;
    isShifted =
      a.rough.strength > 0 &&
      last > 0 &&
      ours.at(-1)?.start !== theirs.at(-1)?.start;
  }
  for (const one of [a, b]) {
    if (!one) continue;
    const count = one.kind === "path" ? pathPieces(one).pieces.length : 0;
    for (const [square, pieces] of squaresOf(one, grid)) {
      if (
        one.kind === "ramp" ||
        pieces.some((n) => n >= first && n < count - last)
      )
        changed.add(square);
      else if (isShifted && pieces.some((n) => n >= count - last))
        behind.add(square);
    }
  }
}

/** Which squares of a map have to be worked out again as its landforms change. */
export class ChangedSquares {
  last: readonly Landform[] = [];
  /** The squares whose rough edge is still that of an earlier update. */
  readonly behind = new Set<number>();

  constructor(private readonly grid: Grid) {}

  /** The squares that these landforms change. Those in `behind` are not in it. */
  to(landforms: readonly Landform[]): ReadonlySet<number> {
    const { grid, last, behind } = this;
    const changed = new Set<number>();
    const squares = { changed, behind };
    if (sameOrder(last, landforms)) {
      for (const [n, landform] of landforms.entries())
        if (last[n] !== landform) addChanged(squares, last[n], landform, grid);
    } else
      for (const landform of [...last, ...landforms])
        addChanged(squares, landform, null, grid);
    this.last = landforms;
    return changed;
  }
}

/** The heights of a map while its landforms are dragged. It works out only the squares where
 *  one of them has changed. */
export class LandformHeights {
  private readonly words: Uint16Array;
  private readonly squares: ChangedSquares;

  /** `ground` is the map without its landforms. */
  constructor(private readonly ground: Heights) {
    this.words = ground.words.slice();
    this.squares = new ChangedSquares(ground);
  }

  /** The heights with these landforms. The next call writes over them. Where `isBehind`, the
   *  rough edge of a path is not that of its new length yet, past what was dragged. */
  update(landforms: readonly Landform[]): Heights {
    return this.lay(this.squares.to(landforms));
  }

  get isBehind(): boolean {
    return this.squares.behind.size > 0;
  }

  /** The heights of the last update with nothing behind. */
  catchUp(): Heights {
    return this.lay(new Set(this.squares.behind));
  }

  private lay(squares: ReadonlySet<number>): Heights {
    const { ground, words } = this;
    const { last, behind } = this.squares;
    const { width, height, minHeight: low, maxHeight: high } = ground;
    for (const square of squares) {
      behind.delete(square);
      const { x0, z0, x1, z1 } = squareRect(square, ground);
      for (let z = z0; z < z1; z++) {
        const row = z * width;
        words.set(ground.words.subarray(row + x0, row + x1), row + x0);
      }
    }
    layLandforms(words, ground, { low, high }, last, undefined, squares);
    return heightsOf({ words, width, height }, low, high);
  }
}
