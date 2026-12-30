/**
 * The outlines of decks (issue #7467). A side that runs at a slant to the cells is a stair of
 * them, which looks like large pixels. Here each side becomes a few long parts, that run along
 * the cells or at 45 degrees to them, as close to the stair as `LOOSE` says.
 *
 * All of it goes by the shape alone and by whole numbers, so that an outline that is turned or
 * mirrored comes out turned or mirrored.
 */

/** The cells of a map, and the level that each has. Where the outline of a deck runs across a
 *  cell from corner to corner, one half has the level `high` and the other `low`. */
export interface DeckCells {
  across: number;
  down: number;
  high: Int32Array;
  low: Int32Array;
  /** Which corner the higher half is at, a number in {@link CORNERS}, or -1 for a whole cell. */
  corner: Int8Array;
}

/** The ways to the corners of a cell, clockwise from the north west. */
export const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;

/** East, south, west and north. The way on the right of each is the next. */
const WAYS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
const right = (way: number) => (way + 1) % 4;

/** How far an outline may leave the stair, in halves of the diagonal of a cell. */
export const LOOSE = 3;

/*
 * What a side costs, of which the cheapest is taken. Chosen by eye on a ridge at 30 degrees and
 * a round lake.
 */
/** Each part, so that a side has few of them. */
const PART = 14;
/** A part along the cells that is only one long, and a slant that crosses only one. */
const SHORT = 40;
const SHORT_SLANT = 6;
/** The cells of a part that is long enough. */
const LONG = 2;
/** A corner that is not cut. */
const SQUARE = 120;

/** An edge between two cells of different levels, with the higher on its right. */
interface Edge {
  from: number;
  to: number;
  way: number;
  high: number;
  low: number;
}

/** A piece of an outline that goes in two ways only: `first` and the one on its right. */
export interface Side {
  /** The corner of a cell where it starts. */
  x: number;
  z: number;
  first: number;
  /** 1 for each edge that goes `first`, and -1 for each that goes right. */
  steps: number[];
  /** How many cells the straight parts at its start and its end need to be long enough. */
  needs: [number, number];
  high: number;
  low: number;
}

function edgesOf(levels: Int32Array, across: number, down: number): Edge[] {
  const corner = (x: number, z: number) => z * (across + 1) + x;
  const edges: Edge[] = [];
  const add = (a: number, b: number, from: number, to: number, way: number) => {
    if (a === b) return;
    // `a` is on the left as it goes from `from` to `to`.
    if (a < b) edges.push({ from, to, way, high: b, low: a });
    else
      edges.push({ from: to, to: from, way: (way + 2) % 4, high: a, low: b });
  };
  for (let z = 0; z < down; z++)
    for (let x = 0; x < across; x++) {
      const own = levels[z * across + x];
      if (x > 0)
        add(levels[z * across + x - 1], own, corner(x, z + 1), corner(x, z), 3);
      if (z > 0)
        add(
          levels[(z - 1) * across + x],
          own,
          corner(x, z),
          corner(x + 1, z),
          0,
        );
    }
  return edges;
}

/** The edges in the order that they join, and whether each such line is closed. A line ends
 *  where three levels meet, and at the edge of the map. It ends too where two decks touch with
 *  their corners, unless `joins` says that they are one. */
function linesOf(
  edges: Edge[],
  joins: boolean,
): { line: Edge[]; isClosed: boolean }[] {
  const out = new Map<number, Edge[]>();
  const into = new Map<number, number>();
  for (const edge of edges) {
    out.set(edge.from, [...(out.get(edge.from) ?? []), edge]);
    into.set(edge.to, (into.get(edge.to) ?? 0) + 1);
  }
  const after = ({ to, way, high, low }: Edge): Edge | null => {
    const next = out.get(to);
    // To the left is on to the other deck.
    if (joins && next?.length === 2)
      return next.find((one) => one.way === (way + 3) % 4) ?? null;
    if (next?.length !== 1 || into.get(to) !== 1) return null;
    return next[0].high === high && next[0].low === low ? next[0] : null;
  };
  const follows = new Set<Edge>();
  for (const edge of edges) {
    const next = after(edge);
    if (next) follows.add(next);
  }
  const seen = new Set<Edge>();
  const lines: { line: Edge[]; isClosed: boolean }[] = [];
  const follow = (first: Edge) => {
    const line: Edge[] = [];
    let edge: Edge | null = first;
    while (edge && !seen.has(edge)) {
      seen.add(edge);
      line.push(edge);
      edge = after(edge);
    }
    lines.push({ line, isClosed: edge === first });
  };
  for (const edge of edges) if (!follows.has(edge)) follow(edge);
  for (const edge of edges) if (!seen.has(edge)) follow(edge);
  return lines;
}

/** Cuts the outlines at the middle of each part that has the deck, or the ground below it, on
 *  both of its ends. Between two of those a side goes in two ways only. */
export function sidesOf(
  levels: Int32Array,
  across: number,
  down: number,
  joins = false,
): Side[] {
  const sides: Side[] = [];
  const edges = edgesOf(levels, across, down);
  for (const { line, isClosed } of linesOf(edges, joins)) {
    const parts: { from: number; length: number }[] = [];
    let turned = 0;
    if (isClosed)
      while (line[turned].way === line[(turned || line.length) - 1].way)
        turned++;
    const ring = [...line.slice(turned), ...line.slice(0, turned)];
    ring.forEach(({ way }, n) => {
      if (n > 0 && ring[n - 1].way === way) parts[parts.length - 1].length++;
      else parts.push({ from: n, length: 1 });
    });
    const wayOf = (n: number) =>
      ring[parts[(n + parts.length) % parts.length].from].way;
    /** Where one side ends and the next starts. */
    const cuts: { to: number; from: number; need: number }[] = [];
    parts.forEach(({ from, length }, n) => {
      if (!isClosed && (n === 0 || n === parts.length - 1)) return;
      const turns = (wayOf(n) - wayOf(n - 1) + 4) % 4;
      if (turns !== (wayOf(n + 1) - wayOf(n) + 4) % 4) return;
      const half = Math.floor((length - 1) / 2);
      // The end of a narrow deck is in the sides on both sides of it, or neither has its corner.
      if (joins && half === 0)
        cuts.push({ to: from + 1, from: from + length - 1, need: 1 });
      // The middle of a part is one cell, or two.
      else
        cuts.push({
          ...{ to: from + half, from: from + length - half },
          need: LONG - (length - 2 * half),
        });
    });
    const add = (from: number, to: number, needs: [number, number]) => {
      const edges: Edge[] = [];
      for (let n = from; n < to; n++) edges.push(ring[n % ring.length]);
      const start = edges[0];
      const other = edges.find(({ way }) => way !== start?.way);
      if (!start || !other) return;
      const first = other.way === right(start.way) ? start.way : other.way;
      sides.push({
        x: start.from % (across + 1),
        z: Math.floor(start.from / (across + 1)),
        ...{ first, needs, high: start.high, low: start.low },
        steps: edges.map(({ way }) => (way === first ? 1 : -1)),
      });
    };
    cuts.forEach((cut, n) => {
      const next = cuts[n + 1];
      if (next) add(cut.from, next.to, [cut.need, next.need]);
      else if (isClosed)
        add(cut.from, cuts[0].to + ring.length, [cut.need, cuts[0].need]);
      else add(cut.from, ring.length, [cut.need, LONG]);
    });
    if (!isClosed)
      add(0, cuts[0]?.to ?? ring.length, [LONG, cuts[0]?.need ?? LONG]);
  }
  return sides;
}

/** A place on a line that is being looked for: how many steps it is from the start, how far to
 *  the side, and how the part that ends there goes. */
interface Place {
  cost: number;
  step: number;
  at: number;
  /** 1 along the first way, -1 along the one on its right, and 0 at a slant. */
  move: number;
  /** How many cells it still needs to be long enough. */
  needs: number;
  before: Place | null;
}

const shortOf = ({ move, needs }: Pick<Place, "move" | "needs">) =>
  needs > 0 ? (move === 0 ? SHORT_SLANT : SHORT) : 0;

/**
 * The cheapest line from the start of a side to its end. Both are told by how far they are to
 * the side of the diagonal at each step. That goes up by one along `first` and down by one along
 * the way on its right, and stays through a slant, which takes two steps. `room` says how far
 * the line may leave the side at each step, down and up.
 */
function cheapest(
  own: readonly number[],
  room: readonly (readonly [number, number])[],
  [atStart, atEnd]: readonly [number, number],
  isMirrored: boolean,
  slantArea: number,
): number[] {
  const count = own.length - 1;
  const places: Map<number, Place>[] = own.map(() => new Map());
  const reach = (place: Place) => {
    const { step, at, move, needs } = place;
    const key = ((at - own[step]) * 3 + move) * (LONG + 1) + needs;
    const other = places[step].get(key);
    if (!other || place.cost < other.cost) places[step].set(key, place);
  };
  reach({
    ...{ cost: 0, step: 0, at: 0, move: own[1], needs: atStart },
    before: null,
  });
  for (let step = 0; step < count; step++)
    for (const place of places[step].values())
      for (const move of [1, 0, -1]) {
        const long = move === 0 ? 2 : 1;
        if (step + long > count) continue;
        const at = place.at + move;
        let cost = place.cost;
        let isIn = true;
        for (let n = step + 1; n <= step + long; n++) {
          const off = at - own[n];
          if (off < -room[n][0] || off > room[n][1]) isIn = false;
          cost += Math.abs(off) * (move === 0 ? slantArea : 1);
        }
        if (!isIn) continue;
        const isSame = move === place.move;
        if (!isSame) {
          cost += PART + shortOf(place);
          if (move !== 0 && place.move !== 0) cost += SQUARE;
        }
        // One that is its own mirror image crosses its middle at a slant.
        if (isMirrored && move !== 0 && step + 1 === count / 2) cost += SQUARE;
        const needs = Math.max(0, (isSame ? place.needs : LONG) - 1);
        reach({
          ...{ cost, step: step + long, at, move, needs },
          before: place,
        });
      }
  const last = own[count] - own[count - 1];
  let best: Place | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const place of places[count].values()) {
    let { cost } = place;
    if (place.move !== last) {
      cost += PART + shortOf(place) + (atEnd > 0 ? SHORT : 0);
      if (place.move !== 0) cost += SQUARE;
    } else if (LONG - place.needs < atEnd) cost += SHORT;
    if (cost < least) [least, best] = [cost, place];
  }
  const line = own.slice();
  for (let place = best; place; place = place.before) {
    line[place.step] = place.at;
    if (place.move === 0 && place.before) line[place.step - 1] = place.at;
  }
  return line;
}

/** The side as it is seen in a mirror, which goes from its end to its start. */
const mirrorOf = (steps: readonly number[]) =>
  steps.map((step) => -step).reverse();

/** Below 0 where `a` comes first, by the first step that differs. */
function order(a: readonly number[], b: readonly number[]): number {
  const at = a.findIndex((step, n) => step !== b[n]);
  return at < 0 ? 0 : a[at] - b[at];
}

/** How far a side is to the side of its diagonal at each step. */
export const alongOf = (steps: readonly number[]) => {
  const all = [0];
  for (const step of steps) all.push(all[all.length - 1] + step);
  return all;
};

/** The line of a side, the same one in a mirror. `slantArea` is what it costs a slant to be a
 *  half of the diagonal of a cell away from the side, for each step. */
export function lineOf(
  { steps, needs }: Side,
  room: readonly (readonly [number, number])[],
  slantArea = 1,
): number[] {
  const own = alongOf(steps);
  const count = steps.length;
  const mirrored = mirrorOf(steps);
  const way = order(steps, mirrored) || needs[1] - needs[0];
  if (way < 0) return cheapest(own, room, needs, false, slantArea);
  if (way > 0) {
    const back = room.slice().reverse();
    const ends = [needs[1], needs[0]] as const;
    const line = cheapest(alongOf(mirrored), back, ends, false, slantArea);
    return own.map((_, step) => line[count - step] + own[count]);
  }
  const both = room.map(([down, up], step) => {
    const other = room[count - step];
    return [Math.min(down, other[0]), Math.min(up, other[1])] as const;
  });
  const line = cheapest(own, both, needs, true, slantArea);
  return line.map((at, step) => (2 * step > count ? line[count - step] : at));
}

/** The cell at a step of a side, so far from its diagonal. */
export function cellAt({ x, z, first }: Side, step: number, at: number) {
  const [along, beside] = [(step - 1 + at) / 2, (step - 1 - at) / 2];
  const [[ax, az], [bx, bz]] = [WAYS[first], WAYS[right(first)]];
  return {
    // Of the corner of the cell that is nearest to the north west.
    x: x + along * ax + beside * bx + Math.min(0, ax + bx),
    z: z + along * az + beside * bz + Math.min(0, az + bz),
  };
}

/** The corner of a cell that the deck of a side is at, a number in {@link CORNERS}. */
export function cornerOf({ first }: Side): number {
  // The deck is on the right, between the way back and the way to the right.
  const [[ax, az], [bx, bz]] = [WAYS[first], WAYS[right(first)]];
  return CORNERS.findIndex(([x, z]) => x === bx - ax && z === bz - az);
}

/** Calls `each` with the cells between a side and its line, and whether each is on the side of
 *  the deck. The line runs across one that is `cut`. */
export function eachBetween(
  side: Side,
  line: readonly number[],
  each: (
    cell: { x: number; z: number },
    is: { deck: boolean; cut: boolean },
  ) => void,
) {
  alongOf(side.steps).forEach((own, step) => {
    if (step === 0 || step === side.steps.length) return;
    const to = line[step];
    for (let at = Math.min(own, to); at <= Math.max(own, to); at++) {
      if ((step + at) % 2 === 0 || (at !== to && at < own === at < to))
        continue;
      each(cellAt(side, step, at), { deck: at <= to, cut: at === to });
    }
  });
}

/** How many cells along a side the smallest deck has. */
export const LEAST = 3;

/** Whether a cell lies in a flat square of the smallest size, whose corners may be cut. */
function isWide(cells: DeckCells, x: number, z: number): boolean {
  const { across, down, high, low, corner } = cells;
  const inside = (at: number, count: number) =>
    Math.min(count - 1, Math.max(0, at));
  const level = high[z * across + x];
  const isFlat = (west: number, north: number) => {
    for (let n = 0; n < LEAST * LEAST; n++) {
      const [column, row] = [n % LEAST, Math.floor(n / LEAST)];
      const at =
        inside(north + row, down) * across + inside(west + column, across);
      const isCorner = column !== 1 && row !== 1;
      if (corner[at] < 0 ? high[at] !== level : !isCorner) return false;
      if (high[at] !== level && low[at] !== level) return false;
    }
    return true;
  };
  for (let north = z - LEAST + 1; north <= z; north++)
    for (let west = x - LEAST + 1; west <= x; west++)
      if (isFlat(west, north)) return true;
  return false;
}

/** The decks as whole cells. */
export const wholeCells = (
  levels: Int32Array,
  across: number,
  down: number,
): DeckCells => ({
  ...{ across, down, high: levels.slice(), low: levels.slice() },
  corner: new Int8Array(levels.length).fill(-1),
});

/**
 * Gives the decks outlines of long parts. A cell that is `fixed` keeps its level. Where two
 * outlines would come too close, both keep nearer to their stairs.
 */
export function straightened(
  levels: Int32Array,
  fixed: Uint8Array,
  across: number,
  down: number,
): DeckCells {
  const sides = sidesOf(levels, across, down);
  const whole = wholeCells(levels, across, down);
  const loose = sides.map(() => LOOSE);
  const roomOf = (side: Side, most: number) =>
    alongOf(side.steps).map((own, step) => {
      const far = (way: number, level: number) => {
        let free = 0;
        if (step === 0 || step === side.steps.length) return 0;
        for (let off = 1; free < most; off += 2) {
          const { x, z } = cellAt(side, step, own + way * off);
          if (x < 0 || z < 0 || x >= across || z >= down) break;
          const at = z * across + x;
          if (fixed[at] || levels[at] !== level) break;
          free = Math.min(most, off + 1);
        }
        return free;
      };
      return [far(-1, side.high), far(1, side.low)] as const;
    });
  const lines = sides.map((side) => lineOf(side, roomOf(side, LOOSE)));

  for (;;) {
    const cells = wholeCells(levels, across, down);
    const { high, low, corner } = cells;
    /** Which sides changed a cell. */
    const by = new Map<number, number[]>();
    sides.forEach((side, n) => {
      const half = cornerOf(side);
      eachBetween(side, lines[n], ({ x, z }, is) => {
        const cell = z * across + x;
        by.set(cell, [...(by.get(cell) ?? []), n]);
        high[cell] = is.deck ? side.high : side.low;
        low[cell] = is.cut ? side.low : high[cell];
        corner[cell] = is.cut ? half : -1;
      });
    });
    const tight = new Set<number>();
    for (const all of by.values())
      if (all.length > 1) for (const n of all) tight.add(n);
    for (let z = 0; z < down; z++)
      for (let x = 0; x < across; x++) {
        const cell = z * across + x;
        if (corner[cell] >= 0 || isWide(cells, x, z)) continue;
        // One that had no room before either is a start in a narrow place.
        if (levels[cell] === high[cell] && !isWide(whole, x, z)) continue;
        for (let row = z - 2; row <= z + 2; row++)
          for (
            let to = Math.max(0, x - 2);
            to <= Math.min(across - 1, x + 2);
            to++
          )
            for (const n of by.get(row * across + to) ?? []) tight.add(n);
      }
    if (tight.size === 0) return cells;
    for (const n of tight) {
      loose[n]--;
      lines[n] = lineOf(sides[n], roomOf(sides[n], loose[n]));
    }
  }
}
