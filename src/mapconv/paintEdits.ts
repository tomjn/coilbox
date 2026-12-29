/**
 * Moves the paint of a map (issue #7360) with the ground when the map gets another size, a copy
 * of itself beside it, or is made symmetric. Where the rules of Automatic ground are kept off is
 * in squares of the same kind, so all of this is for those too.
 *
 * A value is taken from one other value and never mixed from several, or the edges of the paint
 * would get softer each time. A square that has the same in it as before is the same array.
 */

import type { Extension } from "./bindings";
import { extended } from "./extendSides";
import {
  PAINT_SQUARE,
  PAINT_STEP,
  type PaintSquares,
  PLANE,
  trimmed,
} from "./groundPaint";
import type { MapPoint } from "./mapDoc";
import { type KeepRule, keptBy, keptOf } from "./mirrorPlaced";
import { symmetryCopies } from "./placedCopies";
import type { Resized } from "./resizePlaced";

type MapSides = Resized["from"];

/** The elmos along a side of a square. */
const SIDE = PAINT_SQUARE * PAINT_STEP;

/** The squares that are on a map, with their columns and rows. */
function* onMap(squares: PaintSquares, { width, height }: MapSides) {
  for (const [key, square] of squares) {
    const [column, row] = key.split(",").map(Number);
    if (column < 0 || row < 0) continue;
    if (column * SIDE < width && row * SIDE < height)
      yield { key, column, row, square };
  }
}

/** The squares on the map of the new size. Those of ground that is cut off are gone. */
export function movedPaint(
  squares: PaintSquares,
  { by, from, to }: Resized,
): PaintSquares {
  const moved = new Map<string, Uint8Array>();
  for (const { column, row, square } of onMap(squares, from))
    moved.set(`${column + by.x / SIDE},${row + by.z / SIDE}`, square);
  return new Map([...onMap(moved, to)].map(({ key, square }) => [key, square]));
}

/** A square the other way round from west to east, from north to south, or both. */
function flipped(square: Uint8Array, x: boolean, z: boolean): Uint8Array {
  if (!x && !z) return square;
  const next = new Uint8Array(square.length);
  for (let plane = 0; plane < square.length; plane += PLANE)
    for (let row = 0; row < PAINT_SQUARE; row++) {
      const from = plane + (z ? PAINT_SQUARE - 1 - row : row) * PAINT_SQUARE;
      const to = plane + row * PAINT_SQUARE;
      next.set(square.subarray(from, from + PAINT_SQUARE), to);
      if (x) next.subarray(to, to + PAINT_SQUARE).reverse();
    }
  return next;
}

/** The squares with those of each copy that the map is extended with. */
export function copiedPaint(
  squares: PaintSquares,
  extension: Extension,
  size: MapSides,
): PaintSquares {
  const { resized, own, copies } = extended(extension, size);
  const next = new Map(movedPaint(squares, resized));
  for (const { at } of copies)
    for (const { column, row, square } of onMap(squares, size)) {
      const west = own.x + column * SIDE;
      const north = own.z + row * SIDE;
      const a = at({ x: west, z: north });
      const b = at({ x: west + SIDE, z: north + SIDE });
      const key = `${Math.min(a.x, b.x) / SIDE},${Math.min(a.z, b.z) / SIDE}`;
      next.set(key, flipped(square, b.x < a.x, b.z < a.z));
    }
  return next;
}

/** Where a copy has its values from: the place of that of the first value of the map, and how
 *  far the next one to the east and the next one to the south are from it. All in values. */
interface Source {
  first: MapPoint;
  east: MapPoint;
  south: MapPoint;
}

/** The middle of a value on the map, in elmos. */
const middleOf = (column: number, row: number): MapPoint => ({
  x: (column + 0.5) * PAINT_STEP,
  z: (row + 0.5) * PAINT_STEP,
});

function sourceOf(at: (place: MapPoint) => MapPoint): Source {
  const from = (column: number, row: number) => {
    const { x, z } = at(middleOf(column, row));
    return { x: x / PAINT_STEP, z: z / PAINT_STEP };
  };
  const [first, east, south] = [from(0, 0), from(1, 0), from(0, 1)];
  return {
    first,
    east: { x: east.x - first.x, z: east.z - first.z },
    south: { x: south.x - first.x, z: south.z - first.z },
  };
}

const placeIn = (
  { first, east, south }: Source,
  column: number,
  row: number,
): MapPoint => ({
  x: first.x + column * east.x + row * south.x,
  z: first.z + column * east.z + row * south.z,
});

/**
 * The squares with those of the kept side in place of the others, as `mirroredChanges` does it
 * to the heights. It takes any copy that `symmetryCopies` gives. Where a copy lies between the
 * values it gets the nearest one that is on the kept side. Ground whose source is outside the
 * map keeps what it has.
 *
 * It goes by blocks, which are cut up only where the edge of the kept side goes through them,
 * because a map of 32 by 32 units has 16 million values for each material.
 */
export function mirroredPaint(
  squares: PaintSquares,
  rule: KeepRule,
): PaintSquares {
  const { symmetry, worldWidth, worldHeight } = rule;
  const copies = symmetryCopies(symmetry, worldWidth, worldHeight);
  if (copies.length === 0 || squares.size === 0) return squares;
  const between = copies.some(({ way }) => way.turn % 1 !== 0);
  const isKept = keptBy(rule);
  // The place itself comes first.
  const sources = [(at: MapPoint) => at, ...copies.map(({ at }) => at)].map(
    sourceOf,
  );
  const width = Math.ceil(worldWidth / PAINT_STEP);
  const height = Math.ceil(worldHeight / PAINT_STEP);
  const across = Math.ceil(width / PAINT_SQUARE);
  const down = Math.ceil(height / PAINT_SQUARE);
  const grid = new Array<Uint8Array | undefined>(across * down);
  let longest = 0;
  const map = { width: worldWidth, height: worldHeight };
  for (const { column, row, square } of onMap(squares, map)) {
    grid[row * across + column] = square;
    longest = Math.max(longest, square.length);
  }

  /** The number of the source of a value. */
  const choose = (column: number, row: number) =>
    keptOf(
      sources.map((source) => {
        const { x, z } = placeIn(source, column, row);
        return { x: x * PAINT_STEP, z: z * PAINT_STEP };
      }),
      rule,
    );

  /** Whether there is paint where the values of a square can come from. */
  const hasPaint = (west: number, north: number) =>
    sources.some((source) => {
      const [x0, z0] = [west - 1, north - 1];
      const [x1, z1] = [west + PAINT_SQUARE, north + PAINT_SQUARE];
      const ends = [
        placeIn(source, x0, z0),
        placeIn(source, x1, z0),
        placeIn(source, x0, z1),
        placeIn(source, x1, z1),
      ];
      const range = (values: number[], most: number) => [
        Math.max(0, Math.floor(Math.min(...values) / PAINT_SQUARE)),
        Math.min(most - 1, Math.floor(Math.max(...values) / PAINT_SQUARE)),
      ];
      const [left, right] = range(
        ends.map(({ x }) => x),
        across,
      );
      const [top, bottom] = range(
        ends.map(({ z }) => z),
        down,
      );
      for (let row = top; row <= bottom; row++)
        for (let column = left; column <= right; column++)
          if (grid[row * across + column]) return true;
      return false;
    });

  /** The value nearest to a place on the map that is on the kept side, or nearest of all. */
  const nearest = ({ x, z }: MapPoint): MapPoint => {
    const own = { x: Math.floor(x), z: Math.floor(z) };
    if (isKept(middleOf(own.x, own.z))) return own;
    let best = own;
    let least = Number.POSITIVE_INFINITY;
    for (let row = own.z - 1; row <= own.z + 1; row++)
      for (let column = own.x - 1; column <= own.x + 1; column++) {
        if (column < 0 || row < 0 || column >= width || row >= height) continue;
        const [dx, dz] = [column + 0.5 - x, row + 0.5 - z];
        const away = dx * dx + dz * dz;
        if (away >= least || !isKept(middleOf(column, row))) continue;
        least = away;
        best = { x: column, z: row };
      }
    return best;
  };

  /** Writes a block of the square `to` from one source. */
  const fill = (
    to: Uint8Array,
    source: Source,
    west: number,
    north: number,
    size: number,
  ) => {
    const { east } = source;
    const end = Math.min(width, west + size);
    for (let row = north; row < Math.min(height, north + size); row++) {
      let { x, z } = placeIn(source, west, row);
      let at = (row % PAINT_SQUARE) * PAINT_SQUARE + (west % PAINT_SQUARE);
      for (let column = west; column < end; column++) {
        if (x >= 0 && z >= 0 && x <= width && z <= height) {
          let fromColumn = Math.min(width - 1, Math.floor(x));
          let fromRow = Math.min(height - 1, Math.floor(z));
          // A larger block is far enough from the edge of the kept side.
          if (between && size === 1)
            ({ x: fromColumn, z: fromRow } = nearest({
              x: Math.min(width - 0.5, x),
              z: Math.min(height - 0.5, z),
            }));
          const inRow = fromRow % PAINT_SQUARE;
          const inColumn = fromColumn % PAINT_SQUARE;
          const square =
            grid[
              ((fromRow - inRow) / PAINT_SQUARE) * across +
                (fromColumn - inColumn) / PAINT_SQUARE
            ];
          const from = inRow * PAINT_SQUARE + inColumn;
          for (let plane = 0; plane < to.length; plane += PLANE)
            to[plane + at] = square?.[plane + from] ?? 0;
        }
        at++;
        x += east.x;
        z += east.z;
      }
    }
  };

  /** One square as it becomes, or null where it stays as it is. */
  const remade = (own: Uint8Array | undefined, west: number, north: number) => {
    let made: Uint8Array | null = null;
    // A copy that lies between the values can take one that is beside its source.
    const margin = between ? 1 : 0;
    const work = (column: number, row: number, size: number) => {
      if (column >= width || row >= height) return;
      const far = size - 1 + margin;
      const chosen =
        size === 1
          ? choose(column, row)
          : choose(column - margin, row - margin);
      // The kept side has no hollows, so what holds at the corners holds between them.
      if (
        size > 1 &&
        (choose(column + far, row - margin) !== chosen ||
          choose(column - margin, row + far) !== chosen ||
          choose(column + far, row + far) !== chosen)
      ) {
        const half = size / 2;
        work(column, row, half);
        work(column + half, row, half);
        work(column, row + half, half);
        work(column + half, row + half, half);
        return;
      }
      // Its own values stay.
      if (chosen === 0) return;
      if (!made) {
        made = new Uint8Array(longest);
        if (own) made.set(own);
      }
      fill(made, sources[chosen], column, row, size);
    };
    work(west, north, PAINT_SQUARE);
    return made && trimmed(made);
  };

  const next = new Map<string, Uint8Array>();
  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      const own = grid[row * across + column];
      const [west, north] = [column * PAINT_SQUARE, row * PAINT_SQUARE];
      if (!own && !hasPaint(west, north)) continue;
      const square = remade(own, west, north) ?? own;
      if (!square?.length) continue;
      const isSame =
        own?.length === square.length &&
        square.every((value, at) => value === own[at]);
      next.set(`${column},${row}`, isSame ? own : square);
    }
  return next;
}
