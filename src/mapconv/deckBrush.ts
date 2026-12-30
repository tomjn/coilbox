/**
 * The Deck shape of the Sculpt tool (issue #7467): a flat square on the cells of the decks, with
 * walls as steep as theirs. It sets the ground at once, so that neither the time nor the way of a
 * drag changes what comes out.
 *
 * A drag at a slant crosses a stair of cells. {@link deckPieces} fills its notches, so that each
 * side is a wall of long parts along the cells or at 45 degrees to them (issue #7486). It goes by
 * the cells alone and only adds to them. More cells can change what it added, so a stroke works
 * its ground out from all of them and not from what they were a moment ago.
 */

import type { HeightRect } from "@/lib/mapScene";
import {
  alongOf,
  CORNERS,
  cellAt,
  cornerOf,
  eachBetween,
  LOOSE,
  lineOf,
  type Side,
  sidesOf,
} from "./deckOutlines";
import type { MapPoint } from "./mapDoc";

/** The side of a cell in elmos, as `decks.ts` has it. */
export const CELL = 128;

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

/** The cells of a deck that a stroke has set, by their columns and rows. */
export class DeckCellSet {
  private readonly cells = new Map<string, readonly [number, number]>();

  /** Adds those of a square. Answers whether one of them is new. */
  add({ x, z, half }: DeckSquare): boolean {
    const count = this.cells.size;
    const to = (at: number) => Math.round((at + half) / CELL);
    for (let row = Math.round((z - half) / CELL); row < to(z); row++)
      for (let column = Math.round((x - half) / CELL); column < to(x); column++)
        this.cells.set(`${column},${row}`, [column, row]);
    return this.cells.size > count;
  }

  [Symbol.iterator]() {
    return this.cells.values();
  }
}

/** A cell of a deck, or half of one, with what its walls need. */
export interface DeckPiece {
  /** The column and the row. */
  x: number;
  z: number;
  /** The corner that the half is at, a number in {@link CORNERS}, or -1 for all of the cell. */
  corner: number;
  /** Whether two walls along the cells meet at each of its corners. */
  sharp: readonly boolean[];
  /** Whether there are whole cells all round it, so that it has no wall. */
  isInside: boolean;
}

/** More cells of an arm than this are a wall of its own, and not part of a stair. */
const SHORT = 2;

/** What a slant costs that runs beside its stair, by `lineOf`. Less than for a map of decks, as a
 *  hand is not steady and one more cell would put a bend in the wall. Chosen by eye. */
const SLANT_AREA = 0.25;

/** One of the two walls that meet in a notch. */
interface Arm {
  length: number;
  /** Whether it ends at another wall of the same hollow. */
  isInner: boolean;
  /** How long the wall is that comes after it. */
  beyond: number;
  /** The low cell of the notch that comes after that, or null. */
  next: readonly [number, number] | null;
}

type IsHigh = (x: number, z: number) => boolean;

/** The walls that meet at a corner of a low cell, with the deck on both sides of it. */
function armsAt(x: number, z: number, corner: number, isHigh: IsHigh): Arm[] {
  const [cx, cz] = CORNERS[corner];
  return [
    // One goes along the rows, with the deck beside it to the east or the west, and one along
    // the columns.
    [cx, 0, 0, -cz],
    [0, cz, -cx, 0],
  ].map(([toX, toZ, alongX, alongZ]) => {
    const isLow = (n: number) => !isHigh(x + alongX * n, z + alongZ * n);
    const isBeside = (n: number) =>
      isHigh(x + toX + alongX * n, z + toZ + alongZ * n);
    let length = 1;
    while (isLow(length) && isBeside(length)) length++;
    if (!isLow(length)) return { length, isInner: true, beyond: 0, next: null };
    const [endX, endZ] = [x + alongX * length, z + alongZ * length];
    let beyond = 1;
    const isOn = () =>
      isHigh(
        endX + toX * (beyond + 1) - alongX,
        endZ + toZ * (beyond + 1) - alongZ,
      );
    const isOver = () =>
      isHigh(endX + toX * (beyond + 1), endZ + toZ * (beyond + 1));
    while (isOn() && !isOver()) beyond++;
    const next = isOver()
      ? ([endX + toX * beyond, endZ + toZ * beyond] as const)
      : null;
    return { length, isInner: false, beyond, next };
  });
}

const leastOf = (arms: readonly Arm[]) =>
  arms.reduce((all, { length }) => Math.min(all, length), Infinity);

/** Whether a wall leads to a notch of a stair. */
const leadsOn = ({ next }: Arm, corner: number, isHigh: IsHigh) =>
  next !== null && leastOf(armsAt(...next, corner, isHigh)) <= SHORT;

/** Whether a low cell is where two stairs meet, one cell wide with the deck on three sides. */
function isTip(x: number, z: number, isHigh: IsHigh): boolean {
  const notches = CORNERS.map((_, corner) => corner).filter((corner) => {
    const [cx, cz] = CORNERS[corner];
    return isHigh(x + cx, z) && isHigh(x, z + cz);
  });
  return (
    notches.length === 2 &&
    notches.every((corner) =>
      armsAt(x, z, corner, isHigh).every(
        (arm) =>
          arm.isInner || (arm.length === 1 && leadsOn(arm, corner, isHigh)),
      ),
    )
  );
}

/** Whether a notch is part of a stair, and not a corner that the author made. `wide` is how many
 *  cells the brush is wide. The last square of a drag is no stair. */
function isStair(
  x: number,
  z: number,
  corner: number,
  isHigh: IsHigh,
  wide: number,
): boolean {
  const arms = armsAt(x, z, corner, isHigh).filter(({ isInner }) => !isInner);
  if (leastOf(arms) > SHORT) return false;
  const isJoined = arms.some((arm) => leadsOn(arm, corner, isHigh));
  const isStep = arms.some(
    ({ length, beyond }) => length === 1 && beyond > wide,
  );
  return isJoined || isStep;
}

/** How far the line of a side may go out from it at each step: only along a stair. */
function roomOf(
  side: Side,
  wide: number,
  isHigh: IsHigh,
): (readonly [number, number])[] | null {
  const own = alongOf(side.steps);
  const last = own.length - 1;
  const corner = cornerOf(side);
  /** How many stairs each step is in. It is in two where one goes on as the next. */
  const stairs = own.map(() => 0);
  const kept = new Set<number>();
  for (let step = 1; step < last; step++) {
    if (own[step - 1] < own[step] || own[step + 1] < own[step]) continue;
    const { x, z } = cellAt(side, step, own[step] + 1);
    if (!isStair(x, z, corner, isHigh, wide)) {
      kept.add(step);
      continue;
    }
    let [from, to] = [step, step];
    while (from > 0 && own[from - 1] > own[from]) from--;
    while (to < last && own[to + 1] > own[to]) to++;
    for (let n = from; n <= to; n++)
      stairs[n] += n === from || n === to ? 1 : 2;
  }
  if (stairs.every((count) => count === 0)) return null;
  return own.map((at, step) => {
    if (stairs[step] < 2 || kept.has(step)) return [0, 0] as const;
    let free = 0;
    for (let off = 1; free < LOOSE; off += 2) {
      const { x, z } = cellAt(side, step, at + off);
      if (isHigh(x, z)) break;
      free = Math.min(LOOSE, off + 1);
    }
    return [0, free] as const;
  });
}

/**
 * A deck on these cells, with its stairs filled up to straight walls. `radius` is that of the
 * brush. A notch that is no stair stays, and so does a corner between two walls along
 * the cells.
 */
export function deckPieces(
  cells: Iterable<readonly [number, number]>,
  radius: number,
): DeckPiece[] {
  const all = [...cells];
  if (all.length === 0) return [];
  const [west, north, east, south] = all.reduce(
    ([x0, z0, x1, z1], [x, z]) => [
      Math.min(x0, x),
      Math.min(z0, z),
      Math.max(x1, x),
      Math.max(z1, z),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  // With room for what is filled, and a low cell all round that.
  const [left, top] = [west - LOOSE, north - LOOSE];
  const across = east - left + LOOSE + 1;
  const down = south - top + LOOSE + 1;
  const crossed = new Int32Array(across * down);
  for (const [x, z] of all) crossed[(z - top) * across + x - left] = 1;
  const levels = crossed.map((level, cell) => {
    const [x, z] = [cell % across, Math.floor(cell / across)];
    if (level || x === 0 || z === 0 || x === across - 1 || z === down - 1)
      return level;
    return isTip(x, z, (x, z) => crossed[z * across + x] === 1) ? 1 : 0;
  });
  const isHigh = (x: number, z: number) => levels[z * across + x] === 1;

  const isWhole = Uint8Array.from(levels);
  /** The corners that halves of a cell are at, as bits. */
  const halves = new Uint8Array(levels.length);
  for (const side of sidesOf(levels, across, down, true)) {
    const room = roomOf(side, cellsOf(radius), isHigh);
    if (!room) continue;
    const corner = cornerOf(side);
    eachBetween(side, lineOf(side, room, SLANT_AREA), ({ x, z }, { cut }) => {
      if (cut) halves[z * across + x] |= 1 << corner;
      else isWhole[z * across + x] = 1;
    });
  }

  const pieces: DeckPiece[] = [];
  const isEmpty = (cell: number) => !isWhole[cell] && halves[cell] === 0;
  for (let z = 1; z < down - 1; z++)
    for (let x = 1; x < across - 1; x++) {
      const cell = z * across + x;
      const at = { x: x + left, z: z + top };
      if (isWhole[cell]) {
        const sharp = CORNERS.map(
          ([cx, cz]) =>
            isEmpty(cell + cx) &&
            isEmpty(cell + cz * across) &&
            isEmpty(cell + cz * across + cx),
        );
        const isInside = [-across, 0, across].every(
          (row) =>
            isWhole[cell + row - 1] &&
            isWhole[cell + row] &&
            isWhole[cell + row + 1],
        );
        pieces.push({ ...at, corner: -1, sharp, isInside });
      } else
        CORNERS.forEach((_, corner) => {
          if (halves[cell] & (1 << corner))
            pieces.push({ ...at, corner, sharp: BLUNT, isInside: false });
        });
    }
  return pieces;
}

const BLUNT: readonly boolean[] = CORNERS.map(() => false);

const nameOf = ({ x, z, corner, sharp, isInside }: DeckPiece) =>
  `${x},${z},${corner},${sharp.map(Number).join("")},${isInside}`;

/** The pieces that are in one of two decks only. */
export function changedPieces(
  before: readonly DeckPiece[],
  after: readonly DeckPiece[],
): DeckPiece[] {
  const [old, now] = [before, after].map(
    (pieces) => new Map(pieces.map((piece) => [nameOf(piece), piece])),
  );
  return [
    ...[...old].filter(([name]) => !now.has(name)),
    ...[...now].filter(([name]) => !old.has(name)),
  ].map(([, piece]) => piece);
}

/** The points of a grid that a piece covers, with so many more on each side. A point is `step`
 *  elmos from the next, and the first is at `from`. */
export function pieceRect(
  { x, z }: DeckPiece,
  step: number,
  more: number,
  width: number,
  height: number,
  from = 0,
): HeightRect {
  const first = (at: number) =>
    Math.max(0, Math.ceil((at * CELL - from) / step) - more);
  const last = (at: number, count: number) =>
    Math.min(count, Math.floor(((at + 1) * CELL - from) / step) + 1 + more);
  return {
    x0: first(x),
    z0: first(z),
    x1: last(x, width),
    z1: last(z, height),
  };
}

/**
 * How far a point is from a piece, in steps of a grid: straight to its cell, and to the lines
 * at 45 degrees through its corners or across it. Those count both ways of the diagonal, so a
 * point one step off by each side is two from the line. A sharp corner has no such line.
 */
export function awayFrom({ x, z, corner, sharp }: DeckPiece, step: number) {
  const side = CELL / step;
  const [x0, z0] = [x * side, z * side];
  const [x1, z1] = [x0 + side, z0 + side];
  const cut = CORNERS.map((_, n) => {
    if (sharp[n]) return Number.POSITIVE_INFINITY;
    return corner >= 0 && n === (corner + 2) % 4 ? -side : 0;
  });
  const lines = [
    cut[0] - x0 - z0,
    cut[1] + x1 - z0,
    cut[2] + x1 + z1,
    cut[3] + z1 - x0,
  ];
  return (px: number, pz: number) => ({
    straight: Math.max(0, x0 - px, px - x1, z0 - pz, pz - z1),
    slant: Math.max(
      0,
      -px - pz - lines[0],
      px - pz - lines[1],
      px + pz - lines[2],
      pz - px - lines[3],
    ),
  });
}
