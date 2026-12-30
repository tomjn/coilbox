/**
 * The ground as the author shapes it with a brush (issue #7354). A stroke is kept as how far
 * it moved each height, in 1/64 of an elmo, over the tiles and the patches. `strokes.rs`
 * gives Compile the same words, and `shared/strokes.json` tests both.
 *
 * On the page, all changes of a map are in one `Int32Array` with a value for each sample.
 */

import type { HeightRect } from "@/lib/mapScene";
import type { Squares } from "./bindings";
import { amountAt, roundAmount } from "./brushShapes";
import type { BrushPlace } from "./brushStamps";
import { awayFrom, type DeckPiece, pieceRect } from "./deckBrush";
import { aroundCell, GENTLE, slopeAt } from "./gentleSlopes";
import type { MapDoc, MapPoint } from "./mapDoc";
import type { Heights } from "./playability";
import { offsetOf, turnOf, UNTURNED } from "./tileTurn";

/** The elmos between two height samples. */
export const STEP = 8;
/** The samples along a side of the squares that the changes are kept in. */
export const SQUARE = 64;
/** A change is kept in so many parts of an elmo. */
export const PER_ELMO = 64;
/** More than rounding leaves over, in elmos. */
const HELD_BY = 1e-6;

export const strokesOf = (doc: MapDoc): Squares | undefined => {
  const heights = doc.strokes?.heights;
  return heights && Object.keys(heights).length > 0 ? heights : undefined;
};

/** The document with these squares, and without the fields that would be empty. */
export function withStrokes(doc: MapDoc, heights: Squares): MapDoc {
  const { strokes, ...others } = doc;
  const { heights: _, ...kept } = strokes ?? {};
  const next = {
    ...kept,
    ...(Object.keys(heights).length > 0 && { heights }),
  };
  return Object.keys(next).length > 0
    ? { ...doc, strokes: next }
    : (others as MapDoc);
}

/** The document with the squares that its own became, or itself where it had none. */
export const withSculpting = (doc: MapDoc, heights: Squares): MapDoc =>
  strokesOf(doc) ? withStrokes(doc, heights) : doc;

const wordAt = (height: number, low: number, high: number) =>
  Math.floor(((height - low) / (high - low)) * 65535 + 0.5);

/** A word with a change on it. A change never makes the range wider. */
export function layChange(
  word: number,
  change: number,
  low: number,
  high: number,
): number {
  if (change === 0 || high <= low) return word;
  const height = low + (word / 65535) * (high - low) + change / PER_ELMO;
  return wordAt(Math.min(high, Math.max(low, height)), low, high);
}

export function layChanges(
  words: Uint16Array,
  changes: Int32Array,
  low: number,
  high: number,
): Uint16Array {
  const next = words.slice();
  for (let at = 0; at < next.length; at++)
    if (changes[at] !== 0)
      next[at] = layChange(next[at], changes[at], low, high);
  return next;
}

/** The samples of a map. */
export interface Samples {
  width: number;
  height: number;
}

/** The samples of a map of so many elmos. */
export const samplesOf = (map: { width: number; height: number }): Samples => ({
  width: Math.floor(map.width / STEP) + 1,
  height: Math.floor(map.height / STEP) + 1,
});

/** Calls `each` with the place on the map and in the square of each of its samples that are
 *  on the map. */
function eachIn(
  key: string,
  { width, height }: Samples,
  each: (at: number, inSquare: number) => void,
) {
  const [column, row] = key.split(",").map(Number);
  const west = column * SQUARE;
  const north = row * SQUARE;
  const across = Math.min(SQUARE, width - west);
  const down = Math.min(SQUARE, height - north);
  for (let z = 0; z < down; z++)
    for (let x = 0; x < across; x++)
      each((north + z) * width + west + x, z * SQUARE + x);
}

/** The values of one square. Those past the edge of the map are 0. */
export function squareOf(
  changes: Int32Array | null,
  key: string,
  map: Samples,
): Int32Array {
  const square = new Int32Array(SQUARE * SQUARE);
  if (changes)
    eachIn(key, map, (at, inSquare) => {
      square[inSquare] = changes[at];
    });
  return square;
}

/** The changes with these squares in place of what was there. Null empties one. */
export function withSquares(
  changes: Int32Array | null,
  squares: Iterable<[string, Int32Array | null]>,
  map: Samples,
): Int32Array {
  const next = changes?.slice() ?? new Int32Array(map.width * map.height);
  for (const [key, square] of squares)
    eachIn(key, map, (at, inSquare) => {
      next[at] = square?.[inSquare] ?? 0;
    });
  return next;
}

/** How far one stroke moved the samples of the squares it changed, by their keys. */
export type StrokeMoves = ReadonlyMap<string, Int32Array>;

/** The changes with the moves of these strokes added. */
export function withMoves(
  changes: Int32Array | null,
  strokes: readonly StrokeMoves[],
  map: Samples,
): Int32Array | null {
  if (strokes.length === 0) return changes;
  const next = changes?.slice() ?? new Int32Array(map.width * map.height);
  for (const moves of strokes)
    for (const [key, square] of moves)
      eachIn(key, map, (at, inSquare) => {
        next[at] += square[inSquare];
      });
  return next;
}

const overlap = (a: HeightRect, b: HeightRect) =>
  a.x0 <= b.x1 && b.x0 <= a.x1 && a.z0 <= b.z1 && b.z0 <= a.z1;

/** Adds `rect` to a list whose rectangles do not meet, and joins those that then do. */
export function addRect(rects: HeightRect[], rect: HeightRect) {
  let all = rect;
  for (let n = rects.length - 1; n >= 0; n--) {
    const one = rects[n];
    if (!overlap(one, all)) continue;
    all = {
      x0: Math.min(one.x0, all.x0),
      z0: Math.min(one.z0, all.z0),
      x1: Math.max(one.x1, all.x1),
      z1: Math.max(one.z1, all.z1),
    };
    rects.splice(n, 1);
    // It can meet one that was passed over.
    n = rects.length;
  }
  rects.push(all);
}

/** A shape of the brush, turned clockwise by so many degrees. */
export interface TurnedShape {
  /** As `amountsOf` gives them. */
  amounts: Float32Array;
  angle: number;
}

/** How far a shape reaches from its middle along the map, and what it has of its full amount
 *  at an offset from there, in elmos. */
export function castOf(
  { way = UNTURNED }: BrushPlace,
  radius: number,
  shape?: TurnedShape,
) {
  if (!shape) {
    const within = radius * radius;
    const amount = (dx: number, dz: number) => {
      const away = dx * dx + dz * dz;
      return away < within ? roundAmount(away / within) : 0;
    };
    return { reach: radius, amount };
  }
  // The way of the copy is undone first, so that each copy looks up the very same place.
  const [x, z] = [offsetOf({ x: 1, z: 0 }, way), offsetOf({ x: 0, z: 1 }, way)];
  const { cos, sin } = turnOf(shape.angle);
  const lies = turnOf(
    (way.mirror ? -shape.angle : shape.angle) + 90 * way.turn,
  );
  const amount = (dx: number, dz: number) => {
    const u = dx * x.x + dz * x.z;
    const v = dx * z.x + dz * z.z;
    return amountAt(
      shape.amounts,
      (u * cos + v * sin) / radius,
      (v * cos - u * sin) / radius,
    );
  };
  // A square that is turned reaches further with its corners.
  const reach = radius * (Math.abs(lies.cos) + Math.abs(lies.sin));
  return { reach, amount };
}

/** How much further than its radius Weather sets soil down. */
const SOIL_REACH = 1.6;
/** Out to the radius all soil is set down at one pace, which is this share of that of the cuts
 *  in the middle, and beyond it tapers off. By then about as much is set down as is cut. Faster
 *  towards the middle, it would make the foot of a hill steeper than a unit can climb. */
const SOIL_EVEN = 3;
const SOIL_PACE = 0.55;

/** One stroke of the brush, from when it is pressed until it is let go. */
export class Stroke {
  /** The heights of the whole map as the stroke leaves them. */
  readonly words: Uint16Array;
  /** In elmos and not rounded, or the small steps of a slow brush would be lost. */
  private readonly moved: Float32Array;
  private readonly squares = new Set<number>();
  private readonly acrossSquares: number;
  /** The share of each sample while {@link over} runs, and 0 at all other times. */
  private readonly shares: Float64Array;
  private ends: readonly [number, number] | null = null;
  /** How much of its weathering each sample has had, from 0 to 1. */
  private worn: Float32Array | null = null;
  /** The end of the range that held the ground back, or null. */
  reached: "min" | "max" | null = null;

  /** `under` is the ground without any strokes, and `words` that ground with `changes`. */
  constructor(
    private readonly under: Heights,
    private readonly changes: Int32Array | null,
    private readonly first: Uint16Array,
  ) {
    const words = first;
    this.words = words.slice();
    this.moved = new Float32Array(words.length);
    this.shares = new Float64Array(words.length);
    this.acrossSquares = Math.ceil(under.width / SQUARE);
  }

  /**
   * Moves the ground by `by` elmos in the middle of each place, and by less towards `radius`.
   * A shape says how much less at each place. Where the places reach over each other only the
   * one with the largest share counts, or the ground at the axis of a symmetry would move
   * twice as fast. Answers the rectangle of each that is on the map.
   */
  stamp(
    places: readonly BrushPlace[],
    radius: number,
    by: number,
    shape?: TurnedShape,
  ): HeightRect[] {
    return this.over(places, radius, shape, (_, share) => share * by);
  }

  /**
   * Moves each height towards the mean of those round it, weighted 1, 2, 1 each way. One pass
   * goes all the way to the mean in the middle of the brush. More than one is done as steps
   * of one at most, each from the heights that the last one left.
   */
  smooth(
    places: readonly BrushPlace[],
    radius: number,
    passes: number,
    shape?: TurnedShape,
  ): HeightRect[] {
    const { width, height } = this.under;
    const steps = Math.ceil(passes);
    let rects: HeightRect[] = [];
    for (let step = 0; step < steps; step++)
      rects = this.over(places, radius, shape, (at, share) => {
        const column = at % width;
        const west = column > 0 ? 1 : 0;
        const east = column < width - 1 ? 1 : 0;
        // A sample past the edge is taken to be as high as the one on it.
        const north = at >= width ? width : 0;
        const south = at < width * (height - 1) ? width : 0;
        const here = this.heightAt(at);
        const from = (other: number) => this.heightAt(other) - here;
        // Added in pairs, so that a mirrored sample gets the very same number.
        const sides =
          from(at - west) +
          from(at + east) +
          (from(at - north) + from(at + south));
        const corners =
          from(at - north - west) +
          from(at + south + east) +
          (from(at - north + east) + from(at + south - west));
        return ((2 * sides + corners) / 16) * share * (passes / steps);
      });
    return rects;
  }

  /** Moves each height towards `to`, by `by` elmos at most in the middle of the brush. */
  level(
    places: readonly BrushPlace[],
    radius: number,
    to: number,
    by: number,
    shape?: TurnedShape,
  ): HeightRect[] {
    return this.over(places, radius, shape, (at, share) => {
      const most = share * by;
      return Math.min(most, Math.max(-most, to - this.heightAt(at)));
    });
  }

  /**
   * Has the ground at `to` on the pieces of a deck, with walls round them. `fall` is how much
   * those fall for each sample, straight and along a diagonal. `up` says whether lower ground is
   * raised to that, and `down` whether higher ground is cut. The pieces are all that the stroke
   * has, and `changed` those that came or went since the last time. Round these the ground is
   * worked out anew from what it was before the stroke.
   */
  deck(
    pieces: readonly DeckPiece[],
    changed: readonly DeckPiece[],
    to: number,
    fall: { straight: number; slant: number },
    { up, down }: { up: boolean; down: boolean },
  ): HeightRect[] {
    const { width, height, minHeight: low, maxHeight: high } = this.under;
    if (high <= low) return [];
    const [lowest, highest] = this.range();
    // Past that a wall is beyond all of the ground.
    const most = Math.max(up ? to - lowest : 0, down ? highest - to : 0, 0);
    const reach = Math.ceil(most / fall.straight) + 1;
    const rects: HeightRect[] = [];
    for (const piece of changed) {
      const rect = pieceRect(piece, STEP, reach, width, height);
      if (rect.x0 < rect.x1 && rect.z0 < rect.z1) addRect(rects, rect);
    }
    for (const rect of rects) {
      const across = rect.x1 - rect.x0;
      /** How far the wall has fallen at each sample. */
      const falls = new Float64Array(across * (rect.z1 - rect.z0)).fill(
        Number.POSITIVE_INFINITY,
      );
      for (const piece of pieces) {
        const far = piece.isInside ? 0 : reach;
        const own = pieceRect(piece, STEP, far, width, height);
        const away = awayFrom(piece, STEP);
        const [x0, x1] = [Math.max(rect.x0, own.x0), Math.min(rect.x1, own.x1)];
        const z1 = Math.min(rect.z1, own.z1);
        for (let row = Math.max(rect.z0, own.z0); row < z1; row++)
          for (let column = x0; column < x1; column++) {
            const { straight, slant } = away(column, row);
            const at = (row - rect.z0) * across + column - rect.x0;
            const fallen = Math.max(
              straight * fall.straight,
              slant * fall.slant,
            );
            if (fallen < falls[at]) falls[at] = fallen;
          }
      }
      for (let row = rect.z0; row < rect.z1; row++)
        for (let column = rect.x0; column < rect.x1; column++) {
          const at = row * width + column;
          this.moved[at] = 0;
          this.words[at] = this.first[at];
          const fallen = falls[(row - rect.z0) * across + column - rect.x0];
          if (fallen === Number.POSITIVE_INFINITY) continue;
          const own = this.heightAt(at);
          const least = up ? to - fallen : low;
          const greatest = down ? to + fallen : high;
          const by = Math.min(greatest, Math.max(least, own)) - own;
          // Less is only rounding.
          if (Math.abs(by) > 1 / PER_ELMO / 8) this.move(at, by);
        }
      this.touch(rect);
    }
    return rects;
  }

  /** The lowest and the highest ground before the stroke, in elmos. */
  private range(): readonly [number, number] {
    if (!this.ends) {
      const { minHeight: low, maxHeight: high } = this.under;
      let [least, most] = [65535, 0];
      for (const word of this.first) {
        if (word < least) least = word;
        if (word > most) most = word;
      }
      const heightOf = (word: number) => low + (word / 65535) * (high - low);
      this.ends = [heightOf(least), heightOf(most)];
    }
    return this.ends;
  }

  /**
   * Moves each height by `by` of its weathering in the middle of the brush, and never by more
   * than all of it. `whole` is that in elmos. The edge of the brush can lie across a gully,
   * which would make a step there. So where gentle ground would get steep, it waits until that
   * beside it has moved as far.
   */
  weather(
    places: readonly BrushPlace[],
    radius: number,
    whole: (at: number) => number,
    by: number,
    shape?: TurnedShape,
  ): HeightRect[] {
    this.worn ??= new Float32Array(this.words.length);
    const { worn, moved, words, shares } = this;
    const samples: number[] = [];
    const before: { worn: number; moved: number; word: number }[] = [];
    const wear = (at: number, share: number) => {
      const had = worn[at];
      const has = Math.min(1, had + share * by);
      if (has === had) return 0;
      samples.push(at);
      before.push({ worn: had, moved: moved[at], word: words[at] });
      worn[at] = has;
      return (has - had) * whole(at);
    };
    const rects = [
      ...this.over(places, radius, shape, (at, share) =>
        whole(at) > 0 ? 0 : wear(at, share),
      ),
      // Soil runs on past the ground that it was cut from. The foot of a hill is at the edge of
      // a brush as large as the hill, which has no share there.
      ...this.over(places, radius * SOIL_REACH, shape, (at, share) =>
        whole(at) > 0
          ? wear(at, SOIL_PACE * Math.min(1, share * SOIL_EVEN))
          : 0,
      ),
    ];
    // Free again now. Where each sample is in the two lists, from 1.
    samples.forEach((at, n) => {
      shares[at] = n + 1;
    });
    let steep = this.steepened(rects);
    while (steep.length > 0) {
      for (const middle of steep)
        for (let row = -1; row <= 1; row++)
          for (let along = -1; along <= 1; along++) {
            const at = middle + row * this.under.width + along;
            const n = shares[at] - 1;
            if (n < 0) continue;
            shares[at] = 0;
            worn[at] = before[n].worn;
            moved[at] = before[n].moved;
            words[at] = before[n].word;
          }
      const { width, height } = this.under;
      steep = aroundCell(steep, width, height).filter((at) =>
        this.isSteepened(at),
      );
    }
    for (const at of samples) shares[at] = 0;
    return rects;
  }

  /** The middles of the cells of gentle ground that the stroke has made too steep. */
  private steepened(rects: readonly HeightRect[]): number[] {
    const { width, height } = this.under;
    const found = new Set<number>();
    for (const { x0, z0, x1, z1 } of rects)
      for (let z = Math.max(1, z0 - 1) | 1; z <= z1 && z < height - 1; z += 2)
        for (let x = Math.max(1, x0 - 1) | 1; x <= x1 && x < width - 1; x += 2)
          if (this.isSteepened(z * width + x)) found.add(z * width + x);
    return [...found];
  }

  private isSteepened(at: number): boolean {
    const { first, words } = this;
    const { width, minHeight, maxHeight } = this.under;
    const unit = (maxHeight - minHeight) / 65535;
    // Each word can be out by half, which is no reason to wait.
    const most = GENTLE + unit / STEP;
    return [false, true].some(
      (mirrored) =>
        slopeAt(words, at, width, mirrored, unit) > most &&
        slopeAt(first, at, width, mirrored, unit) <= GENTLE,
    );
  }

  /** Moves each sample under the places by what `by` answers for it. All are answered before
   *  any is moved. */
  private over(
    places: readonly BrushPlace[],
    radius: number,
    shape: TurnedShape | undefined,
    by: (at: number, share: number) => number,
  ): HeightRect[] {
    const { width, height, minHeight: low, maxHeight: high } = this.under;
    if (high <= low) return [];
    const { shares } = this;
    const rects: HeightRect[] = [];
    const samples: number[] = [];
    for (const place of places) {
      const { x, z } = place;
      const { reach, amount } = castOf(place, radius, shape);
      const x0 = Math.max(0, Math.ceil((x - reach) / STEP));
      const x1 = Math.min(width, Math.floor((x + reach) / STEP) + 1);
      const z0 = Math.max(0, Math.ceil((z - reach) / STEP));
      const z1 = Math.min(height, Math.floor((z + reach) / STEP) + 1);
      if (x0 >= x1 || z0 >= z1) continue;
      for (let row = z0; row < z1; row++)
        for (let column = x0; column < x1; column++) {
          const share = amount(column * STEP - x, row * STEP - z);
          const at = row * width + column;
          if (share <= shares[at]) continue;
          if (shares[at] === 0) samples.push(at);
          shares[at] = share;
        }
      rects.push({ x0, z0, x1, z1 });
      this.touch({ x0, z0, x1, z1 });
    }
    const moves = samples.map((at) => by(at, shares[at]));
    for (let n = 0; n < samples.length; n++) {
      shares[samples[n]] = 0;
      this.move(samples[n], moves[n]);
    }
    return rects;
  }

  /** What the stroke changed. Empty where that is nothing. */
  moves(): StrokeMoves {
    const found = new Map<string, Int32Array>();
    for (const square of this.squares) {
      const column = square % this.acrossSquares;
      const key = `${column},${Math.floor(square / this.acrossSquares)}`;
      const values = new Int32Array(SQUARE * SQUARE);
      let any = false;
      eachIn(key, this.under, (at, inSquare) => {
        const value = Math.round(this.moved[at] * PER_ELMO);
        values[inSquare] = value;
        if (value !== 0) any = true;
      });
      if (any) found.set(key, values);
    }
    return found;
  }

  /** A change in elmos that keeps the ground of a sample in the range. */
  private held(at: number, change: number) {
    const { words, minHeight: low, maxHeight: high } = this.under;
    const under = low + (words[at] / 65535) * (high - low);
    return Math.min(high - under, Math.max(low - under, change));
  }

  /** How far a sample is changed now, in elmos. Held, or a change that reaches past the range
   *  would have to be worked off first. */
  private changeAt(at: number) {
    const before = (this.changes?.[at] ?? 0) / PER_ELMO;
    return this.held(at, before + this.moved[at]);
  }

  private heightAt(at: number) {
    const { words, minHeight: low, maxHeight: high } = this.under;
    return low + (words[at] / 65535) * (high - low) + this.changeAt(at);
  }

  private move(at: number, by: number) {
    // Or a change that reaches past the range would be cut with nothing moved.
    if (by === 0) return;
    const { words, minHeight: low, maxHeight: high } = this.under;
    const wanted = this.changeAt(at) + by;
    const change = this.held(at, wanted);
    if (Math.abs(wanted - change) > HELD_BY)
      this.reached = by > 0 ? "max" : "min";
    this.moved[at] = change - (this.changes?.[at] ?? 0) / PER_ELMO;
    const height = low + (words[at] / 65535) * (high - low) + change;
    this.words[at] = wordAt(Math.min(high, Math.max(low, height)), low, high);
  }

  private touch({ x0, z0, x1, z1 }: HeightRect) {
    const last = (end: number) => Math.floor((end - 1) / SQUARE);
    for (let row = Math.floor(z0 / SQUARE); row <= last(z1); row++)
      for (let column = Math.floor(x0 / SQUARE); column <= last(x1); column++)
        this.squares.add(row * this.acrossSquares + column);
  }
}

/** How high the ground of `words` is at a place on the map, in elmos. */
export function heightOn(
  words: Uint16Array,
  { width, height, minHeight, maxHeight }: Omit<Heights, "words">,
  at: MapPoint,
): number {
  const x = Math.min(width - 1, Math.max(0, at.x / STEP));
  const z = Math.min(height - 1, Math.max(0, at.z / STEP));
  const west = Math.min(width - 2, Math.floor(x));
  const north = Math.min(height - 2, Math.floor(z));
  const first = north * width + west;
  const across = x - west;
  const along = (from: number) =>
    words[from] + (words[from + 1] - words[from]) * across;
  const top = along(first);
  const word = top + (along(first + width) - top) * (z - north);
  return minHeight + (word / 65535) * (maxHeight - minHeight);
}
