/**
 * The Deck shape of the Sculpt tool (issue #7467): a flat square on the cells of the decks, with
 * walls as steep as theirs. It sets the ground at once, so that neither the time nor the way of a
 * drag changes what comes out.
 */

import type { MapPoint } from "./mapDoc";

/** The side of a cell in elmos, as `decks.ts` has it. */
const CELL = 128;

/** A square of ground by its middle and half its side, in elmos. */
export interface DeckSquare extends MapPoint {
  half: number;
}

/** How many cells a brush is wide. */
const cellsOf = (radius: number) =>
  Math.max(1, Math.round((2 * radius) / CELL));

/** The cells that a brush at a place works on. */
export function deckSquare({ x, z }: MapPoint, radius: number): DeckSquare {
  const cells = cellsOf(radius);
  // An odd number of cells has the middle of one in its middle.
  const off = cells % 2 === 1 ? 0.5 : 0;
  const on = (at: number) => (Math.round(at / CELL - off) + off) * CELL;
  return { x: on(x), z: on(z), half: (cells * CELL) / 2 };
}

/** The squares that a brush works on as it goes from one place to another, each once. They are
 *  those of each cell that the way crosses, so it makes no difference in how many parts it
 *  comes. */
export function deckSquares(
  from: MapPoint,
  to: MapPoint,
  radius: number,
): DeckSquare[] {
  const { x, z } = deckSquare(from, radius);
  /** Where on the way the square becomes another, from 0 to 1. */
  const turns = [0, 1];
  for (const [start, end, middle] of [
    [from.x, to.x, x],
    [from.z, to.z, z],
  ]) {
    const way = end - start;
    // Halfway between the middles of two squares, on from the first.
    const next = middle + (Math.sign(way) * CELL) / 2;
    for (let n = 0; n * CELL < Math.abs(way); n++) {
      const turn = (next + Math.sign(way) * n * CELL - start) / way;
      if (turn < 1) turns.push(turn);
    }
  }
  turns.sort((a, b) => a - b);
  const places = turns.slice(1).map((turn, n) => {
    const share = (turn + turns[n]) / 2;
    return {
      x: from.x + (to.x - from.x) * share,
      z: from.z + (to.z - from.z) * share,
    };
  });
  const squares: DeckSquare[] = [];
  for (const at of [from, ...places, to]) {
    const next = deckSquare(at, radius);
    const last = squares.at(-1);
    if (last?.x !== next.x || last.z !== next.z) squares.push(next);
  }
  return squares;
}

/** The places round a square, from one corner on and back to it. */
export function deckOutline({ x, z, half }: DeckSquare): MapPoint[] {
  const pieces = Math.ceil((2 * half) / 32);
  const places: MapPoint[] = [];
  for (const [fromX, fromZ, wayX, wayZ] of [
    [-1, -1, 1, 0],
    [1, -1, 0, 1],
    [1, 1, -1, 0],
    [-1, 1, 0, -1],
  ])
    for (let n = 0; n < pieces; n++) {
      const along = (2 * n) / pieces;
      places.push({
        x: x + (fromX + wayX * along) * half,
        z: z + (fromZ + wayZ * along) * half,
      });
    }
  return [...places, places[0]];
}
