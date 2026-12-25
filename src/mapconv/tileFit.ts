/**
 * Whether terrain tiles fit side by side: the joins on the map that do not, where a tile
 * from the tray fits, and the height that makes a level tile meet its neighbour (issue
 * #6446).
 *
 * All of it goes by the tiles' own edges, as `mc_tile_edges` reads them, and never by
 * ground that is blended already.
 */

import type { TileEdges } from "./bindings";
import type { MapPoint } from "./mapDoc";
import { filledTo } from "./tileBlend";
import {
  NO_TILE,
  type SquareOwners,
  STEP,
  TILE_GRID,
  type TileArea,
} from "./tileGround";
import {
  between,
  NORTH_TO_SOUTH,
  placeOf,
  sides,
  type TileWay,
  UNTURNED,
  WEST_TO_EAST,
  wrongLight,
} from "./tileTurn";

/** From the best to the worst. */
export type Fit = "fits" | "nearly" | "not";
const FITS: readonly Fit[] = ["fits", "nearly", "not"];

/**
 * How far apart two sides can be and still fit, and still nearly fit. The gap is the
 * largest difference in height along the side, in elmos. The colour is the difference
 * between the means of 16 by 8 pixels on each side of the line, in the channel that
 * differs most, averaged over the side.
 *
 * They were measured in the sections of Total Annihilation's six worlds, along the lines
 * of the grid. Inside a section, where the art belongs together:
 *
 * - 84% to 96% of the colours are under 15 apart, and 97% to 100% under 30.
 * - Where the ground steps from one 16 elmos to the next, it is by 3 to 5 at the median in
 *   four of the worlds, and by 11 to 16 at the 90th percentile. Metal has 12 and 25, and
 *   Moon 2 and 8.
 *
 * So a side that fits differs no more than ordinary ground does, and one that nearly fits
 * no more than nearly all of it. Few sides are near a limit: of pairs taken at random, 1%
 * to 9% have a gap from 5 to 16. `how_far_apart_the_sides_of_made_tiles_are` in
 * `tile_edges.rs` measures made tiles.
 */
const LIMITS = [
  { gap: 4, colour: 15 },
  { gap: 16, colour: 30 },
] as const;

/** Heights are kept in 65,536 steps, so equal ones can be this far apart once read. */
const ROUNDING = 0.01;

/** The height samples along a side, with those at its ends. */
const SAMPLES = STEP + 1;
/** The colours along a side, which have three parts each. */
const CELLS = TILE_GRID / 16;

/** One side of a square on a tile, from the north or the west. */
export interface TileSide {
  /** From the tile's base. */
  heights: readonly number[];
  /** The heights one sample in from the side. */
  inside: readonly number[];
  colours: readonly number[];
}

/** The sides of a square, in the order that they are kept in. */
export const WEST = 0;
export const EAST = 1;
export const NORTH = 2;
export const SOUTH = 3;

/** `values` in groups of `size`, from the other end where `turned`. */
function groups(
  values: readonly number[],
  size: number,
  turned: boolean,
): readonly number[] {
  if (!turned) return values;
  const count = values.length / size;
  return values.map(
    (_, at) => values[(count - 1 - Math.floor(at / size)) * size + (at % size)],
  );
}

/** A side of a square of a tile, both as the tile lies. */
export function sideAt(
  edges: TileEdges,
  way: TileWay,
  square: { column: number; row: number },
  side: number,
): TileSide {
  const lying = sides(edges, way);
  const back = between(way, UNTURNED);
  const stored = (x: number, z: number) =>
    placeOf(
      { x: (square.column + x) * TILE_GRID, z: (square.row + z) * TILE_GRID },
      { x: lying.sizeX, z: lying.sizeZ },
      back,
    );
  const far = side % 2;
  const [from, to] =
    side < NORTH
      ? [stored(far, 0), stored(far, 1)]
      : [stored(0, far), stored(1, far)];
  const middle = stored(0.5, 0.5);
  const column = Math.floor(middle.x / TILE_GRID);
  const row = Math.floor(middle.z / TILE_GRID);
  const own =
    from.x === to.x
      ? from.x > middle.x
        ? EAST
        : WEST
      : from.z > middle.z
        ? SOUTH
        : NORTH;
  const turned = from.x > to.x || from.z > to.z;
  const at = (row * (edges.sizeX / TILE_GRID) + column) * 4 + own;
  const pairs = edges.heights.slice(at * SAMPLES * 2, (at + 1) * SAMPLES * 2);
  const colours = edges.colours.slice(at * CELLS * 3, (at + 1) * CELLS * 3);
  return {
    heights: groups(
      pairs.filter((_, n) => n % 2 === 0),
      1,
      turned,
    ),
    inside: groups(
      pairs.filter((_, n) => n % 2 === 1),
      1,
      turned,
    ),
    colours: groups(colours, 3, turned),
  };
}

const read = new WeakMap<TileEdges, Map<string, TileSide[]>>();

/** The sides of every square of a tile as it lies, four to a square and row by row. The
 *  same tile and way have the same ones each time. */
export function sidesOf(edges: TileEdges, way: TileWay): readonly TileSide[] {
  const ways = read.get(edges) ?? new Map<string, TileSide[]>();
  read.set(edges, ways);
  const key = `${way.turn} ${way.mirror}`;
  let all = ways.get(key);
  if (!all) {
    const { sizeX, sizeZ } = sides(edges, way);
    const across = sizeX / TILE_GRID;
    all = Array.from({ length: across * (sizeZ / TILE_GRID) * 4 }, (_, n) => {
      const square = Math.floor(n / 4);
      return sideAt(
        edges,
        way,
        { column: square % across, row: Math.floor(square / across) },
        n % 4,
      );
    });
    ways.set(key, all);
  }
  return all;
}

const rank = (value: number, limit: "gap" | "colour"): number => {
  if (
    limit === "gap"
      ? value <= LIMITS[0].gap + ROUNDING
      : value < LIMITS[0].colour
  )
    return 0;
  return (
    limit === "gap"
      ? value <= LIMITS[1].gap + ROUNDING
      : value < LIMITS[1].colour
  )
    ? 1
    : 2;
};

/** The largest difference in height along two sides, with each tile's base at a height
 *  above the water. A trench between them is filled when the map is compiled, so it is
 *  judged as filled. */
function gapOf(a: TileSide, aBase: number, b: TileSide, bBase: number): number {
  let most = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const inside = Math.min(aBase + a.inside[n], bBase + b.inside[n]);
    const mine = filledTo(aBase + a.heights[n], inside);
    const theirs = filledTo(bBase + b.heights[n], inside);
    most = Math.max(most, Math.abs(mine - theirs));
  }
  return most;
}

function colourOf(a: TileSide, b: TileSide): number {
  let sum = 0;
  for (let n = 0; n < CELLS * 3; n += 3)
    sum += Math.max(
      Math.abs(a.colours[n] - b.colours[n]),
      Math.abs(a.colours[n + 1] - b.colours[n + 1]),
      Math.abs(a.colours[n + 2] - b.colours[n + 2]),
    );
  return sum / CELLS;
}

/** How two sides that lie against each other fit, which is the worse of their heights and
 *  their colours. */
export function sideFit(
  a: { side: TileSide; height: number },
  b: { side: TileSide; height: number },
): { gap: number; colour: number; fit: Fit } {
  const gap = gapOf(a.side, a.height, b.side, b.height);
  const colour = colourOf(a.side, b.side);
  const fit = FITS[Math.max(rank(gap, "gap"), rank(colour, "colour"))];
  return { gap, colour, fit };
}

/** A tile on the map. */
export interface FitTile extends TileArea {
  /** How far above the water its base stands. */
  height: number;
  /** Null where the tile cannot be read, and its joins are not judged. */
  sides: readonly TileSide[] | null;
}

/** The side of the square at a column and row of the map, on the tile it shows. */
function sideOn(
  { x, z, sizeX, sides }: FitTile,
  column: number,
  row: number,
  side: number,
): TileSide | undefined {
  const across = sizeX / TILE_GRID;
  const at = (row - z / TILE_GRID) * across + column - x / TILE_GRID;
  return sides?.[at * 4 + side];
}

/** From a square to the one across each of its sides, with the side it has there. */
const ACROSS = [
  { column: -1, row: 0, theirs: EAST },
  { column: 1, row: 0, theirs: WEST },
  { column: 0, row: -1, theirs: SOUTH },
  { column: 0, row: 1, theirs: NORTH },
] as const;

/** The tile that a square of the map shows, or {@link NO_TILE}. */
const ownerAt = (
  { across, down, squares }: SquareOwners,
  column: number,
  row: number,
) =>
  column < 0 || row < 0 || column >= across || row >= down
    ? NO_TILE
    : squares[row * across + column];

/** A piece of a join, along one side of a square. */
export interface JoinSide {
  from: MapPoint;
  to: MapPoint;
  fit: Fit;
}

/** Where two tiles lie against each other, for as long as they do without a break. */
export interface Join {
  /** The worst of its sides. */
  fit: Fit;
  sides: JoinSide[];
}

/** The joins on the map that do not fit, or only nearly do. */
export function poorJoins(
  owners: SquareOwners,
  tiles: readonly FitTile[],
): Join[] {
  const { across, down, squares } = owners;
  // Most of a map that was filled is one pair of sides.
  const numbers = new Map<TileSide, number>();
  const number = (side: TileSide) => {
    let own = numbers.get(side);
    if (own === undefined) {
      own = numbers.size;
      numbers.set(side, own);
    }
    return own;
  };
  const judged = new Map<string, Fit>();
  const pairs = new Map<string, JoinSide[]>();
  const poor = new Set<string>();
  const look = (
    column: number,
    row: number,
    side: typeof EAST | typeof SOUTH,
  ) => {
    const next = ACROSS[side];
    const mine = squares[row * across + column];
    const theirs = ownerAt(owners, column + next.column, row + next.row);
    if (mine === theirs || mine === NO_TILE || theirs === NO_TILE) return;
    const [a, b] = [tiles[mine], tiles[theirs]];
    const own = sideOn(a, column, row, side);
    const other = sideOn(b, column + next.column, row + next.row, next.theirs);
    if (!own || !other) return;
    const key = `${number(own)} ${number(other)} ${a.height} ${b.height}`;
    let fit = judged.get(key);
    if (!fit) {
      fit = sideFit(
        { side: own, height: a.height },
        { side: other, height: b.height },
      ).fit;
      judged.set(key, fit);
    }
    const [x, z] = [column * TILE_GRID, row * TILE_GRID];
    const far = { x: x + TILE_GRID, z: z + TILE_GRID };
    const from = side === EAST ? { x: far.x, z } : { x, z: far.z };
    const pair = mine < theirs ? `${mine} ${theirs}` : `${theirs} ${mine}`;
    const there = pairs.get(pair);
    if (there) there.push({ from, to: far, fit });
    else pairs.set(pair, [{ from, to: far, fit }]);
    if (fit !== "fits") poor.add(pair);
  };
  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      look(column, row, EAST);
      look(column, row, SOUTH);
    }
  return [...poor]
    .flatMap((pair) => unbroken(pairs.get(pair) ?? []))
    .filter(({ fit }) => fit !== "fits");
}

const worst = (fits: readonly Fit[]): Fit =>
  FITS[Math.max(...fits.map((fit) => FITS.indexOf(fit)))];

/** The sides between two tiles as joins. Something can lie over the middle of one. */
function unbroken(all: readonly JoinSide[]): Join[] {
  const left = new Set(all);
  const meet = (a: JoinSide, b: JoinSide) =>
    [a.from, a.to].some((one) =>
      [b.from, b.to].some((other) => one.x === other.x && one.z === other.z),
    );
  const joins: Join[] = [];
  for (const first of all) {
    if (!left.delete(first)) continue;
    const join = [first];
    for (const side of join)
      for (const other of left)
        if (meet(side, other)) {
          left.delete(other);
          join.push(other);
        }
    joins.push({ fit: worst(join.map((side) => side.fit)), sides: join });
  }
  return joins;
}

/** The height that all of `heights` are at, or null. */
const levelOf = (heights: readonly number[]): number | null =>
  heights.every((height) => Math.abs(height - heights[0]) < ROUNDING)
    ? heights[0]
    : null;

/** The height from its base that a tile has all round, or null where that differs. */
function levelRound(
  all: readonly TileSide[],
  { sizeX, sizeZ }: Pick<TileArea, "sizeX" | "sizeZ">,
): number | null {
  const across = sizeX / TILE_GRID;
  const down = sizeZ / TILE_GRID;
  const round = all.filter((_, n) => {
    const column = Math.floor(n / 4) % across;
    const row = Math.floor(n / 4 / across);
    return [column === 0, column + 1 === across, row === 0, row + 1 === down][
      n % 4
    ];
  });
  return levelOf(round.flatMap(({ heights }) => heights));
}

/**
 * The height that a tile with level edges has to stand at to meet the level tile beside it
 * that it shares the most with, or null where there is none or it does already. Its own
 * copies are to be in `copies`, because they move with it.
 */
export function heightToMatch(
  owners: SquareOwners,
  tiles: readonly FitTile[],
  of: number,
  copies: ReadonlySet<number>,
): number | null {
  const tile = tiles[of];
  if (!tile?.sides || levelRound(tile.sides, tile) === null) return null;
  // How far each neighbour is above the tile, with null where they are not level.
  const beside = new Map<number, { length: number; above: number | null }>();
  for (let row = 0; row < owners.down; row++)
    for (let column = 0; column < owners.across; column++) {
      if (owners.squares[row * owners.across + column] !== of) continue;
      ACROSS.forEach((next, side) => {
        const [c, r] = [column + next.column, row + next.row];
        const other = ownerAt(owners, c, r);
        if (other === NO_TILE || other === of || copies.has(other)) return;
        const own = sideOn(tile, column, row, side);
        const its = sideOn(tiles[other], c, r, next.theirs);
        if (!own || !its) return;
        const [a, b] = [levelOf(own.heights), levelOf(its.heights)];
        const above =
          a === null || b === null
            ? null
            : tiles[other].height + b - tile.height - a;
        const known = beside.get(other);
        if (!known) beside.set(other, { length: 1, above });
        else {
          known.length += 1;
          if (
            above === null ||
            known.above === null ||
            Math.abs(above - known.above) > ROUNDING
          )
            known.above = null;
        }
      });
    }
  let best: { length: number; above: number } | null = null;
  for (const { length, above } of beside.values())
    if (above !== null && length > (best?.length ?? 0))
      best = { length, above };
  if (!best || Math.abs(best.above) <= ROUNDING) return null;
  return Math.round((tile.height + best.above) * 1000) / 1000;
}

/** An empty square of the map that the author wants a tile for. */
export interface Opening {
  column: number;
  row: number;
  owners: SquareOwners;
  tiles: readonly FitTile[];
  /** Whether a square shows nothing that the author placed. */
  isEmpty: (square: number) => boolean;
}

/** A tile that could go there. */
export interface Candidate {
  edges: TileEdges;
  /** Where its base would stand. */
  height: number;
  paintedLight?: boolean;
}

/** The best place for a tile at an opening. */
export interface Spot extends MapPoint {
  way: TileWay;
  fit: Fit;
  /** Whether the light painted in it would come from the wrong side. */
  wrongLight: boolean;
  /** How many sides of a square it would share with its neighbours. */
  shared: number;
}

/** Every way a tile can lie. The two that keep painted light right are first. */
const WAYS: readonly TileWay[] = [
  UNTURNED,
  NORTH_TO_SOUTH,
  { turn: 1, mirror: false },
  { turn: 2, mirror: false },
  { turn: 3, mirror: false },
  WEST_TO_EAST,
  { turn: 1, mirror: true },
  { turn: 3, mirror: true },
];

/** Whether the first of two scores that differs is lower in `a`. */
function better(a: readonly number[], b: readonly number[]): boolean {
  const at = a.findIndex((part, n) => part !== b[n]);
  return at >= 0 && a[at] < b[at];
}

/**
 * The best place for a tile that covers the opening's square, lies on empty squares alone
 * and is beside another tile, or null where there is none. In this order, it is the one
 * that fits best, keeps its light right, is all on the map, shares the most with its
 * neighbours, has their colours and has its middle nearest the square.
 */
export function bestSpot(
  opening: Opening,
  { edges, height, paintedLight }: Candidate,
  ways: readonly TileWay[] = WAYS,
): Spot | null {
  const { owners, tiles, isEmpty } = opening;
  let best: { spot: Spot; score: number[] } | null = null;
  for (const way of ways) {
    const wrong = wrongLight({ paintedLight }, way);
    // Nothing is better than a tile that fits as its light wants it.
    if (wrong && best?.score[0] === 0 && best.score[1] === 0) continue;
    const { sizeX, sizeZ } = sides(edges, way);
    const [wide, high] = [sizeX / TILE_GRID, sizeZ / TILE_GRID];
    const own = sidesOf(edges, way);
    const level = levelRound(own, { sizeX, sizeZ });
    for (let north = opening.row - high + 1; north <= opening.row; north++)
      for (
        let west = opening.column - wide + 1;
        west <= opening.column;
        west++
      ) {
        const off = offMap(owners, isEmpty, { west, north, wide, high });
        if (off === null) continue;
        const found = judge(
          owners,
          tiles,
          { west, north, wide, high },
          { own, height, level },
          best?.score[0] ?? 2,
        );
        if (!found) continue;
        const score = [
          found.rank,
          Number(wrong),
          off,
          -found.length,
          // Up to here, good joins differ too.
          Math.max(LIMITS[0].colour, found.colour),
          Math.abs(west + (wide - 1) / 2 - opening.column) +
            Math.abs(north + (high - 1) / 2 - opening.row),
        ];
        if (best && !better(score, best.score)) continue;
        const spot = {
          x: west * TILE_GRID,
          z: north * TILE_GRID,
          way,
          fit: FITS[found.rank],
          wrongLight: wrong,
          shared: found.length,
        };
        best = { spot, score };
      }
  }
  return best?.spot ?? null;
}

interface Squares {
  west: number;
  north: number;
  wide: number;
  high: number;
}

/** How many of these squares are off the map, or null where one is not empty. */
function offMap(
  { across, down }: SquareOwners,
  isEmpty: (square: number) => boolean,
  { west, north, wide, high }: Squares,
): number | null {
  let off = 0;
  for (let row = north; row < north + high; row++)
    for (let column = west; column < west + wide; column++) {
      if (column < 0 || row < 0 || column >= across || row >= down) off += 1;
      else if (!isEmpty(row * across + column)) return null;
    }
  return off;
}

/** How a tile on these squares would fit those round it, or null where none can be judged
 *  or the fit would be worse than `limit`. */
function judge(
  owners: SquareOwners,
  tiles: readonly FitTile[],
  { west, north, wide, high }: Squares,
  {
    own,
    height,
    level,
  }: { own: readonly TileSide[]; height: number; level: number | null },
  limit: number,
): { rank: number; length: number; colour: number } | null {
  let [length, colours, gap, colour] = [0, 0, 0, 0];
  // The heights of the neighbours' sides, for as long as they are all level.
  let round: number[] | null = level === null ? null : [];
  const look = (column: number, row: number, side: number): boolean => {
    const next = ACROSS[side];
    const [c, r] = [column + next.column, row + next.row];
    const other = tiles[ownerAt(owners, c, r)];
    const its = other && sideOn(other, c, r, next.theirs);
    if (!its) return true;
    const mine = own[((row - north) * wide + column - west) * 4 + side];
    const apart = colourOf(mine, its);
    length += 1;
    colours += apart;
    colour = Math.max(colour, rank(apart, "colour"));
    gap = Math.max(gap, rank(gapOf(mine, height, its, other.height), "gap"));
    const at = round && levelOf(its.heights);
    if (at === null) round = null;
    else round?.push(other.height + at);
    return colour <= limit && (round !== null || gap <= limit);
  };
  for (let row = north; row < north + high; row++)
    if (!look(west, row, WEST) || !look(west + wide - 1, row, EAST))
      return null;
  for (let column = west; column < west + wide; column++)
    if (!look(column, north, NORTH) || !look(column, north + high - 1, SOUTH))
      return null;
  if (length === 0) return null;
  // Match height puts it right.
  if (
    gap === 2 &&
    round &&
    rank(Math.max(...round) - Math.min(...round), "gap") === 0
  )
    gap = 1;
  const worse = Math.max(gap, colour);
  return worse > limit
    ? null
    : { rank: worse, length, colour: colours / length };
}

/** The tiles of a tray in the order to show them at an opening. */
export interface TrayGroup<T> {
  fit: Fit;
  tiles: T[];
}

/**
 * `tiles` by how they fit, the best first. Among those that do, the ones whose light would
 * be wrong are last, and then the ones that share the most with their neighbours are first.
 * A tile that touches a coast at one end fits, and it is not the one that goes on with it.
 * All others keep their order.
 */
export function trayGroups<T>(
  tiles: readonly T[],
  spotOf: (tile: T) => Spot | null,
): TrayGroup<T>[] {
  const spots = tiles.map((tile) => ({ tile, spot: spotOf(tile) }));
  return FITS.map((fit) => {
    const those = spots.filter(({ spot }) => (spot?.fit ?? "not") === fit);
    if (fit !== "not")
      those.sort(
        ({ spot: a }, { spot: b }) =>
          Number(a?.wrongLight) - Number(b?.wrongLight) ||
          (b?.shared ?? 0) - (a?.shared ?? 0),
      );
    return { fit, tiles: those.map(({ tile }) => tile) };
  }).filter((group) => group.tiles.length > 0);
}
