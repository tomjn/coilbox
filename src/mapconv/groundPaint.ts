/**
 * The ground as the author paints it with materials (issue #7360): how much of each there is
 * for every 4 elmos of the map. Compile mixes the same amounts.
 *
 * The map is cut in squares of 512 elmos. A square has a plane of bytes for each material,
 * one after another, and those at one place add up to 255 at most. What is left is the ground
 * under the paint. Which material a plane is of is the same on the whole map.
 *
 * No square is ever written to once a {@link Painted} has it. A stroke makes new ones, so the
 * squares that two of them share are the same arrays.
 */

import type { HeightRect } from "@/lib/mapScene";
import { roundAmount } from "./brushShapes";
import type { BrushPlace } from "./brushStamps";
import { awayFrom, type DeckPiece, pieceRect } from "./deckBrush";
import { type KeptRule, type MapDoc, type MapPoint, RULES } from "./mapDoc";
import { castOf, type TurnedShape } from "./strokeHeights";

/** The elmos between two values. */
export const PAINT_STEP = 4;
/** The values along a side of a square. */
export const PAINT_SQUARE = 128;
/** The values of one material in a square. */
export const PLANE = PAINT_SQUARE * PAINT_SQUARE;
/** The most materials that a map can be painted with. */
export const MOST_PAINTED = 16;

/** The paint of the squares that have any, by "column,row". */
export type PaintSquares = ReadonlyMap<string, Uint8Array>;

export interface Painted {
  /** The ids of the materials by their plane. Empty with no paint. */
  order: readonly string[];
  squares: PaintSquares;
}

export const NO_PAINT: Painted = { order: [], squares: new Map() };

/** Where the rules of Automatic ground are kept off, as if that were painted with them. */
export const rulesOffAs = (squares: PaintSquares): Painted => ({
  order: RULES,
  squares,
});

/** The same for the rules of Automatic features, which have one plane. */
export const featuresOffAs = (squares: PaintSquares): Painted => ({
  order: FEATURES_OFF,
  squares,
});
const FEATURES_OFF: readonly KeptRule[] = ["features"];

/** What a stroke that protects ground lays, in place of a material. */
export const PROTECTED = "protected";
/** The values along a side of a square of 16 elmos. The map has a type of ground for each, so
 *  protected ground is made of whole ones. */
const CELL = 4;
/** The same for ground that can never be deformed (issue #7524), which has one plane. All the
 *  values in a square of 16 elmos are 0, or all are 255. */
export const protectedAs = (squares: PaintSquares): Painted => ({
  order: PROTECTED_ORDER,
  squares,
});
const PROTECTED_ORDER = [PROTECTED];

/** Protected ground in whole squares of 16 elmos, for one that was turned with the map. One with
 *  half or more at any value is protected, as Compile has it. A square of the map that is whole
 *  already stays the same array. */
export function inWholeSquares(squares: PaintSquares): PaintSquares {
  const next = new Map<string, Uint8Array>();
  for (const [key, square] of squares) {
    const own = new Uint8Array(PLANE);
    for (let at = 0; at < PLANE; at++) {
      if (square[at] < 128) continue;
      const [x, z] = [at % PAINT_SQUARE, Math.floor(at / PAINT_SQUARE)];
      const first = (z - (z % CELL)) * PAINT_SQUARE + x - (x % CELL);
      if (own[first] === 255) continue;
      for (let row = 0; row < CELL; row++) {
        const west = first + row * PAINT_SQUARE;
        own.fill(255, west, west + CELL);
      }
    }
    const isWhole = own.every((value, at) => value === square[at]);
    if (isWhole) next.set(key, square);
    else if (own.includes(255)) next.set(key, own);
  }
  return next;
}

/** What a stroke lays down. */
export interface PaintMoves {
  /** The id of its material, or null to take paint away. */
  material: string | null;
  /** How much of the stroke there is at each value of the squares that it changes, from 0
   *  to 1. */
  amounts: ReadonlyMap<string, Float32Array>;
  /** Set for a stroke that leaves the other planes as they are. */
  alone?: Alone;
}

/** Whether a stroke adds to its own plane or takes from it, with no part in the others. */
export type Alone = "add" | "take";

/** Whether the document has paint. */
export const isPainted = ({ strokes }: MapDoc): boolean =>
  Object.keys(strokes?.paint ?? {}).length > 0;

/** The planes with one for this material, which is the first of it or a new one. */
export const orderWith = (
  order: readonly string[],
  material: string | null,
): readonly string[] =>
  material === null || order.includes(material) ? order : [...order, material];

const rounded = (value: number) => Math.floor(value + 0.5);

/**
 * Works out `to`, `count` values from `first`, from `from`, which can have fewer planes and
 * can be `to` itself. In
 * plane `plane` the stroke lays its material, over what the others have, or `alone`. With null
 * it takes all away.
 */
export function lay(
  from: Uint8Array | undefined,
  to: Uint8Array,
  amounts: Float32Array | Float64Array,
  plane: number | null,
  first: number,
  count: number,
  alone?: Alone,
) {
  const planes = to.length / PLANE;
  const had = from ? from.length / PLANE : 0;
  for (let at = first; at < first + count; at++) {
    const amount = amounts[at];
    if (amount === 0) continue;
    if (alone && plane !== null) {
      if (plane >= planes) continue;
      const at0 = plane * PLANE + at;
      const before = plane < had ? (from as Uint8Array)[at0] : 0;
      to[at0] = rounded(
        alone === "add"
          ? before + (255 - before) * amount
          : before * (1 - amount),
      );
      continue;
    }
    let others = 0;
    for (let n = 0; n < had; n++) {
      if (n === plane) continue;
      const before = (from as Uint8Array)[n * PLANE + at];
      if (before === 0) continue;
      const after = rounded(before * (1 - amount));
      to[n * PLANE + at] = after;
      others += after;
    }
    if (plane === null || plane >= planes) continue;
    const before = plane < had ? (from as Uint8Array)[plane * PLANE + at] : 0;
    to[plane * PLANE + at] = Math.min(
      255 - others,
      rounded(before + (255 - before) * amount),
    );
  }
}

/** A copy of a square with room for a plane. */
function copyFor(square: Uint8Array | undefined, plane: number | null) {
  const length = Math.max(
    square?.length ?? 0,
    plane === null ? 0 : (plane + 1) * PLANE,
  );
  const copy = new Uint8Array(length);
  if (square) copy.set(square);
  return copy;
}

/** A square without the empty planes at its end. */
export function trimmed(square: Uint8Array): Uint8Array {
  let end = square.length;
  while (end > 0 && square[end - 1] === 0) end--;
  const length = Math.ceil(end / PLANE) * PLANE;
  return length === square.length ? square : square.slice(0, length);
}

/** The paint with a stroke on it. */
export function withPaint(paint: Painted, moves: PaintMoves): Painted {
  const { material, amounts, alone } = moves;
  const order = orderWith(paint.order, material);
  const plane = material === null ? null : order.indexOf(material);
  const squares = new Map(paint.squares);
  for (const [key, own] of amounts) {
    const before = paint.squares.get(key);
    const next = copyFor(before, plane);
    lay(before, next, own, plane, 0, PLANE, alone);
    const kept = trimmed(next);
    if (kept.length > 0) squares.set(key, kept);
    else squares.delete(key);
  }
  return squares.size > 0 ? { order, squares } : NO_PAINT;
}

/** The values from the first whose middle is at `from` or past it, to just past the last that
 *  is at `to` or before it. */
const span = (from: number, to: number, count: number): [number, number] => [
  Math.max(0, Math.ceil(from / PAINT_STEP - 0.5)),
  Math.min(count, Math.floor(to / PAINT_STEP - 0.5) + 1),
];

/** The parts of the squares that a rectangle of values is in. `at` is the place of the first
 *  value in the square, and `x` and `z` that on the map. */
export function* partsOf({ x0, z0, x1, z1 }: HeightRect) {
  for (let row = Math.floor(z0 / PAINT_SQUARE); row * PAINT_SQUARE < z1; row++)
    for (
      let column = Math.floor(x0 / PAINT_SQUARE);
      column * PAINT_SQUARE < x1;
      column++
    ) {
      const [west, north] = [column * PAINT_SQUARE, row * PAINT_SQUARE];
      const [x, z] = [Math.max(x0, west), Math.max(z0, north)];
      yield {
        key: `${column},${row}`,
        ...{ x, z, at: (z - north) * PAINT_SQUARE + x - west },
        width: Math.min(x1, west + PAINT_SQUARE) - x,
        height: Math.min(z1, north + PAINT_SQUARE) - z,
      };
    }
}

/** `share` for whole squares of 16 elmos: 1 in one where it is half or more at any value, and 0
 *  in the others. The rectangle of values starts at one. */
function wholeCells(
  [x0, x1]: [number, number],
  [z0, z1]: [number, number],
  share: (x: number, z: number) => number,
): (x: number, z: number) => number {
  const across = Math.ceil((x1 - x0) / CELL);
  const cells = new Uint8Array(across * Math.ceil((z1 - z0) / CELL));
  const cellAt = (column: number, row: number) =>
    Math.floor((row - z0) / CELL) * across + Math.floor((column - x0) / CELL);
  for (let row = z0; row < z1; row++)
    for (let column = x0; column < x1; column++) {
      const at = cellAt(column, row);
      if (cells[at] === 1) continue;
      const [x, z] = [(column + 0.5) * PAINT_STEP, (row + 0.5) * PAINT_STEP];
      if (share(x, z) >= 0.5) cells[at] = 1;
    }
  return (x, z) =>
    cells[cellAt(Math.floor(x / PAINT_STEP), Math.floor(z / PAINT_STEP))];
}

/** One stroke of paint, from when the brush is pressed until it is let go. */
export class PaintStroke {
  /** The paint of the whole map as the stroke leaves it. This one is written to. */
  readonly squares: Map<string, Uint8Array>;
  private readonly amounts = new Map<string, Float32Array>();
  private readonly plane: number | null;
  private readonly width: number;
  private readonly height: number;

  constructor(
    private readonly before: Painted,
    private readonly material: string | null,
    /** How much there is of the stroke in the middle of the brush, from 0 to 1. */
    private readonly strength: number,
    /** In elmos. */
    map: { width: number; height: number },
    private readonly alone?: Alone,
    /** Set for one that takes all of a square of 16 elmos once half of the brush or more
     *  reaches a value in it, and nothing of the others. */
    private readonly whole = false,
  ) {
    this.squares = new Map(before.squares);
    this.plane =
      material === null
        ? null
        : orderWith(before.order, material).indexOf(material);
    this.width = Math.ceil(map.width / PAINT_STEP);
    this.height = Math.ceil(map.height / PAINT_STEP);
  }

  /**
   * Paints with a round brush along lines, as if it were put down everywhere on them. A hard
   * one has its full amount up to its edge. Answers the rectangle of values that each line painted.
   */
  along(
    lines: readonly (readonly [MapPoint, MapPoint])[],
    radius: number,
    hard: boolean,
  ): HeightRect[] {
    // A hard edge ends in one value that is part paint, or it would have steps.
    const reach = hard ? radius + PAINT_STEP / 2 : radius;
    return lines.flatMap(([from, to]) => {
      const [x, z] = [to.x - from.x, to.z - from.z];
      const length = x * x + z * z;
      return this.over(
        span(
          Math.min(from.x, to.x) - reach,
          Math.max(from.x, to.x) + reach,
          this.width,
        ),
        span(
          Math.min(from.z, to.z) - reach,
          Math.max(from.z, to.z) + reach,
          this.height,
        ),
        (px, pz) => {
          const [dx, dz] = [px - from.x, pz - from.z];
          const share =
            length === 0
              ? 0
              : Math.min(1, Math.max(0, (dx * x + dz * z) / length));
          const [ax, az] = [dx - x * share, dz - z * share];
          const away = ax * ax + az * az;
          if (hard)
            return Math.min(
              1,
              Math.max(0, (radius - Math.sqrt(away)) / PAINT_STEP + 0.5),
            );
          return away < radius * radius
            ? roundAmount(away / (radius * radius))
            : 0;
        },
      );
    });
  }

  /** Paints one stamp of a shape, or of a round brush, with its copies. */
  stamp(
    places: readonly BrushPlace[],
    radius: number,
    shape?: TurnedShape,
  ): HeightRect[] {
    return places.flatMap((place) => {
      const { x, z } = place;
      const { reach, amount } = castOf(place, radius, shape);
      return this.over(
        span(x - reach, x + reach, this.width),
        span(z - reach, z + reach, this.height),
        (px, pz) => amount(px - x, pz - z),
      );
    });
  }

  /**
   * Paints the pieces of a deck. They are all that the stroke has, and `changed` those that came
   * or went since the last time. Under these the paint is worked out anew from what it was before
   * the stroke.
   */
  deck(
    pieces: readonly DeckPiece[],
    changed: readonly DeckPiece[],
  ): HeightRect[] {
    const byCell = new Map<string, ReturnType<typeof awayFrom>[]>();
    for (const piece of pieces) {
      const key = `${piece.x},${piece.z}`;
      const away = awayFrom(piece, PAINT_STEP);
      byCell.set(key, [...(byCell.get(key) ?? []), away]);
    }
    return changed.flatMap((piece) => {
      const { x0, z0, x1, z1 } = pieceRect(
        ...[piece, PAINT_STEP, 0, this.width, this.height],
        PAINT_STEP / 2,
      );
      const own = byCell.get(`${piece.x},${piece.z}`) ?? [];
      const share = (x: number, z: number) =>
        own.some((away) => away(x / PAINT_STEP, z / PAINT_STEP).slant === 0)
          ? 1
          : 0;
      return this.over([x0, x1], [z0, z1], share, true);
    });
  }

  /** Paints where `isInside` says so of the middle of a value, between two corners in elmos. */
  area(from: MapPoint, to: MapPoint, isInside: (at: MapPoint) => boolean) {
    this.over(
      span(from.x, to.x, this.width),
      span(from.z, to.z, this.height),
      (x, z) => (isInside({ x, z }) ? 1 : 0),
    );
  }

  /** What the stroke changed, or null for nothing. */
  moves(): PaintMoves | null {
    const amounts = new Map(
      [...this.amounts].filter(([key]) => {
        const before = this.before.squares.get(key);
        return this.squares
          .get(key)
          ?.some((value, at) => value !== (before?.[at] ?? 0));
      }),
    );
    const { material, alone } = this;
    return amounts.size > 0
      ? { material, amounts, ...(alone && { alone }) }
      : null;
  }

  /** Raises the amount of each value of the rectangle to `share`, which is given its middle in
   *  elmos, and paints those that got more. Answers what of it was painted. One that `isAnew`
   *  sets the amounts to that, less than they were too. */
  private over(
    [x0, x1]: [number, number],
    [z0, z1]: [number, number],
    share: (x: number, z: number) => number,
    isAnew = false,
  ): HeightRect[] {
    if (x0 >= x1 || z0 >= z1) return [];
    if (!this.whole) return this.raise([x0, x1], [z0, z1], share, isAnew);
    const [west, north] = [x0 - (x0 % CELL), z0 - (z0 % CELL)];
    const to = (at: number) => Math.ceil(at / CELL) * CELL;
    return this.raise(
      [west, to(x1)],
      [north, to(z1)],
      wholeCells([west, x1], [north, z1], share),
      isAnew,
    );
  }

  private raise(
    [x0, x1]: [number, number],
    [z0, z1]: [number, number],
    share: (x: number, z: number) => number,
    isAnew: boolean,
  ): HeightRect[] {
    const { before, plane, strength, alone } = this;
    const most = Math.fround(strength);
    /** What was painted of the rectangle. */
    const rect: HeightRect = { x0: x1, z0: z1, x1: x0, z1: z0 };
    for (const part of partsOf({ x0, z0, x1, z1 })) {
      const own = before.squares.get(part.key);
      // Nothing to take away.
      if ((plane === null || alone === "take") && !own) continue;
      let amounts = this.amounts.get(part.key);
      let square = this.squares.get(part.key);
      if (!amounts || !square) {
        amounts = new Float32Array(PLANE);
        square = copyFor(own, plane);
        this.amounts.set(part.key, amounts);
        this.squares.set(part.key, square);
      }
      for (let row = 0; row < part.height; row++) {
        const first = part.at + row * PAINT_SQUARE;
        const z = (part.z + row + 0.5) * PAINT_STEP;
        let [from, to] = [-1, 0];
        for (let column = 0; column < part.width; column++) {
          const had = amounts[first + column];
          if (had >= most && !isAnew) continue;
          const amount = Math.fround(
            strength * share((part.x + column + 0.5) * PAINT_STEP, z),
          );
          if (isAnew ? amount === had : amount <= had) continue;
          amounts[first + column] = amount;
          if (amount === 0)
            for (let at = first + column; at < square.length; at += PLANE)
              square[at] = own?.[at] ?? 0;
          if (from < 0) from = column;
          to = column + 1;
        }
        if (from < 0) continue;
        // Those between that did not change come out as they are.
        lay(own, square, amounts, plane, first + from, to - from, alone);
        rect.x0 = Math.min(rect.x0, part.x + from);
        rect.z0 = Math.min(rect.z0, part.z + row);
        rect.x1 = Math.max(rect.x1, part.x + to);
        rect.z1 = Math.max(rect.z1, part.z + row + 1);
      }
    }
    return rect.x0 < rect.x1 ? [rect] : [];
  }
}
