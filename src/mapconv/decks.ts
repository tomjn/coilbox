/**
 * Turns the ground of a map into decks (issue #7467): flat levels, one step apart, with straight
 * slopes between them and corners cut at 45 degrees. The answer is how far each height moves.
 *
 * It works on cells as large as the plates of Metal. Each cell gets the nearest level, a level
 * that has no room for three by three cells goes to one beside it, and the slopes run outwards
 * and down from the edge of each deck.
 *
 * Mirrored ground gives mirrored moves to the last bit: levels are whole numbers, and a height
 * is worked out of whole samples from the edge of a cell.
 */

import type { MapPoint, Ramp } from "./mapDoc";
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
/** The cells along a side of the smallest deck. */
const LEAST = 3;

/** What the author can set, and what it is at first: the numbers of Total Annihilation's metal
 *  maps, where decks are 116 apart and slopes 57 degrees. */
export const FIRST_STEP = 116;
export const FIRST_ANGLE = 57;
export const STEPS = { least: 16, most: 1000 } as const;
export const ANGLES = { least: 20, most: 80 } as const;

/** The flat ground that a start or a metal spot keeps to each side, in elmos. The largest
 *  extractor is six build squares wide. */
const FLAT = 48;
/** So many times the ground round a place is made wider, where a high wall reaches it. */
const WIDER = 3;
/** So many times the result is worked over, until doing it once more changes nothing. */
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
  ramps: readonly Pick<Ramp, "from" | "to">[];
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
  /** How many of the ramps have an end that does not meet the ground. */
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

/** 1 for each cell that stays, because some of it shows a tile or is not metal. */
function heldCells(job: DecksJob, grid: Grid): Uint8Array {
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
  return held;
}

/** The levels that a map has, by a number that is below 0 for basins. */
interface Levels {
  heightOf: (level: number) => number;
  /** The level nearest to a height, of those on its own side of the water. */
  nearest: (height: number, isWet: boolean) => number;
  /** How much a slope falls with each sample, straight and along a diagonal. */
  straight: number;
  slant: number;
}

/**
 * The dry level that most of the ground is nearest to stays as high as it is, and the others
 * are whole steps from it. None is close to the water, or the shore would run where the ground
 * happens to dip under it: land is a quarter of a step above it, and a basin half a step below.
 */
function levelsOf(
  { heights, step, angle }: DecksJob,
  held: Uint8Array,
  grid: Grid,
): Levels {
  const { words, minHeight: low, maxHeight: high } = heights;
  const heightOf = (word: number) => low + (word / 65535) * (high - low);
  const counts = new Uint32Array(65536);
  for (let cell = 0; cell < held.length; cell++) {
    if (held[cell]) continue;
    const { x0, z0, x1, z1 } = rectOf(cell, grid);
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) counts[words[z * grid.width + x]]++;
  }
  /** How many heights there are in each {@link STEP} elmos. */
  const bins = new Map<number, number>();
  for (let word = 0; word < counts.length; word++) {
    if (counts[word] === 0 || heightOf(word) <= 0) continue;
    const bin = Math.floor(heightOf(word) / STEP);
    bins.set(bin, (bins.get(bin) ?? 0) + counts[word]);
  }
  const [bin, all] = [...bins].reduce(
    (most, one) => (one[1] > most[1] ? one : most),
    [0, 0],
  );
  // The middle one of them, so that a plain does not move.
  let common = bin * STEP;
  for (let word = 0, seen = 0; word < counts.length && 2 * seen < all; word++) {
    if (Math.floor(heightOf(word) / STEP) !== bin || heightOf(word) <= 0)
      continue;
    seen += counts[word];
    common = heightOf(word);
  }
  const run = Math.max(
    1,
    Math.round(step / Math.tan((angle * Math.PI) / 180) / STEP),
  );
  const straight = step / run;
  // A word is not as fine as a height, so what is just under a step counts as one.
  const over = common - Math.floor((common + 0.5) / step) * step;
  const first = Math.min(high, Math.max(step / 4, over));
  // The slope from the lowest deck to the basin is whole samples wide too.
  const deep =
    Math.ceil((first + step / 2 - 0.5) / straight) * straight - first;
  const least = Math.max(0, Math.ceil((low - first - 0.5) / step));
  const most = Math.max(least, Math.floor((high - first + 0.5) / step));
  const deepest = Math.min(-1, -1 - Math.floor((-low - deep + 0.5) / step));
  return {
    heightOf: (level) =>
      level < 0 ? step * (level + 1) - deep : first + step * level,
    nearest: (height, isWet) =>
      isWet
        ? Math.max(
            deepest,
            -1 - Math.max(0, Math.round((-height - deep) / step)),
          )
        : clamp(Math.round((height - first) / step), least, most),
    straight,
    slant: step / Math.round(run * Math.SQRT2),
  };
}

/** The four corners of a cell, clockwise from the north west: the ways to the cells there. */
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;

/** The ground of a map as decks, before it meets what is held. */
class Surface {
  readonly lowest: number;
  private readonly highest: number;

  constructor(
    private readonly cells: Int32Array,
    private readonly levels: Levels,
    private readonly grid: Grid,
  ) {
    this.lowest = cells.reduce((least, level) => Math.min(least, level));
    this.highest = cells.reduce((most, level) => Math.max(most, level));
  }

  /** Whether a cell is on a level or above it. Past the edge the map goes on as it ends. */
  private isOn(level: number, column: number, row: number): boolean {
    const { across, down } = this.grid;
    const at = clamp(row, 0, down - 1) * across + clamp(column, 0, across - 1);
    return this.cells[at] >= level;
  }

  /** Writes the heights of a part of the map. */
  lay(into: Float64Array, rect: Rect) {
    const { levels, lowest, highest } = this;
    const { width, across, down } = this.grid;
    const ground = levels.heightOf(lowest);
    for (let z = rect.z0; z <= rect.z1; z++)
      into.fill(ground, z * width + rect.x0, z * width + rect.x1 + 1);
    for (let level = lowest + 1; level <= highest; level++) {
      const reach = Math.ceil(
        (levels.heightOf(level) - ground) / levels.straight,
      );
      const from = (at: number) => Math.max(0, Math.floor((at - reach) / SIDE));
      const to = (at: number, count: number) =>
        Math.min(count - 1, Math.floor((at + reach) / SIDE));
      for (let row = from(rect.z0); row <= to(rect.z1, down); row++)
        for (
          let column = from(rect.x0);
          column <= to(rect.x1, across);
          column++
        )
          this.layCell(into, rect, { level, column, row, reach });
    }
  }

  private layCell(
    into: Float64Array,
    rect: Rect,
    cell: { level: number; column: number; row: number; reach: number },
  ) {
    const { level, column, row } = cell;
    const is = (x: number, z: number) => this.isOn(level, column + x, row + z);
    if (is(0, 0)) {
      let isInside = true;
      for (let z = -1; z <= 1 && isInside; z++)
        isInside = is(-1, z) && is(0, z) && is(1, z);
      if (isInside) {
        this.layFlat(into, rect, cell);
        return;
      }
      const cut = CORNERS.map(
        ([x, z]) =>
          !is(x, 0) &&
          !is(0, z) &&
          !is(x, z) &&
          // Where the edge turns back after one cell, that corner is filled instead.
          !is(x, -z) &&
          !is(-x, z),
      );
      this.layPiece(into, rect, cell, cut);
      return;
    }
    CORNERS.forEach(([x, z], corner) => {
      if (!is(x, 0) || !is(0, z) || !is(x, z)) return;
      const across = (corner + 2) % 4;
      this.layPiece(
        into,
        rect,
        cell,
        CORNERS.map((_, n) => n === across),
      );
    });
  }

  private layFlat(
    into: Float64Array,
    rect: Rect,
    { level, column, row }: { level: number; column: number; row: number },
  ) {
    const height = this.levels.heightOf(level);
    const { width } = this.grid;
    const x0 = Math.max(rect.x0, column * SIDE);
    const x1 = Math.min(rect.x1, (column + 1) * SIDE);
    const z1 = Math.min(rect.z1, (row + 1) * SIDE);
    if (x0 > x1) return;
    for (let z = Math.max(rect.z0, row * SIDE); z <= z1; z++)
      into.fill(height, z * width + x0, z * width + x1 + 1);
  }

  /** A cell without the corners that are cut off, and the slopes that fall away from it. */
  private layPiece(
    into: Float64Array,
    rect: Rect,
    {
      level,
      column,
      row,
      reach,
    }: { level: number; column: number; row: number; reach: number },
    cut: readonly boolean[],
  ) {
    const { straight, slant } = this.levels;
    const height = this.levels.heightOf(level);
    const [x0, z0] = [column * SIDE, row * SIDE];
    const [x1, z1] = [x0 + SIDE, z0 + SIDE];
    // How far along each diagonal the cell goes.
    const northWest = -x0 - z0 - (cut[0] ? SIDE : 0);
    const northEast = x1 - z0 - (cut[1] ? SIDE : 0);
    const southEast = x1 + z1 - (cut[2] ? SIDE : 0);
    const southWest = z1 - x0 - (cut[3] ? SIDE : 0);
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
        const own = height - Math.max(beside * straight, past * slant);
        const at = z * this.grid.width + x;
        if (own > into[at]) into[at] = own;
      }
  }
}

/** Has the ground meet that of the held cells at the angle of the slopes, in place. */
function meetHeld(
  ground: Float64Array,
  before: Float64Array,
  held: Uint8Array,
  grid: Grid,
  fall: number,
) {
  const { width, height } = grid;
  const least = new Float64Array(ground.length).fill(Number.NEGATIVE_INFINITY);
  const most = new Float64Array(ground.length).fill(Number.POSITIVE_INFINITY);
  held.forEach((is, cell) => {
    if (!is) return;
    const { x0, z0, x1, z1 } = rectOf(cell, grid);
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const at = z * width + x;
        least[at] = most[at] = before[at];
      }
  });
  const near = (at: number, to: number) => {
    if (least[to] - fall > least[at]) least[at] = least[to] - fall;
    if (most[to] + fall < most[at]) most[at] = most[to] + fall;
  };
  for (const way of [-1, 1])
    for (let n = 0; n < ground.length; n++) {
      const at = way < 0 ? n : ground.length - 1 - n;
      const x = at % width;
      const row = at + way * width;
      const isRow = row >= 0 && row < width * height;
      const isWest = x > 0;
      const isEast = x < width - 1;
      if (way < 0 ? isWest : isEast) near(at, at + way);
      if (!isRow) continue;
      near(at, row);
      if (isWest) near(at, row - 1);
      if (isEast) near(at, row + 1);
    }
  for (let at = 0; at < ground.length; at++)
    ground[at] = clamp(ground[at], least[at], most[at]);
}

/** Has the levels of the side whose ground moves most on every side. */
function onEverySide(
  cells: Int32Array,
  movesOf: (cell: number) => number,
  symmetry: Symmetry,
  { width, height, across, down }: Grid,
) {
  if (symmetry === "none") return;
  const world = {
    worldWidth: (width - 1) * STEP,
    worldHeight: (height - 1) * STEP,
  };
  const middleOf = (cell: number): MapPoint => ({
    x: ((cell % across) + 0.5) * CELL,
    z: (Math.floor(cell / across) + 0.5) * CELL,
  });
  const cellAt = ({ x, z }: MapPoint) =>
    clamp(Math.floor(z / CELL), 0, down - 1) * across +
    clamp(Math.floor(x / CELL), 0, across - 1);
  let most = -1;
  let inside = (_: MapPoint) => 0;
  for (const rule of keepRules(symmetry, world)) {
    const far = insideRule(rule);
    let sum = 0;
    for (let cell = 0; cell < cells.length; cell++)
      if (far(middleOf(cell)) > 0) sum += movesOf(cell);
    if (sum > most) [most, inside] = [sum, far];
  }
  const copies = symmetryCopies(symmetry, world.worldWidth, world.worldHeight);
  const own = cells.slice();
  for (let cell = 0; cell < cells.length; cell++) {
    const middle = middleOf(cell);
    let furthest = Number.NEGATIVE_INFINITY;
    for (const at of [middle, ...copies.map((copy) => copy.at(middle))]) {
      const far = inside(at);
      const level = own[cellAt(at)];
      // Two that are as far lie on the line between two sides.
      if (far > furthest + 1e-6) [furthest, cells[cell]] = [far, level];
      else if (far > furthest - 1e-6)
        cells[cell] = Math.min(cells[cell], level);
    }
  }
}

/** The cells round a start or a metal spot, and the level that they get. */
interface Pad {
  place: MapPoint;
  level: number;
  /** How many cells it goes past that of the place. */
  wide: number;
}

const NONE = Number.MIN_SAFE_INTEGER;

/** Gives each cell of a pad its level. The lower of two wins, whichever comes first. */
function layPads(
  cells: Int32Array,
  pads: readonly Pad[],
  settled: Uint8Array,
  { across, down }: Grid,
) {
  const own = new Map<number, number>();
  for (const { place, level, wide } of pads) {
    // A place on the line between two cells is in both.
    const from = (at: number) => Math.max(0, Math.ceil(at / CELL) - 1 - wide);
    const to = (at: number, count: number) =>
      Math.min(count - 1, Math.floor(at / CELL) + wide);
    for (let row = from(place.z); row <= to(place.z, down); row++)
      for (let x = from(place.x); x <= to(place.x, across); x++) {
        const cell = row * across + x;
        if (!settled[cell])
          own.set(cell, Math.min(own.get(cell) ?? level, level));
      }
  }
  for (const [cell, level] of own) cells[cell] = level;
}

/**
 * Gives each cell that is in no flat square of three by three the level of the nearest one that
 * is, and the lower of two that are as near. That takes out crumbs, slits and ledges that are
 * too narrow to use. The settled ones stay.
 */
function widened(
  first: Int32Array,
  settled: Uint8Array,
  pads: readonly Pad[],
  grid: Grid,
): Int32Array {
  const { across, down } = grid;
  let cells = first;
  // It ends after a few turns. A pad that breaks a deck can start it again for ever.
  for (let turn = 0; turn < 20; turn++) {
    const at = (x: number, z: number) =>
      cells[clamp(z, 0, down - 1) * across + clamp(x, 0, across - 1)];
    const kept = cells.map((level, cell) => (settled[cell] ? level : NONE));
    for (let z = 1 - LEAST; z < down; z++)
      for (let x = 1 - LEAST; x < across; x++) {
        const level = at(x, z);
        let isFlat = true;
        for (let n = 0; n < LEAST * LEAST && isFlat; n++)
          isFlat = at(x + (n % LEAST), z + Math.floor(n / LEAST)) === level;
        if (!isFlat) continue;
        for (let row = Math.max(0, z); row < Math.min(down, z + LEAST); row++)
          for (let to = Math.max(0, x); to < Math.min(across, x + LEAST); to++)
            kept[row * across + to] = level;
      }
    if (kept.every((level) => level === NONE)) return cells;
    let ring = [...kept.keys()].filter((cell) => kept[cell] === NONE);
    while (ring.length > 0) {
      const found: [number, number][] = [];
      ring = ring.filter((cell) => {
        const x = cell % across;
        const beside = [
          x > 0 ? kept[cell - 1] : NONE,
          x < across - 1 ? kept[cell + 1] : NONE,
          cell >= across ? kept[cell - across] : NONE,
          cell < across * (down - 1) ? kept[cell + across] : NONE,
        ].filter((level) => level !== NONE);
        if (beside.length === 0) return true;
        found.push([cell, Math.min(...beside)]);
        return false;
      });
      for (const [cell, level] of found) kept[cell] = level;
    }
    layPads(kept, pads, settled, grid);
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
  const { heights: map, symmetry, ramps } = job;
  const { width, height, minHeight: low, maxHeight: high } = map;
  const none = { sloped: 0, rampsOff: 0, isDrier: false };
  const moves = new Int32Array(map.words.length);
  const grid: Grid = {
    ...{ width, height },
    across: Math.floor((width - 1) / SIDE),
    down: Math.floor((height - 1) / SIDE),
  };
  if (high <= low || grid.across < LEAST || grid.down < LEAST)
    return { moves, isHeld: false, ...none };
  const held = heldCells(job, grid);
  if (held.every((is) => is === 1)) return { moves, isHeld: true, ...none };
  const levels = levelsOf(job, held, grid);
  const whole: Rect = { x0: 0, z0: 0, x1: width - 1, z1: height - 1 };
  const isAnyHeld = held.some((is) => is === 1);
  /** More than rounding to a move and to a word can change a height. */
  const same = 1 / PER_ELMO + (high - low) / 65535;

  const world = [(width - 1) * STEP, (height - 1) * STEP] as const;
  const copies = symmetryCopies(symmetry, ...world);
  const places = job.places.flatMap((place) => [
    place,
    ...copies.map((copy) => copy.at(place)),
  ]);

  /** The levels of `cells` as ground. */
  const laid = (cells: Int32Array, before: Float64Array) => {
    const ground = new Float64Array(before.length);
    new Surface(cells, levels, grid).lay(ground, whole);
    if (isAnyHeld) meetHeld(ground, before, held, grid, levels.straight);
    for (let at = 0; at < ground.length; at++)
      ground[at] = clamp(ground[at], low, high);
    return ground;
  };

  /** Finds the cells that are decks already, with those round them, and sets their levels. */
  const settledCells = (cells: Int32Array, before: Float64Array) => {
    const settled = new Uint8Array(cells.length);
    let isAny = false;
    const found = cells.map((_, cell) => {
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      const corners = [z0, z1].flatMap((z) => [
        before[z * width + x0],
        before[z * width + x1],
      ]);
      const least = Math.min(...corners);
      let level = levels.nearest(least, least <= 0);
      if (levels.heightOf(level) > least + same) level--;
      if (corners.every((own) => Math.abs(own - levels.heightOf(level)) < same))
        isAny = true;
      return level;
    });
    if (!isAny) return settled;
    const ground = laid(found, before);
    const fits = held.map((_, cell) => {
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      for (let z = z0; z <= z1; z++)
        for (let at = z * width + x0; at <= z * width + x1; at++)
          if (Math.abs(ground[at] - before[at]) > same) return 0;
      return 1;
    });
    const { across, down } = grid;
    fits.forEach((_, cell) => {
      const [x, z] = [cell % across, Math.floor(cell / across)];
      for (let row = z - 1; row <= z + 1; row++)
        for (let to = x - 1; to <= x + 1; to++)
          if (
            !fits[clamp(row, 0, down - 1) * across + clamp(to, 0, across - 1)]
          )
            return;
      settled[cell] = 1;
      cells[cell] = found[cell];
    });
    return settled;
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

  const made = (before: Float64Array) => {
    const means = new Float64Array(held.length);
    const cells = Int32Array.from(held, (_, cell) => {
      const { x0, z0, x1, z1 } = rectOf(cell, grid);
      // From both ends, so that a mirrored cell comes to the very same sum.
      let sum = 0;
      let wet = 0;
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const own = before[z * width + x];
          sum += Math.round(own * 1024);
          if (own <= 0) wet++;
        }
      const count = (SIDE + 1) * (SIDE + 1);
      means[cell] = sum / 1024 / count;
      return levels.nearest(means[cell], 2 * wet > count);
    });
    const settled = settledCells(cells, before);
    onEverySide(
      cells,
      (cell) => Math.abs(levels.heightOf(cells[cell]) - means[cell]),
      symmetry,
      grid,
    );
    const levelAt = ({ x, z }: MapPoint) => {
      let least = Number.POSITIVE_INFINITY;
      for (const row of [Math.ceil(z / CELL) - 1, Math.floor(z / CELL)])
        for (const column of [Math.ceil(x / CELL) - 1, Math.floor(x / CELL)])
          least = Math.min(
            least,
            cells[
              clamp(row, 0, grid.down - 1) * grid.across +
                clamp(column, 0, grid.across - 1)
            ],
          );
      return least;
    };
    const pads: Pad[] = places.map((place) => ({
      ...{ place, level: levelAt(place), wide: 1 },
    }));
    for (let turn = 0; ; turn++) {
      const first = cells.slice();
      layPads(first, pads, settled, grid);
      const next = widened(first, settled, pads, grid);
      const surface = new Surface(next, levels, grid);
      const steep = pads.filter(({ place }) => {
        surface.lay(near, roundOf(place));
        return !isFlatIn(near, place);
      });
      if (steep.length === 0 || turn === WIDER) return laid(next, before);
      for (const pad of steep) pad.wide++;
    }
  };

  const before = elmosOf(map);
  let ground = before;
  for (let turn = 0; turn < TURNS; turn++) {
    const next = made(ground);
    if (next.every((own, at) => Math.abs(own - ground[at]) <= same)) break;
    for (let at = 0; at < moves.length; at++)
      moves[at] = Math.round((next[at] - before[at]) * PER_ELMO);
    // As it is once this is kept.
    ground = elmosOf({
      ...map,
      words: layChanges(map.words, moves, low, high),
    });
  }

  const wet = (heights: Float64Array) =>
    heights.reduce((sum, own) => sum + (own <= 0 ? 1 : 0), 0);
  const words = layChanges(map.words, moves, low, high);
  const isOff = ({ x, z, height: own }: Ramp["from"]) => {
    const word = heightOn(words, map, { x, z });
    return Math.abs(word - own) > APART;
  };
  return {
    ...{ moves, isHeld: false },
    sloped: job.places.filter((place) => !isFlatIn(ground, place)).length,
    rampsOff: ramps.filter(({ from, to }) => isOff(from) || isOff(to)).length,
    isDrier: 2 * wet(ground) < wet(before),
  };
}
