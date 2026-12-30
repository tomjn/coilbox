/**
 * Turns the ground of a map into decks (issue #7467): flat levels, one step apart, with straight
 * slopes between them and corners cut at 45 degrees. The answer is how far each height moves.
 *
 * It works on cells as large as the plates of Metal. Each cell gets the nearest level, a level
 * that has no room for three by three cells goes to one beside it, `deckOutlines.ts` makes the
 * edges straight, and the slopes run outwards and down from the edge of each deck.
 *
 * Mirrored ground gives mirrored moves to the last bit: levels are whole numbers, and a height
 * is worked out of whole samples from the edge of a cell.
 */

import { CORNERS, type DeckCells, LEAST, straightened } from "./deckOutlines";
import { type DeckRamp, planRamps } from "./deckRamps";
import type { Landform, MapPoint, Ramp } from "./mapDoc";
import {
  hasMetal,
  type LaidMaterials,
  METAL,
  shareOf as shareOfMaterials,
} from "./materialsAt";
import { symmetryCopies } from "./placedCopies";
import type { Heights } from "./playability";
import { heightOn, layChanges, PER_ELMO, STEP } from "./strokeHeights";
import type { Symmetry } from "./symmetry";
import { NO_TILE, type SquareOwners, sampleOwner } from "./tileGround";
import { insideRule, keepRules } from "./weather";

/** The side of a cell in elmos, as large as a plate cell of Metal at its first tile size. */
const CELL = 128;
/** The same in samples. */
const SIDE = CELL / STEP;
/** The cells of the smallest deck. One of three by three alone reads as a crumb. */
const LEAST_CELLS = 12;
/** The same of a deeper part in the floor of a lake. Only its sides in the shade show through the
 *  water, so a small one reads as a mark on the floor. */
const LEAST_DEEP_CELLS = 36;

/** What the author can set, and what it is at first: the numbers of Total Annihilation's metal
 *  maps, where decks are 116 apart and slopes 57 degrees. */
export const FIRST_STEP = 116;
export const FIRST_ANGLE = 57;
export const STEPS = { least: 16, most: 1000 } as const;
export const ANGLES = { least: 20, most: 80 } as const;

/** The flat ground that a start or a metal spot keeps to each side, in elmos. The largest
 *  extractor is six build squares wide. */
const FLAT = 48;
/** So many cells from where the ground has changed, decks that are there already can change with
 *  it. Two outlines come together again within that. */
const NEARBY = 3;
/** One in so many heights is enough to tell where the ground lies. */
const SOME = 4;
/** So many times the edges are looked over that a slope hides. */
const TURNS = 6;
/** A ramp whose end is further than this from the ground has a step there, in elmos. */
const APART = STEP;

export interface DecksJob {
  /** The ground with what was sculpted, without ramps and paths. */
  heights: Heights;
  /** Which squares show a tile, or null without tiles. */
  tiles: SquareOwners | null;
  materials: LaidMaterials;
  /** What the decks of one side are copied by. Never one of any angle. */
  symmetry: Symmetry;
  /** The starts and the metal spots, which stay flat. */
  places: readonly MapPoint[];
  /** The ramps and paths that are there. */
  landforms: readonly Landform[];
  /** Whether ramps are added between the decks, and the steepest that every tank climbs, in
   *  degrees. */
  addRamps: boolean;
  climb: number;
  /** How far apart two decks are, in elmos. */
  step: number;
  /** How steep the slopes are, in degrees. */
  angle: number;
}

export interface Decks {
  /** How far each height moves, in 1/64 of an elmo. */
  moves: Int32Array;
  /** Whether nothing can move, because no cell is all metal. */
  isHeld: boolean;
  /** How many of the places do not stand flat. */
  sloped: number;
  /** The ramps between the decks, without their copies. */
  ramps: DeckRamp[];
  /** How many decks no tank gets to from the others. */
  cutOff: number;
  /** The line round each of those, as pieces of two places each. */
  cutOffEdges: MapPoint[][];
  /** How many of the author's ramps have an end that does not meet the ground. */
  rampsOff: number;
  /** Whether more than half of the water is gone. */
  isDrier: boolean;
}

/** What the decks are made for, without paint of ramps and paths, which go over them, and
 *  without a painted sea floor, under which the ground is the same. */
const underLandforms = (materials: LaidMaterials): LaidMaterials => ({
  ...materials,
  floorIsPainted: false,
  landforms: { order: [], squares: new Map() },
});

/** Whether a map has ground that decks can be made of. */
export const canHaveDecks = (materials: LaidMaterials): boolean =>
  hasMetal(underLandforms(materials));

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** The samples from `x0` to `x1` and from `z0` to `z1`, both ends too. */
interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** The map as cells. */
interface Grid {
  /** The samples. */
  width: number;
  height: number;
  /** The cells. */
  across: number;
  down: number;
}

const rectOf = (cell: number, { across }: Grid): Rect => {
  const x0 = (cell % across) * SIDE;
  const z0 = Math.floor(cell / across) * SIDE;
  return { x0, z0, x1: x0 + SIDE, z1: z0 + SIDE };
};

/** The ground that stays, as cells of level 1, and the rest of level 0. A cell stays if some of
 *  it shows a tile or is not metal, or if there is no room for a deck beside such ones. The
 *  edge is as straight as that of a deck, which takes some more metal in. */
function heldGround(job: DecksJob, grid: Grid): DeckCells {
  const { heights, tiles, materials } = job;
  const held = new Uint8Array(grid.across * grid.down);
  const ground = { ...underLandforms(materials), heights, tiles };
  const shareAt = shareOfMaterials(ground, METAL);
  for (let cell = 0; cell < held.length; cell++) {
    const { x0, z0, x1, z1 } = rectOf(cell, grid);
    search: for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const isTiled = tiles !== null && sampleOwner(tiles, x, z) !== NO_TILE;
        if (!isTiled && shareAt(x * STEP, z * STEP) >= 0.5) continue;
        held[cell] = 1;
        break search;
      }
  }
  const { across, down } = grid;
  const kept = new Int32Array(held.length).fill(1);
  for (let z = 0; z <= down - LEAST; z++)
    for (let x = 0; x <= across - LEAST; x++) {
      const square = squareAt(x, z, grid);
      if (square.some((cell) => held[cell])) continue;
      for (const cell of square) kept[cell] = 0;
    }
  return straightened(kept, Uint8Array.from(kept), across, down);
}

/** The cells of the smallest flat square from one on. Past the edge the map goes on as it
 *  ends. */
function squareAt(x: number, z: number, { across, down }: Grid): number[] {
  const cells: number[] = [];
  for (let row = z; row < z + LEAST; row++)
    for (let to = x; to < x + LEAST; to++)
      cells.push(clamp(row, 0, down - 1) * across + clamp(to, 0, across - 1));
  return cells;
}

/** The levels that a map has, by a number that is below 0 for basins. */
interface Levels {
  heightOf: (level: number) => number;
  /** The level nearest to a height, of those on its own side of the water. */
  nearest: (height: number, isWet: boolean) => number;
  /** The highest level that is not over a height. */
  under: (height: number) => number;
  /** How much of a cell is under water for it to be part of a basin. */
  wetShare: number;
  /** How much a slope falls with each sample, straight and along a diagonal. */
  straight: number;
  slant: number;
}

/** How many of the most common heights can be those of decks that are there already. */
const MOST_COMMON = 8;

/** The heights that most of the dry ground has, the most common first. Those of the sea floor
 *  where nothing is dry. */
function commonHeights(
  map: Heights,
  held: Uint8Array,
  banks: Banks | null,
  grid: Grid,
): number[] {
  const { words, minHeight: low, maxHeight: high } = map;
  const heightOf = (word: number) => low + (word / 65535) * (high - low);
  const counts = new Uint32Array(65536);
  for (let cell = 0; cell < held.length; cell++) {
    if (held[cell]) continue;
    const { x0, z0, x1, z1 } = rectOf(cell, grid);
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const at = z * grid.width + x;
        if (!banks || banks.share[at] === 0) counts[words[at]]++;
      }
  }
  // Where all of it is a bank, that is all there is to go by.
  if (banks && counts.every((count) => count === 0))
    return commonHeights(map, held, null, grid);
  const isDry = counts.some((count, word) => count > 0 && heightOf(word) > 0);
  /** The words in each {@link STEP} elmos that are there, and how often they are. */
  const bins = new Map<number, { words: number[]; count: number }>();
  for (let word = 0; word < counts.length; word++) {
    if (counts[word] === 0 || heightOf(word) > 0 !== isDry) continue;
    const at = Math.floor(heightOf(word) / STEP);
    const bin = bins.get(at) ?? { words: [], count: 0 };
    bin.words.push(word);
    bin.count += counts[word];
    bins.set(at, bin);
  }
  return [...bins.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, MOST_COMMON)
    .map(({ words, count }) => {
      // The middle one of them, so that a plain does not move.
      let seen = 0;
      const middle = words.find((word) => {
        seen += counts[word];
        return 2 * seen >= count;
      });
      return heightOf(middle ?? words[0]);
    });
}

/** How far a wall falls with each sample. A step takes whole samples, so that it starts and ends
 *  on one. */
export const fallOf = (step: number, angle: number) =>
  step /
  Math.max(1, Math.round(step / Math.tan((angle * Math.PI) / 180) / STEP));

/** The same for each sample along a diagonal to a wall at 45 degrees. */
export function slantFallOf(step: number, angle: number): number {
  const run = Math.round(step / fallOf(step, angle));
  return step / Math.round(run * Math.SQRT2);
}

/** Whether none of a map can be under water. */
const hasNoWater = ({ minHeight }: Pick<Heights, "minHeight">) =>
  minHeight >= 0;

/**
 * The levels where a deck at the height `common` stays as high as it is, and the others are whole
 * steps from it. None is close to the water, or the shore would run where the ground happens to
 * dip under it: land is a quarter of a step above it, and a basin half a step below. A map whose
 * lowest height is not under the water has no shore, and nothing on it has to rise.
 */
function levelsFrom(
  common: number,
  { heights, step, angle }: DecksJob,
): Levels {
  const { minHeight: low, maxHeight: high } = heights;
  const straight = fallOf(step, angle);
  // A word is not as fine as a height, so what is just under a step counts as one.
  const rest = common - Math.floor((common + 0.5) / step) * step;
  const lift = hasNoWater(heights)
    ? 0
    : Math.max(0, Math.ceil((step / 4 - 0.5 - rest) / straight));
  const first = Math.min(high, rest + lift * straight);
  // The others rise with the lowest one where that is the one to keep.
  const over = common + 0.5 < step ? first : rest;
  // The slope from the lowest deck to the basin is whole samples wide too.
  const deep =
    common < 0
      ? -common - Math.floor((0.5 - common - step / 2) / step) * step
      : Math.ceil((first + step / 2 - 0.5) / straight) * straight - first;
  const least = Math.max(0, Math.ceil((low - over - 0.5) / step));
  const most = Math.max(least, Math.floor((high - over + 0.5) / step));
  const deepest = Math.min(-1, -1 - Math.floor((-low - deep + 0.5) / step));
  const heightAt = (level: number) => {
    if (level < 0) return step * (level + 1) - deep;
    return level === 0 ? first : over + step * level;
  };
  return {
    heightOf: heightAt,
    under: (height) => {
      let level = most;
      while (level > deepest && heightAt(level) > height) level--;
      return level;
    },
    nearest: (height, isWet) =>
      isWet
        ? Math.max(
            deepest,
            -1 - Math.max(0, Math.round((-height - deep) / step)),
          )
        : clamp(Math.round((height - over) / step), least, most),
    // The shore is on the slope, that far into the cells of the basin.
    wetShare: clamp(0.5 - first / straight / SIDE, 0.1, 0.5),
    straight,
    slant: slantFallOf(step, angle),
  };
}

/** Of the levels that each common height gives, those that fit most. */
function levelsOf(
  common: number[],
  job: DecksJob,
  countOf: (levels: Levels) => number,
): Levels {
  let best = levelsFrom(common[0] ?? 0, job);
  let most = countOf(best);
  for (const height of common.slice(1)) {
    const levels = levelsFrom(height, job);
    const count = countOf(levels);
    if (count > most) [best, most] = [levels, count];
  }
  return best;
}

/** How much of a cell is on a level or above it. */
const NOT_ON = 0;
const HALF_ON = 1;
const ALL_ON = 2;

/** The part of a surface that one cell makes. */
interface Piece {
  level: number;
  column: number;
  row: number;
}

/** The ground of a map as decks, before it meets what is held. */
class Surface {
  private readonly lowest: number;
  private readonly highest: number;

  constructor(
    private readonly cells: DeckCells,
    private readonly levels: Levels,
    private readonly width: number,
  ) {
    this.lowest = cells.low.reduce((least, level) => Math.min(least, level));
    this.highest = cells.high.reduce((most, level) => Math.max(most, level));
  }

  /** Past the edge the map goes on as it ends. */
  private shareOn(level: number, column: number, row: number): number {
    const { across, down, high, low } = this.cells;
    const at = clamp(row, 0, down - 1) * across + clamp(column, 0, across - 1);
    if (low[at] >= level) return ALL_ON;
    return high[at] >= level ? HALF_ON : NOT_ON;
  }

  /** Writes the heights of a part of the map. */
  lay(into: Float64Array, rect: Rect) {
    const { levels, lowest, highest, width } = this;
    const { across, down } = this.cells;
    /** How far a level reaches until it is down on another. */
    const reachTo = (level: number, under: number) =>
      Math.ceil(
        (levels.heightOf(level) - levels.heightOf(under)) / levels.straight,
      );
    const ground = levels.heightOf(lowest);
    for (let z = rect.z0; z <= rect.z1; z++)
      into.fill(ground, z * width + rect.x0, z * width + rect.x1 + 1);
    for (let level = lowest + 1; level <= highest; level++) {
      const reach = reachTo(level, lowest);
      const from = (at: number) => Math.max(0, Math.floor((at - reach) / SIDE));
      const to = (at: number, count: number) =>
        Math.min(count - 1, Math.floor((at + reach) / SIDE));
      for (let row = from(rect.z0); row <= to(rect.z1, down); row++)
        for (
          let column = from(rect.x0);
          column <= to(rect.x1, across);
          column++
        ) {
          const share = this.shareOn(level, column, row);
          if (share === NOT_ON) continue;
          const piece = { level, column, row };
          if (share === ALL_ON && this.isInside(piece))
            this.layFlat(into, rect, piece);
          else {
            // Its slope ends on the lowest deck near it. Further out the slope of that is higher.
            let [own, under] = [0, level];
            for (let next = level - 1; next < under; ) {
              under = next;
              own = reachTo(level, under);
              next = this.lowestIn(piece, Math.ceil(own / SIDE), under);
            }
            this.layPiece(into, rect, piece, own, share);
          }
        }
    }
  }

  /** The lowest level so many cells round one, or `least` where that is lower. */
  private lowestIn({ column, row }: Piece, wide: number, least: number) {
    const { across, down, low } = this.cells;
    const south = Math.min(down - 1, row + wide);
    const east = Math.min(across - 1, column + wide);
    let lowest = least;
    for (let z = Math.max(0, row - wide); z <= south; z++)
      for (let x = Math.max(0, column - wide); x <= east; x++)
        if (low[z * across + x] < lowest) lowest = low[z * across + x];
    return lowest;
  }

  private isInside({ level, column, row }: Piece): boolean {
    for (let z = row - 1; z <= row + 1; z++)
      for (let x = column - 1; x <= column + 1; x++)
        if (this.shareOn(level, x, z) !== ALL_ON) return false;
    return true;
  }

  private layFlat(
    into: Float64Array,
    rect: Rect,
    { level, column, row }: Piece,
  ) {
    const height = this.levels.heightOf(level);
    const x0 = Math.max(rect.x0, column * SIDE);
    const x1 = Math.min(rect.x1, (column + 1) * SIDE);
    const z1 = Math.min(rect.z1, (row + 1) * SIDE);
    if (x0 > x1) return;
    for (let z = Math.max(rect.z0, row * SIDE); z <= z1; z++)
      into.fill(height, z * this.width + x0, z * this.width + x1 + 1);
  }

  /** A cell or half of one, and the slopes that fall away from it. */
  private layPiece(
    into: Float64Array,
    rect: Rect,
    { level, column, row }: Piece,
    reach: number,
    share: number,
  ) {
    const { straight, slant } = this.levels;
    const height = this.levels.heightOf(level);
    const [x0, z0] = [column * SIDE, row * SIDE];
    const [x1, z1] = [x0 + SIDE, z0 + SIDE];
    const own = this.cells.corner[row * this.cells.across + column];
    /** Where the corner across from the half that is on is cut off. */
    const cut = CORNERS.map((_, corner) =>
      share === HALF_ON && corner === (own + 2) % 4 ? SIDE : 0,
    );
    // How far along each diagonal the cell goes.
    const northWest = -x0 - z0 - cut[0];
    const northEast = x1 - z0 - cut[1];
    const southEast = x1 + z1 - cut[2];
    const southWest = z1 - x0 - cut[3];
    const west = Math.max(rect.x0, x0 - reach);
    const east = Math.min(rect.x1, x1 + reach);
    const south = Math.min(rect.z1, z1 + reach);
    for (let z = Math.max(rect.z0, z0 - reach); z <= south; z++)
      for (let x = west; x <= east; x++) {
        const beside = Math.max(0, x0 - x, x - x1, z0 - z, z - z1);
        const past = Math.max(
          -x - z - northWest,
          x - z - northEast,
          x + z - southEast,
          z - x - southWest,
        );
        const at = z * this.width + x;
        const here = height - Math.max(beside * straight, past * slant);
        if (here > into[at]) into[at] = here;
      }
  }
}

/** The cells beside one, corners too, that are on the map. */
function besides(cell: number, { across, down }: Grid): number[] {
  const [x, z] = [cell % across, Math.floor(cell / across)];
  const cells: number[] = [];
  for (let row = Math.max(0, z - 1); row <= Math.min(down - 1, z + 1); row++)
    for (let to = Math.max(0, x - 1); to <= Math.min(across - 1, x + 1); to++)
      if (row !== z || to !== x) cells.push(row * across + to);
  return cells;
}

/** How wide the slope is from a deck to the ground that is held, in samples: two cells. Over one
 *  a rise of less than a step is so steep that a look gives it ribs, and it reads as a wall
 *  that stands alone. */
const BANK = 2 * SIDE;

/** A held cell, or half of one. */
interface HeldPart extends Rect {
  /** The way to that corner, or null for all of the cell. */
  corner: readonly [number, number] | null;
}

function heldParts(ground: DeckCells, grid: Grid): HeldPart[] {
  const parts: HeldPart[] = [];
  ground.high.forEach((is, cell) => {
    if (!is) return;
    const corner = ground.corner[cell];
    parts.push({
      ...rectOf(cell, grid),
      corner: corner < 0 ? null : CORNERS[corner],
    });
  });
  return parts;
}

/** How far a sample is from a part, and how high the ground is where it is nearest. */
function toPart(
  { x0, z0, x1, z1, corner }: HeldPart,
  x: number,
  z: number,
  heightAt: (x: number, z: number) => number,
): { away: number; height: number } {
  const [toX, toZ] = [clamp(x, x0, x1), clamp(z, z0, z1)];
  const [far, side] = [Math.abs(x - toX), Math.abs(z - toZ)];
  const away = Math.max(far, side, (far + side) * Math.SQRT1_2);
  if (!corner) return { away, height: heightAt(toX, toZ) };
  const [east, south] = corner;
  // How far it is past the line across the cell, in steps along both sides.
  const past =
    (east < 0 ? x - x0 : x1 - x) + (south < 0 ? z - z0 : z1 - z) - SIDE;
  if (past <= 0) return { away, height: heightAt(toX, toZ) };
  const [less, more] = [Math.floor(past / 2), Math.ceil(past / 2)];
  const back = (alongX: number, alongZ: number) =>
    heightAt(
      clamp(x + east * alongX, x0, x1),
      clamp(z + south * alongZ, z0, z1),
    );
  return {
    away: Math.max(away, past * Math.SQRT1_2),
    height: (back(less, more) + back(more, less)) / 2,
  };
}

/** What the held cells do to the ground: at each sample how much of it is theirs, and how high
 *  that is. Theirs is all of it where they are, and it goes down evenly over {@link BANK}. */
interface Banks {
  share: Float64Array;
  height: Float64Array;
}

function banksOf(before: Float64Array, held: DeckCells, grid: Grid): Banks {
  const { width, height } = grid;
  const heightAt = (x: number, z: number) => before[z * width + x];
  const still = new Uint8Array(before.length);
  /** What the heights of the parts come to by their shares, the shares, and the nearest. */
  const sums = new Float64Array(before.length);
  const shares = new Float64Array(before.length);
  const nearest = new Float64Array(before.length).fill(BANK);
  for (const part of heldParts(held, grid)) {
    const south = Math.min(height - 1, part.z1 + BANK);
    const east = Math.min(width - 1, part.x1 + BANK);
    for (let z = Math.max(0, part.z0 - BANK); z <= south; z++)
      for (let x = Math.max(0, part.x0 - BANK); x <= east; x++) {
        const at = z * width + x;
        if (still[at]) continue;
        const { away, height: own } = toPart(part, x, z, heightAt);
        if (away === 0) still[at] = 1;
        if (away === 0 || away >= BANK) continue;
        const share = (BANK - away) / away;
        sums[at] += share * own;
        shares[at] += share;
        nearest[at] = Math.min(nearest[at], away);
      }
  }
  return {
    share: nearest.map((away, at) => (still[at] ? 1 : 1 - away / BANK)),
    height: sums.map((sum, at) =>
      still[at] || shares[at] === 0 ? before[at] : sum / shares[at],
    ),
  };
}

/** The middle of a cell in elmos. */
const middleIn = (cell: number, { across }: Grid): MapPoint => ({
  x: ((cell % across) + 0.5) * CELL,
  z: (Math.floor(cell / across) + 0.5) * CELL,
});
const cellIn = ({ x, z }: MapPoint, { across, down }: Grid) =>
  clamp(Math.floor(z / CELL), 0, down - 1) * across +
  clamp(Math.floor(x / CELL), 0, across - 1);

/** Has the levels of the side whose ground moves most on every side. */
function onEverySide(
  cells: Int32Array,
  movesOf: (cell: number) => number,
  symmetry: Symmetry,
  grid: Grid,
) {
  if (symmetry === "none") return;
  const world = {
    worldWidth: (grid.width - 1) * STEP,
    worldHeight: (grid.height - 1) * STEP,
  };
  let most = -1;
  let inside = (_: MapPoint) => 0;
  for (const rule of keepRules(symmetry, world)) {
    const far = insideRule(rule);
    let sum = 0;
    for (let cell = 0; cell < cells.length; cell++)
      if (far(middleIn(cell, grid)) > 0) sum += movesOf(cell);
    if (sum > most) [most, inside] = [sum, far];
  }
  const copies = symmetryCopies(symmetry, world.worldWidth, world.worldHeight);
  const own = cells.slice();
  for (let cell = 0; cell < cells.length; cell++) {
    const middle = middleIn(cell, grid);
    let furthest = Number.NEGATIVE_INFINITY;
    for (const at of [middle, ...copies.map((copy) => copy.at(middle))]) {
      const far = inside(at);
      const level = own[cellIn(at, grid)];
      // Two that are as far lie on the line between two sides.
      if (far > furthest + 1e-6) [furthest, cells[cell]] = [far, level];
      else if (far > furthest - 1e-6)
        cells[cell] = Math.min(cells[cell], level);
    }
  }
}

/** How many cells a pad goes past that of its place at most, where a high wall comes close. */
const WIDEST = 3;

/** The cells round a start or a metal spot, and the level that they get. */
interface Pad {
  place: MapPoint;
  level: number;
  /** How many cells it goes past that of the place. */
  wide: number;
}

const NONE = -(2 ** 31);

/** Gives each cell of a pad its level. The cells next to a place win over those further from
 *  another, and then the lower of two, whichever comes first. Answers which cells those are. */
function layPads(
  cells: Int32Array,
  pads: readonly Pad[],
  { across, down }: Grid,
): Uint8Array {
  const own = new Map<number, number>();
  const layTo = (wide: number) => {
    const laid = new Map<number, number>();
    for (const { place, level } of pads.filter((pad) => pad.wide >= wide)) {
      // A place on the line between two cells is in both.
      const from = (at: number) => Math.max(0, Math.ceil(at / CELL) - 1 - wide);
      const to = (at: number, count: number) =>
        Math.min(count - 1, Math.floor(at / CELL) + wide);
      for (let row = from(place.z); row <= to(place.z, down); row++)
        for (let x = from(place.x); x <= to(place.x, across); x++) {
          const cell = row * across + x;
          laid.set(cell, Math.min(laid.get(cell) ?? level, level));
        }
    }
    for (const [cell, level] of laid) own.set(cell, level);
  };
  for (let wide = WIDEST; wide > 0; wide--) layTo(wide);
  const isPad = new Uint8Array(cells.length);
  for (const [cell, level] of own) {
    cells[cell] = level;
    isPad[cell] = 1;
  }
  return isPad;
}

/** Gives each cell of {@link NONE} the level of the nearest one that has any, and the lower of
 *  two that are as near, or the higher. */
function fill(cells: Int32Array, { across, down }: Grid, pick = Math.min) {
  let ring = [...cells.keys()].filter((cell) => cells[cell] === NONE);
  while (ring.length > 0) {
    const found: [number, number][] = [];
    ring = ring.filter((cell) => {
      const x = cell % across;
      const beside = [
        x > 0 ? cells[cell - 1] : NONE,
        x < across - 1 ? cells[cell + 1] : NONE,
        cell >= across ? cells[cell - across] : NONE,
        cell < across * (down - 1) ? cells[cell + across] : NONE,
      ].filter((level) => level !== NONE);
      if (beside.length === 0) return true;
      found.push([cell, pick(...beside)]);
      return false;
    });
    if (found.length === 0) return;
    for (const [cell, level] of found) cells[cell] = level;
  }
}

/** The cells that are joined to one another, by a side, in groups. */
function groupsOf(isIn: (cell: number) => boolean, { across, down }: Grid) {
  const seen = new Uint8Array(across * down);
  const groups: number[][] = [];
  for (let first = 0; first < seen.length; first++) {
    if (seen[first] || !isIn(first)) continue;
    const group = [first];
    seen[first] = 1;
    for (const cell of group) {
      const x = cell % across;
      const beside = [
        x > 0 ? cell - 1 : -1,
        x < across - 1 ? cell + 1 : -1,
        cell - across,
        cell < across * (down - 1) ? cell + across : -1,
      ];
      for (const to of beside) {
        if (to < 0 || seen[to] || !isIn(to)) continue;
        seen[to] = 1;
        group.push(to);
      }
    }
    groups.push(group);
  }
  return groups;
}

/** Only the cells of a set that lie in a square of three by three of it. */
function inSquares(set: Uint8Array, grid: Grid): Uint8Array {
  const kept = new Uint8Array(set.length);
  for (let z = 1 - LEAST; z < grid.down; z++)
    for (let x = 1 - LEAST; x < grid.across; x++) {
      const square = squareAt(x, z, grid);
      if (square.every((cell) => set[cell]))
        for (const cell of square) kept[cell] = 1;
    }
  return kept;
}

/**
 * Has the ground go down by a level where it is too narrow for a deck, and up where it is a
 * slit. So a ridge that is narrow at its top becomes a lower one, and does not go.
 */
function nested(cells: Int32Array, grid: Grid): Int32Array {
  const lowest = cells.reduce((least, level) => Math.min(least, level));
  const highest = cells.reduce((most, level) => Math.max(most, level));
  const next = new Int32Array(cells.length).fill(lowest);
  for (let level = lowest + 1; level <= highest; level++) {
    const above = inSquares(
      Uint8Array.from(cells, (own) => (own >= level ? 1 : 0)),
      grid,
    );
    if (level > 0)
      for (const group of groupsOf((cell) => above[cell] === 1, grid))
        if (group.length < LEAST_CELLS)
          for (const cell of group) above[cell] = 0;
    const below = inSquares(
      above.map((is) => 1 - is),
      grid,
    );
    // Each of these is part of the one before, so the last that has a cell is its level.
    below.forEach((is, cell) => {
      if (!is) next[cell] = level;
    });
  }
  return next;
}

/** Has land lie at the lowest deck for the width of the smallest one round a lake. A higher one
 *  that ends at the water would take a bite out of its edge. */
function withShores(cells: Int32Array, { across, down }: Grid): Int32Array {
  return cells.map((level, cell) => {
    if (level < 1) return level;
    const [x, z] = [cell % across, Math.floor(cell / across)];
    const south = Math.min(down - 1, z + LEAST);
    const east = Math.min(across - 1, x + LEAST);
    for (let row = Math.max(0, z - LEAST); row <= south; row++)
      for (let to = Math.max(0, x - LEAST); to <= east; to++)
        if (cells[row * across + to] < 0) return 0;
    return level;
  });
}

/** Takes out the decks of which too few cells show. A small lake stays. */
function dropSmall(cells: Int32Array, held: Uint8Array, grid: Grid) {
  const levels = new Set(
    cells.filter((level) => level !== NONE && level !== -1),
  );
  for (const level of levels)
    for (const group of groupsOf(
      (cell) => cells[cell] === level && !held[cell],
      grid,
    ))
      if (group.length < (level < 0 ? LEAST_DEEP_CELLS : LEAST_CELLS))
        for (const cell of group) cells[cell] = NONE;
}

/** The cells that lie in a square of three by three at one level. The others are {@link NONE}. */
function inFlatSquares(cells: Int32Array, grid: Grid): Int32Array {
  const kept = new Int32Array(cells.length).fill(NONE);
  for (let z = 1 - LEAST; z < grid.down; z++)
    for (let x = 1 - LEAST; x < grid.across; x++) {
      const square = squareAt(x, z, grid);
      const level = cells[square[0]];
      if (square.some((cell) => cells[cell] !== level)) continue;
      for (const cell of square) kept[cell] = level;
    }
  return kept;
}

/** The decks that stay as they are. */
interface Still {
  is: Uint8Array;
  levels: Int32Array;
  /** Those whose outline stays too. The slants that run on into what changes are drawn anew. */
  isWhole: Uint8Array;
}
function layStill(cells: Int32Array, still?: Still) {
  still?.is.forEach((is, cell) => {
    if (is) cells[cell] = still.levels[cell];
  });
}

/**
 * Gives each cell that is in no flat square of three by three the level of the nearest one that
 * is. That takes out crumbs, slits and ledges that are too narrow to use. Decks run on under
 * held ground at its own levels, but at its border it goes with what is beside it, so that no
 * edge follows that.
 */
function widened(
  first: Int32Array,
  held: Uint8Array,
  pads: readonly Pad[],
  grid: Grid,
  still?: Still,
): Int32Array {
  let cells: Int32Array = first.slice();
  layPads(cells, pads, grid);
  layStill(cells, still);
  // It ends after a few turns. A pad that breaks a deck can start it again for ever.
  for (let turn = 0; turn < 20; turn++) {
    const kept = inFlatSquares(cells, grid);
    dropSmall(kept, held, grid);
    const shown = kept.map((level, cell) => (held[cell] ? NONE : level));
    if (shown.every((level) => level === NONE)) return cells;
    const wide = shown.slice();
    fill(wide, grid);
    // What is still too narrow with the lower of two decks goes with the higher.
    const isWide = inFlatSquares(wide, grid);
    for (let cell = 0; cell < shown.length; cell++)
      if (isWide[cell] !== NONE) shown[cell] = wide[cell];
    fill(shown, grid, Math.max);
    for (let cell = 0; cell < kept.length; cell++)
      if (
        !held[cell] ||
        kept[cell] === NONE ||
        besides(cell, grid).some((other) => !held[other])
      )
        kept[cell] = shown[cell];
    layPads(kept, pads, grid);
    layStill(kept, still);
    const isSame = kept.every((level, cell) => level === cells[cell]);
    cells = kept;
    if (isSame) break;
  }
  return cells;
}

/** The heights of a map in elmos. */
const elmosOf = ({ words, minHeight: low, maxHeight: high }: Heights) =>
  Float64Array.from(words, (word) => low + (word / 65535) * (high - low));

/** Works out how the ground of a map becomes decks. */
export function decks(job: DecksJob): Decks {
  const { heights: map, symmetry, landforms } = job;
  const { width, height, minHeight: low, maxHeight: high } = map;
  const none = {
    ...{ ramps: [], cutOff: 0, cutOffEdges: [] },
    ...{ sloped: 0, rampsOff: 0, isDrier: false },
  };
  const moves = new Int32Array(map.words.length);
  const grid: Grid = {
    ...{ width, height },
    across: Math.floor((width - 1) / SIDE),
    down: Math.floor((height - 1) / SIDE),
  };
  if (high <= low || grid.across < LEAST || grid.down < LEAST)
    return { moves, isHeld: false, ...none };
  const heldCells = heldGround(job, grid);
  /** Those that are held whole. */
  const held = Uint8Array.from(heldCells.low);
  if (held.every((is) => is === 1)) return { moves, isHeld: true, ...none };
  const whole: Rect = { x0: 0, z0: 0, x1: width - 1, z1: height - 1 };
  const before = elmosOf(map);
  const isAnyHeld = held.some((is) => is === 1);
  /** More than rounding to a move and to a word can change a height. */
  const same = 1 / PER_ELMO + (high - low) / 65535;

  const world = [(width - 1) * STEP, (height - 1) * STEP] as const;
  const copies = symmetryCopies(symmetry, ...world);
  const isAllDry = hasNoWater(map);
  const places = job.places.flatMap((place) => {
    const isDry = isAllDry || heightOn(map.words, map, place) > 0;
    return [place, ...copies.map((copy) => copy.at(place))].map(({ x, z }) => ({
      x,
      z,
      isDry,
    }));
  });

  const banks = isAnyHeld ? banksOf(before, heldCells, grid) : null;
  const common = commonHeights(map, held, banks, grid);
  /** The levels of `cells` as ground. */
  const laid = (cells: DeckCells, levels: Levels) => {
    const ground = new Float64Array(before.length);
    new Surface(cells, levels, width).lay(ground, whole);
    for (let at = 0; at < ground.length; at++) {
      ground[at] = clamp(ground[at], low, high);
      const share = banks?.share[at] ?? 0;
      if (banks && share > 0)
        ground[at] =
          share === 1
            ? banks.height[at]
            : ground[at] + (banks.height[at] - ground[at]) * share;
    }
    return ground;
  };

  /** Has the decks run on under what is held from those beside it. The ground cannot tell what
   *  is there. */
  const runOn = ({ high, low, corner }: DeckCells) => {
    if (!isAnyHeld) return;
    held.forEach((is, cell) => {
      if (is) [low[cell], corner[cell]] = [NONE, -1];
    });
    fill(low, grid);
    held.forEach((is, cell) => {
      if (is) high[cell] = low[cell];
    });
  };

  /** The decks that the ground has. What is other ground gives some that are not over it. */
  const cellsIn = (ground: Float64Array, levels: Levels) => {
    const { across, down } = grid;
    const cells: DeckCells = {
      ...{ across, down },
      high: new Int32Array(held.length).fill(NONE),
      low: new Int32Array(held.length).fill(NONE),
      corner: new Int8Array(held.length).fill(-1),
    };
    for (let cell = 0; cell < held.length; cell++) {
      if (held[cell]) continue;
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      let least = Number.POSITIVE_INFINITY;
      /** The lowest place of each half, by the corner that it is at. */
      const halves = CORNERS.map(() => Number.POSITIVE_INFINITY);
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const at = z * width + x;
          let height = ground[at] + same;
          const share = banks?.share[at] ?? 0;
          if (banks && share > 0) {
            if (share === 1) continue;
            // As high as the deck is there without the bank. That makes the rounding more.
            height = (height - share * banks.height[at]) / (1 - share);
          }
          if (height < least) least = height;
          CORNERS.forEach(([east, south], corner) => {
            const past =
              (east < 0 ? x - x0 : x1 - x) + (south < 0 ? z - z0 : z1 - z);
            if (past <= SIDE && height < halves[corner])
              halves[corner] = height;
          });
        }
      const low = levels.under(least);
      const tops = halves.map((height) =>
        height === Number.POSITIVE_INFINITY ? low : levels.under(height),
      );
      const high = Math.max(...tops);
      cells.low[cell] = cells.high[cell] = low;
      // With two of them it is not one edge that runs across, but what a slope covers.
      if (high === low || tops.filter((top) => top === high).length > 1)
        continue;
      cells.high[cell] = high;
      cells.corner[cell] = tops.indexOf(high);
    }
    runOn(cells);
    return cells;
  };

  const isSame = (a: Float64Array, b: Float64Array) =>
    a.every((height, at) => Math.abs(height - b[at]) <= same);
  /** Which cells are as high in one as in the other, those that are held too. */
  const sameIn = (a: Float64Array, b: Float64Array) =>
    held.map((is, cell) => {
      if (is) return 1;
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      for (let z = z0; z <= z1; z++)
        for (let at = z * width + x0; at <= z * width + x1; at++)
          if (Math.abs(a[at] - b[at]) > same) return 0;
      return 1;
    });
  /** How much of the ground is at a level. */
  const countOn = ({ heightOf, under }: Levels) => {
    let count = 0;
    held.forEach((is, cell) => {
      if (is) return;
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      for (let z = z0; z < z1; z += SOME)
        for (let x = x0; x < x1; x += SOME) {
          const own = before[z * width + x] + same;
          if (own - heightOf(under(own)) <= 2 * same) count++;
        }
    });
    return count;
  };
  /** The decks that are there already, and which cells are part of them. */
  const old = levelsOf(common, job, countOn);
  const there = cellsIn(before, old);
  const isThere = sameIn(laid(there, old), before);
  const isDone = isThere.every((is) => is === 1);
  /** Whether the map is decks that were changed in some places: most cells beside another level
   *  are as a deck has them. */
  const isChanged = (() => {
    let [walls, all] = [0, 0];
    held.forEach((is, cell) => {
      const { low } = there;
      if (is || besides(cell, grid).every((to) => low[to] === low[cell]))
        return;
      all++;
      walls += isThere[cell];
    });
    return !isDone && 2 * walls > all;
  })();
  const levels = isDone || isChanged ? old : levelsFrom(common[0] ?? 0, job);
  /** A cell and those that the symmetry copies it to. */
  const copiesOf = (cell: number) => {
    const middle = middleIn(cell, grid);
    return [cell, ...copies.map((copy) => cellIn(copy.at(middle), grid))];
  };
  /** The decks that stay: all but those that change with the ground beside them. There `next` is
   *  not as `last`, which is what the decks that are there would become. */
  const stillOf = (last: DeckCells, next: DeckCells): Still => {
    const still = new Uint8Array(held.length).fill(1);
    const seen = new Uint8Array(held.length);
    let ring = [...held.keys()].filter((cell) => !isThere[cell]);
    ring = ring.flatMap((cell) => copiesOf(cell));
    for (const cell of ring) seen[cell] = 1;
    for (let far = 0; far <= NEARBY; far++) {
      const further: number[] = [];
      for (const cell of ring) {
        const isSame =
          last.high[cell] === next.high[cell] &&
          last.low[cell] === next.low[cell] &&
          last.corner[cell] === next.corner[cell];
        if (isSame && far > 0) continue;
        still[cell] = 0;
        for (const to of besides(cell, grid)) {
          if (seen[to]) continue;
          seen[to] = 1;
          further.push(to);
        }
      }
      ring = further;
    }
    const isWhole = still.slice();
    const isSlant = (cell: number) => isWhole[cell] && there.corner[cell] >= 0;
    const slants = [...held.keys()].filter(
      (cell) => isSlant(cell) && besides(cell, grid).some((to) => !still[to]),
    );
    for (const cell of slants) isWhole[cell] = 0;
    for (const cell of slants)
      for (const to of besides(cell, grid))
        if (isSlant(to)) {
          isWhole[to] = 0;
          slants.push(to);
        }
    return { is: still, levels: there.high, isWhole };
  };
  /** The ground of decks that can be told from it again. A slope of a high deck can hide the
   *  edge of a lower one, and that is then left out. */
  const settled = (first: DeckCells) => {
    let ground = laid(first, levels);
    for (let turn = 0; turn < TURNS; turn++) {
      const next = laid(cellsIn(ground, levels), levels);
      if (isSame(next, ground)) return ground;
      ground = next;
    }
    return ground;
  };

  /** The heights round a place, with nothing but those written. */
  const near = new Float64Array(width * height);
  const isFlatIn = (heightAt: Float64Array, { x, z }: MapPoint) => {
    const from = (at: number) => Math.max(0, Math.ceil((at - FLAT) / STEP));
    const to = (at: number, count: number) =>
      Math.min(count - 1, Math.floor((at + FLAT) / STEP));
    const first = heightAt[from(z) * width + from(x)];
    for (let row = from(z); row <= to(z, height); row++)
      for (let at = from(x); at <= to(x, width); at++)
        if (Math.abs(heightAt[row * width + at] - first) > same) return false;
    return true;
  };
  const roundOf = ({ x, z }: MapPoint): Rect => ({
    x0: Math.max(0, Math.floor((x - FLAT) / STEP)),
    z0: Math.max(0, Math.floor((z - FLAT) / STEP)),
    x1: Math.min(width - 1, Math.ceil((x + FLAT) / STEP)),
    z1: Math.min(height - 1, Math.ceil((z + FLAT) / STEP)),
  });

  /** The levels of the ground as decks with straight edges, and flat round each place. */
  const outlined = (cells: Int32Array, still?: Still): DeckCells => {
    const without = widened(
      withShores(nested(cells, grid), grid),
      held,
      [],
      grid,
      still,
    );
    /** The level of a place, on its own side of the water. */
    const levelAt = ({ x, z, isDry }: (typeof places)[number]) => {
      let least = Number.POSITIVE_INFINITY;
      for (const row of [Math.ceil(z / CELL) - 1, Math.floor(z / CELL)])
        for (const column of [Math.ceil(x / CELL) - 1, Math.floor(x / CELL)])
          least = Math.min(
            least,
            without[
              clamp(row, 0, grid.down - 1) * grid.across +
                clamp(column, 0, grid.across - 1)
            ],
          );
      return isDry ? Math.max(0, least) : Math.min(-1, least);
    };
    const pads: Pad[] = places.map((place) => ({
      ...{ place, level: levelAt(place), wide: 1 },
    }));
    for (let turn = 0; ; turn++) {
      const next = widened(without, held, pads, grid, still);
      const isFixed = layPads(next, pads, grid);
      layStill(next, still);
      still?.isWhole.forEach((is, cell) => {
        if (is) isFixed[cell] = 1;
      });
      const edged = straightened(next, isFixed, grid.across, grid.down);
      still?.isWhole.forEach((is, cell) => {
        if (!is) return;
        edged.high[cell] = there.high[cell];
        edged.low[cell] = there.low[cell];
        edged.corner[cell] = there.corner[cell];
      });
      runOn(edged);
      const surface = new Surface(edged, levels, width);
      const steep = pads.filter(({ place }) => {
        surface.lay(near, roundOf(place));
        return !isFlatIn(near, place);
      });
      if (steep.length === 0 || turn === WIDEST - 1) return edged;
      for (const pad of steep) pad.wide++;
    }
  };

  const made = () => {
    const means = new Float64Array(held.length);
    const cells = Int32Array.from(held, (is, cell) => {
      if (isChanged && isThere[cell] && !is) {
        means[cell] = levels.heightOf(there.high[cell]);
        return there.high[cell];
      }
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      // From both ends, so that a mirrored cell comes to the very same sum.
      let sum = 0;
      let wet = 0;
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const own = before[z * width + x];
          sum += Math.round(own * 1024);
          if (own <= 0 && !isAllDry) wet++;
        }
      const count = (SIDE + 1) * (SIDE + 1);
      means[cell] = sum / 1024 / count;
      return levels.nearest(means[cell], wet > levels.wetShare * count);
    });
    onEverySide(
      cells,
      (cell) => Math.abs(levels.heightOf(cells[cell]) - means[cell]),
      symmetry,
      grid,
    );
    const next = outlined(cells);
    if (!isChanged) return settled(next);
    return settled(outlined(cells, stillOf(outlined(there.high), next)));
  };

  let ground = before;
  let words = map.words;
  if (!isDone) {
    const next = made();
    for (let at = 0; at < moves.length; at++)
      // Decks that stay do so to the last bit.
      if (!isChanged || Math.abs(next[at] - before[at]) > same / 2)
        moves[at] = Math.round((next[at] - before[at]) * PER_ELMO);
    // As it is once this is kept.
    words = layChanges(map.words, moves, low, high);
    ground = elmosOf({ ...map, words });
  }

  const wet = (heights: Float64Array) =>
    heights.reduce((sum, own) => sum + (own <= 0 ? 1 : 0), 0);
  const isOff = ({ x, z, height: own }: Ramp["from"]) => {
    const word = heightOn(words, map, { x, z });
    return Math.abs(word - own) > APART;
  };
  const planned = planRamps({
    ...{ held, landforms, places, symmetry, same },
    cells: isDone ? there : cellsIn(ground, levels),
    heightOf: (level) => clamp(levels.heightOf(level), low, high),
    ground: { ...map, words },
    climb: job.climb,
    // As the walls fall, which take whole samples for a step.
    bank: levels.straight / STEP,
    still: Uint8Array.from(heldCells.high),
    add: job.addRamps,
  });
  const ramps = landforms.filter((one): one is Ramp => one.kind === "ramp");
  return {
    ...{ moves, isHeld: false, ...planned },
    sloped: job.places.filter((place) => !isFlatIn(ground, place)).length,
    rampsOff: ramps.filter(({ from, to }) => isOff(from) || isOff(to)).length,
    isDrier: 2 * wet(ground) < wet(before),
  };
}
