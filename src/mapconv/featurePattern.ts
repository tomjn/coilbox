/**
 * The places that a rule of Automatic features has to choose from (issue #7426).
 *
 * They are the same whatever the land is like, and the land only says which of them are used.
 * So a hill that is raised in one corner cannot move a tree in another. A cell has one place, at
 * random, and a rank. A place counts if no other one that counts is within the spacing and has
 * a higher rank. All of it follows from the seed, so a place outside the map has its part in it
 * too, and nothing moves when ground is added.
 *
 * With a symmetry the places are those of one side, and the copies have their part in the
 * spacing as well. One at any angle can take a copy off the map, which then has no part in it.
 */

import type { FeatureRule, MapPoint } from "./mapDoc";
import { type KeepRule, keptBy, sidesOf } from "./mirrorPlaced";
import {
  copyFolds,
  isAnyAngle,
  isLine,
  isOwnImage,
  type Symmetry,
} from "./symmetry";

export interface PatternMap {
  /** The sides of the map in elmos. */
  width: number;
  height: number;
  symmetry: Symmetry;
}

/** What a hash is for, so that no two numbers of a place are alike. */
export const DRAWS = { x: 1, z: 2, rank: 3, chance: 4, angle: 5, type: 6 };

/** A whole number from 0 up to 2^32 for a cell, with the finish of MurmurHash3. */
export function cellHash(
  seed: number,
  column: number,
  row: number,
  draw: number,
): number {
  let h =
    Math.imul(column, 0x8da6b343) ^
    Math.imul(row, 0xd8163841) ^
    Math.imul(seed, 0xcb1ab31f) ^
    Math.imul(draw, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const WHOLE = 2 ** 32;

/** Copies at any angle are put on whole elmos, which can bring two this much closer. */
const ROUNDING = 1.5;

/** The cells along a side of a block that is looked at as one. */
const BLOCK = 16;

const NOT_KNOWN = 0;
const COUNTS = 1;
const OUT = 2;

/** What is kept of the map, where that is the side that the pattern is counted from. The ground
 *  that a copy of the map is put beside then keeps its own. */
function keepOf(
  { symmetry, width: worldWidth, height: worldHeight }: PatternMap,
  origin: MapPoint,
): KeepRule | null {
  if (symmetry === "none") return null;
  const world = { worldWidth, worldHeight };
  if (isAnyAngle(symmetry))
    return isLine(symmetry)
      ? { ...world, symmetry, side: 0 }
      : { ...world, symmetry, slice: 0 };
  const rules = sidesOf(symmetry).map((keep) => ({ ...world, symmetry, keep }));
  const from = { x: origin.x + 1, z: origin.z + 1 };
  return rules.find((rule) => keptBy(rule)(from)) ?? rules[0];
}

export class FeaturePattern {
  /** The first cells that can be on the map, and those just past the last. */
  readonly columns: [number, number];
  readonly rows: [number, number];
  /** The elmos across a cell. */
  private readonly size: number;
  private readonly reach: number;
  private readonly origin: MapPoint;
  private readonly seed: number;
  private readonly isKept: ((p: MapPoint) => boolean) | null;
  private readonly folds: ((p: MapPoint) => MapPoint)[];
  private readonly isLine: boolean;
  /** Whether a place is on the map, for a symmetry that can take a copy off it. */
  private readonly isOn: ((p: MapPoint) => boolean) | null;
  private readonly known: Uint8Array;
  /** The same for cells that are not on the map. */
  private readonly outside = new Map<string, number>();
  private readonly blocks = new Map<number, boolean>();

  constructor(
    { seed, spacing, origin }: Pick<FeatureRule, "seed" | "spacing" | "origin">,
    map: PatternMap,
  ) {
    const { width, height, symmetry } = map;
    this.seed = seed;
    this.origin = { x: Math.round(origin.x), z: Math.round(origin.z) };
    this.reach = isAnyAngle(symmetry) ? spacing + ROUNDING : spacing;
    // Places two cells apart can be too close, and those three apart cannot.
    this.size = Math.ceil(this.reach / 2);
    const keep = keepOf(map, this.origin);
    this.isKept = keep && keptBy(keep);
    this.folds = keep ? copyFolds(symmetry, width, height) : [];
    this.isLine = isLine(symmetry);
    this.isOn = isAnyAngle(symmetry)
      ? ({ x, z }) => x >= 0 && z >= 0 && x <= width && z <= height
      : null;
    // A place outside the map can have a copy on it.
    const past = isAnyAngle(symmetry) ? Math.hypot(width, height) / 2 : 0;
    const cells = (side: number, from: number): [number, number] => {
      const [low, high] = past ? [side / 2 - past, side / 2 + past] : [0, side];
      return [
        Math.floor((low - from) / this.size),
        Math.floor((high - from) / this.size) + 1,
      ];
    };
    this.columns = cells(width, this.origin.x);
    this.rows = cells(height, this.origin.z);
    this.known = new Uint8Array(
      (this.columns[1] - this.columns[0]) * (this.rows[1] - this.rows[0]),
    );
  }

  /** A number from 0 up to 1. */
  draw(column: number, row: number, draw: number): number {
    return cellHash(this.seed, column, row, draw) / WHOLE;
  }

  /** The place of a cell, on whole elmos. */
  placeOf(column: number, row: number): MapPoint {
    const { size, origin } = this;
    const at = (cell: number, draw: number) =>
      cell * size + Math.floor(this.draw(column, row, draw) * size);
    return {
      x: origin.x + at(column, DRAWS.x),
      z: origin.z + at(row, DRAWS.z),
    };
  }

  /** Whether the place of a cell counts. */
  has(column: number, row: number): boolean {
    const before = this.stateOf(column, row);
    if (before !== NOT_KNOWN) return before === COUNTS;
    const counts = this.workOut(column, row);
    this.setState(column, row, counts ? COUNTS : OUT);
    return counts;
  }

  private workOut(column: number, row: number): boolean {
    const own = this.placeOf(column, row);
    if (this.isKept && !this.isKept(own)) return false;
    const { size, origin } = this;
    const places = [own];
    if (!this.isInland(column, row))
      for (const copy of this.copiesOf(own)) {
        if (this.isNear(copy, own) && this.isNearOnMap(own)) return false;
        places.push(copy);
      }
    const rank = cellHash(this.seed, column, row, DRAWS.rank);
    for (const place of places) {
      const middle = Math.floor((place.x - origin.x) / size);
      const line = Math.floor((place.z - origin.z) / size);
      for (let r = line - 2; r <= line + 2; r++)
        for (let c = middle - 2; c <= middle + 2; c++) {
          if (c === column && r === row) continue;
          const other = cellHash(this.seed, c, r, DRAWS.rank);
          const isHigher =
            other !== rank ? other > rank : r !== row ? r > row : c > column;
          if (!isHigher) continue;
          const at = this.placeOf(c, r);
          if (
            this.isNear(at, place) &&
            this.isNearOnMap(own, at) &&
            this.has(c, r)
          )
            return false;
        }
    }
    return true;
  }

  private isNear(a: MapPoint, b: MapPoint): boolean {
    return (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < this.reach * this.reach;
  }

  private copiesOf(own: MapPoint): MapPoint[] {
    return this.folds
      .map((fold) => fold(own))
      .filter((copy) =>
        this.isLine
          ? !isOwnImage(copy, own)
          : copy.x !== own.x || copy.z !== own.z,
      );
  }

  /** Whether two places that are near each other, or their copies, are so on the map as well.
   *  Without a second place it is about the copies of the first. */
  private isNearOnMap(a: MapPoint, b?: MapPoint): boolean {
    const { isOn } = this;
    if (!isOn) return true;
    const ours = [a, ...this.copiesOf(a)].filter(isOn);
    const theirs = b ? [b, ...this.copiesOf(b)].filter(isOn) : ours;
    return ours.some((one) =>
      theirs.some((other) => other !== one && this.isNear(one, other)),
    );
  }

  /** Whether no copy can be near a cell, which is so for most. What is kept has no hollow, so
   *  it is all round a block where the corners are in it. */
  private isInland(column: number, row: number): boolean {
    const { isKept, blocks, size, reach, origin } = this;
    if (!isKept) return true;
    const [c, r] = [Math.floor(column / BLOCK), Math.floor(row / BLOCK)];
    const key = r * 1_000_003 + c;
    const known = blocks.get(key);
    if (known !== undefined) return known;
    const side = BLOCK * size;
    const [x, z] = [origin.x + c * side, origin.z + r * side];
    const inland = [x - reach, x + side + reach].every((x) =>
      [z - reach, z + side + reach].every((z) => isKept({ x, z })),
    );
    blocks.set(key, inland);
    return inland;
  }

  private indexOf(column: number, row: number): number {
    const { columns, rows } = this;
    const [c, r] = [column - columns[0], row - rows[0]];
    const across = columns[1] - columns[0];
    return c >= 0 && r >= 0 && c < across && row < rows[1]
      ? r * across + c
      : -1;
  }

  private stateOf(column: number, row: number): number {
    const at = this.indexOf(column, row);
    return at < 0
      ? (this.outside.get(`${column},${row}`) ?? NOT_KNOWN)
      : this.known[at];
  }

  private setState(column: number, row: number, state: number) {
    const at = this.indexOf(column, row);
    if (at < 0) this.outside.set(`${column},${row}`, state);
    else this.known[at] = state;
  }
}
