/**
 * The ramps and paths of a map (issues #7356 and #7357), worked out from their numbers over
 * the tiles, the patches and the strokes. `landforms.rs` gives Compile the same words, so
 * this uses only `+ - * /`, `sqrt` and `floor`, which give both the same numbers.
 */

import type { HeightRect } from "@/lib/mapScene";
import type { Landform, MapPoint, Path, Ramp } from "./mapDoc";
import { type Heights, heightsOf } from "./playability";
import { addRect, STEP } from "./strokeHeights";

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

const smooth = (t: number) => t * t * (3 - 2 * t);

/** The share that is left `d` past the middle, where it takes `w` to reach the ground. */
export function fall(d: number, w: number): number {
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
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [smooth(x - x0), smooth(y - y0)];
  const [a, b] = [hash(x0, y0, seed), hash(x0 + 1, y0, seed)];
  const [c, d] = [hash(x0, y0 + 1, seed), hash(x0 + 1, y0 + 1, seed)];
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

/** How far the edge of a path moves, from -1 to 1, `s` along it and `a` beside it. */
export function edgeNoise(
  s: number,
  a: number,
  { size, seed }: Pick<Path["rough"], "size" | "seed">,
): number {
  const n = (x: number, y: number, seed: number) => 2 * value(x, y, seed) - 1;
  const first = n(s / size, a / size, seed);
  const second = n((2 * s) / size, (2 * a) / size, seed + NEXT_SEED);
  return (first + 0.5 * second) / 1.5;
}

/** A piece of a path, with what is at its two ends. */
interface Piece {
  from: MapPoint;
  to: MapPoint;
  length: number;
  /** How far along the path it starts. */
  start: number;
  /** The span between two points that it is part of. */
  span: number;
}

interface Span {
  start: number;
  length: number;
  half: [number, number];
  height: [number, number];
}

/** How a sample lies beside the line of a piece: below 0 on its left as the path goes. */
const crossOf = ({ from, to }: Piece, x: number, z: number) =>
  (to.x - from.x) * (z * STEP - from.z) - (to.z - from.z) * (x * STEP - from.x);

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

/** The pieces of a path, and what is at the points between which they lie. None with fewer
 *  than two places. */
export function pathPieces(path: Path): { pieces: Piece[]; spans: Span[] } {
  const points: Path["points"] = [];
  for (const point of path.points) {
    const last = points.at(-1);
    if (!last || distance(last, point) >= LEAST_APART) points.push(point);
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
    const [from, to] = [points[n], points[n + 1]];
    const round = [
      points[n - 1] ?? past(from, to),
      from,
      to,
      points[n + 2] ?? past(to, from),
    ] as const;
    const count = Math.ceil(distance(from, to) / PIECE);
    const span: Span = {
      ...{ start, length: 0 },
      half: [(from.width ?? path.width) / 2, (to.width ?? path.width) / 2],
      height: [from.height, to.height],
    };
    let last: MapPoint = from;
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
      pieces.push({ from: last, to: next, length, start, span: n });
      start += length;
      last = next;
    }
    span.length = start - span.start;
    spans.push(span);
  }
  return { pieces, spans };
}

/** The samples of a map. */
interface Grid {
  width: number;
  height: number;
}

const samplesIn = (
  [x0, z0, x1, z1]: readonly [number, number, number, number],
  within: HeightRect,
): HeightRect | null => {
  const rect = {
    x0: Math.max(within.x0, Math.ceil(x0 / STEP)),
    z0: Math.max(within.z0, Math.ceil(z0 / STEP)),
    x1: Math.min(within.x1, Math.floor(x1 / STEP) + 1),
    z1: Math.min(within.z1, Math.floor(z1 / STEP) + 1),
  };
  return rect.x0 < rect.x1 && rect.z0 < rect.z1 ? rect : null;
};

/** How far from the middle of a path its share can reach. */
export const pathReach = ({ width, side, rough, points }: Path) =>
  Math.max(width, ...points.map((point) => point.width ?? width)) / 2 +
  side +
  rough.strength;

const rampLength = ({ from, to }: Ramp) => distance(from, to);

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
  const out = ramp.width / 2 + (middleOnly ? 0 : ramp.side);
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

/** The samples that a landform can have a share in, or null for none. */
export function landformRect(
  landform: Landform,
  { width, height }: Grid,
): HeightRect | null {
  const all = { x0: 0, z0: 0, x1: width, z1: height };
  const path = landform.kind === "path";
  const places = path
    ? pathPieces(landform).pieces.flatMap(({ from, to }) => [from, to])
    : rampCorners(landform);
  if (places.length === 0) return null;
  if (path && landform.mode === "none") return null;
  const reach = path ? pathReach(landform) : 0;
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, z } of places) {
    x0 = Math.min(x0, x - reach);
    z0 = Math.min(z0, z - reach);
    x1 = Math.max(x1, x + reach);
    z1 = Math.max(z1, z + reach);
  }
  return samplesIn([x0, z0, x1, z1], all);
}

/** Called with a sample, the share that a landform has in it, and the height it wants. */
type Visit = (x: number, z: number, share: number, target: number) => void;

function visitRamp(ramp: Ramp, rect: HeightRect, visit: Visit) {
  const { from, to, width, side, runIn, runOut } = ramp;
  const length = rampLength(ramp);
  const [ux, uz] = [(to.x - from.x) / length, (to.z - from.z) / length];
  const out = width / 2 + side;
  for (let z = rect.z0; z < rect.z1; z++) {
    const pz = z * STEP - from.z;
    // The part of the row that the ramp and its sides cross, and a sample more each way. Most
    // of the box round a long slanted ramp is not on it.
    let [first, last] = [rect.x0, rect.x1];
    if (uz !== 0) {
      const ends = [pz * ux - out, pz * ux + out].map(
        (across) => (from.x + across / uz) / STEP,
      );
      first = Math.max(first, Math.floor(Math.min(...ends)) - 1);
      last = Math.min(last, Math.ceil(Math.max(...ends)) + 2);
    }
    for (let x = first; x < last; x++) {
      const px = x * STEP - from.x;
      const s = px * ux + pz * uz;
      const across = px * uz - pz * ux;
      const d = across < 0 ? -across : across;
      const share =
        fall(d - width / 2, side) *
        (s < 0 ? fall(-s, runIn) : fall(s - length, runOut));
      if (share <= 0) continue;
      const along = Math.min(length, Math.max(0, s));
      const rise = to.height - from.height;
      visit(x, z, share, from.height + (rise * along) / length);
    }
  }
}

function visitPath(
  path: Path,
  rect: HeightRect,
  groundAt: (x: number, z: number) => number,
  visit: Visit,
) {
  const { pieces, spans } = pathPieces(path);
  const across = rect.x1 - rect.x0;
  const count = across * (rect.z1 - rect.z0);
  // The nearest place of each sample: how far it is, squared, how far along the path, the
  // span and how far beside it.
  const near = new Float64Array(count).fill(Infinity);
  const along = new Float64Array(count);
  const spanOf = new Int32Array(count);
  const beside = new Float64Array(count);
  const reach = pathReach(path);
  for (const [n, { from, to, length, start, span }] of pieces.entries()) {
    const box = samplesIn(
      [
        Math.min(from.x, to.x) - reach,
        Math.min(from.z, to.z) - reach,
        Math.max(from.x, to.x) + reach,
        Math.max(from.z, to.z) + reach,
      ],
      rect,
    );
    if (!box) continue;
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const squared = dx * dx + dz * dz;
    for (let z = box.z0; z < box.z1; z++)
      for (let x = box.x0; x < box.x1; x++) {
        const [px, pz] = [x * STEP - from.x, z * STEP - from.z];
        const t =
          squared > 0
            ? Math.min(1, Math.max(0, (px * dx + pz * dz) / squared))
            : 0;
        const [ox, oz] = [px - dx * t, pz - dz * t];
        const away = ox * ox + oz * oz;
        const at = (z - rect.z0) * across + x - rect.x0;
        if (away >= near[at]) continue;
        near[at] = away;
        along[at] = start + length * t;
        spanOf[at] = span;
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
              : isLeftOfJoint(pieces[joint], pieces[joint + 1], x, z);
          beside[at] = isLeft ? -d : d;
        }
      }
  }
  const { mode, side, rough, amount, height, flip = false } = path;
  for (let at = 0; at < count; at++) {
    if (near[at] === Infinity) continue;
    const d = Math.sqrt(near[at]);
    const s = along[at];
    const span = spans[spanOf[at]];
    const part = (s - span.start) / span.length;
    const half = span.half[0] + (span.half[1] - span.half[0]) * part;
    const a = flip ? -beside[at] : beside[at];
    const edge =
      rough.strength > 0 ? rough.strength * edgeNoise(s, a, rough) : 0;
    const share = fall(d + edge - half, side);
    if (share <= 0) continue;
    const x = rect.x0 + (at % across);
    const z = rect.z0 + Math.floor(at / across);
    const target =
      mode === "change"
        ? groundAt(x, z) + amount
        : mode === "level"
          ? height
          : span.height[0] + (span.height[1] - span.height[0]) * part;
    visit(x, z, share, target);
  }
}

/** The landforms in the order they are laid: a group is as one, at the place of the first of
 *  its members. */
function inOrder(landforms: readonly Landform[]): Landform[] {
  const all = landforms.filter(
    (one) => one.kind === "ramp" || one.mode !== "none",
  );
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

/**
 * Lays landforms on the heights of a map in place, the first at the bottom, on the range
 * from `low` to `high`. With `within`, only its samples are read and written, and they get
 * what they would get without it. Answers the parts of the map that were worked out.
 */
export function layLandforms(
  words: Uint16Array,
  grid: Grid,
  { low, high }: { low: number; high: number },
  landforms: readonly Landform[],
  within: HeightRect = { x0: 0, z0: 0, x1: grid.width, z1: grid.height },
): HeightRect[] {
  const parts: HeightRect[] = [];
  if (high <= low) return parts;
  const on = inOrder(landforms).flatMap((landform) => {
    const all = landformRect(landform, grid);
    const rect = all && {
      x0: Math.max(all.x0, within.x0),
      z0: Math.max(all.z0, within.z0),
      x1: Math.min(all.x1, within.x1),
      z1: Math.min(all.z1, within.z1),
    };
    return rect && rect.x0 < rect.x1 && rect.z0 < rect.z1
      ? [{ landform, rect }]
      : [];
  });
  for (const { rect } of on) addRect(parts, rect);
  for (const part of parts) {
    const across = part.x1 - part.x0;
    const count = across * (part.z1 - part.z0);
    // The ground so far in elmos, not rounded between landforms. NaN where it has its word.
    const ground = new Float64Array(count).fill(Number.NaN);
    const placeOf = (x: number, z: number) =>
      (z - part.z0) * across + x - part.x0;
    const groundAt = (x: number, z: number) => {
      const own = ground[placeOf(x, z)];
      return Number.isNaN(own)
        ? low + (words[z * grid.width + x] / 65535) * (high - low)
        : own;
    };
    const own = on.filter(
      ({ rect }) =>
        rect.x0 >= part.x0 &&
        rect.x1 <= part.x1 &&
        rect.z0 >= part.z0 &&
        rect.z1 <= part.z1,
    );
    const lay = ({ landform, rect }: (typeof own)[number], visit: Visit) =>
      landform.kind === "ramp"
        ? visitRamp(landform, rect, visit)
        : visitPath(landform, rect, groundAt, visit);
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
      // The largest share of a sample, and the targets put together by their shares.
      const most = new Float64Array(count);
      const sum = new Float64Array(count);
      const total = new Float64Array(count);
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
  return parts;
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
  return pieces.some(({ from, to, length, start, span }) => {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const [px, pz] = [at.x - from.x, at.z - from.z];
    const along = (px * dx + pz * dz) / (length * length);
    const t = Math.min(1, Math.max(0, along));
    const { half, ...on } = spans[span];
    const part = (start + length * t - on.start) / on.length;
    return (
      Math.hypot(px - dx * t, pz - dz * t) <=
      half[0] + (half[1] - half[0]) * part
    );
  });
}

/** The kind of the top landform with a share in a sample that `is` answers for, or null. */
export function kindOver(
  landforms: readonly Landform[],
  grid: Grid,
  is: (x: number, z: number) => boolean,
): Landform["kind"] | null {
  for (const landform of inOrder(landforms).toReversed()) {
    const rect = landformRect(landform, grid);
    if (!rect) continue;
    let found = false;
    const visit: Visit = (x, z) => {
      found ||= is(x, z);
    };
    if (landform.kind === "ramp") visitRamp(landform, rect, visit);
    else visitPath(landform, rect, () => 0, visit);
    if (found) return landform.kind;
  }
  return null;
}

/** Whether two lists have the same landforms in the same places, whatever their numbers. */
const sameOrder = (a: readonly Landform[], b: readonly Landform[]) =>
  a.length === b.length &&
  a.every((one, n) => one.id === b[n].id && one.group === b[n].group);

/** The heights of a map while its landforms are dragged. It works out only the ground that
 *  one of them covered or covers now. */
export class LandformHeights {
  private readonly words: Uint16Array;
  private last: readonly Landform[] = [];

  /** `ground` is the map without its landforms. */
  constructor(private readonly ground: Heights) {
    this.words = ground.words.slice();
  }

  /** The heights with these landforms. The next call writes over them. */
  update(landforms: readonly Landform[]): Heights {
    const { ground, words, last } = this;
    const { width, height, minHeight: low, maxHeight: high } = ground;
    const same = sameOrder(last, landforms);
    const parts: HeightRect[] = [];
    for (const [list, other] of [
      [last, landforms],
      [landforms, last],
    ])
      for (const [n, landform] of list.entries()) {
        if (same && other[n] === landform) continue;
        const rect = landformRect(landform, ground);
        if (rect) addRect(parts, rect);
      }
    for (const part of parts) {
      for (let z = part.z0; z < part.z1; z++) {
        const row = z * width;
        words.set(
          ground.words.subarray(row + part.x0, row + part.x1),
          row + part.x0,
        );
      }
      layLandforms(words, ground, { low, high }, landforms, part);
    }
    this.last = landforms;
    return heightsOf({ words, width, height }, low, high);
  }
}
