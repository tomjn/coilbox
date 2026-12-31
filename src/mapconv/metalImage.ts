/**
 * The metal map Compile draws from the placed spots (issue #6076).
 *
 * One byte for each 16 elmo sample, north row first. An extractor takes each
 * second its `extractsMetal` times the map's `maxMetal` times the bytes it
 * covers (`CMetalMap::GetMetalAmount`, `CExtractorBuilding`), so a spot's disc
 * holds `metal / (EXTRACTS_METAL * maxMetal)`, and each spot is drawn as the
 * smallest disc that can hold that sum.
 *
 * Discs never overlap or touch, because two that did would read back as one
 * spot. Near a neighbour or a map edge a disc is narrowed on both sides of its
 * spot, so its centre stays where the spot is.
 *
 * A disc must not be wide either, because a game that scans the metal map can
 * find several spots in a wide one (issue #7583).
 *
 * Pure arithmetic, so it tests against `findSpots`.
 */

import type { MetalSpot } from "./mapDoc";
import { EXTRACTS_METAL, METAL_CELL, type MetalGrid } from "./metalSpots";

/** Image values `mapcompile` stores as one less than the image holds. */
export const MISREAD_BYTES: ReadonlySet<number> = new Set([91, 182, 203]);

/** How far short of the halfway line to a neighbour a disc stops, in elmos.
 *  Cells of two spots are then at least twice this apart, which is more than
 *  the 22.6 between two cells that touch at a corner. */
const HALF_GAP = 12;

const FULL = 255;

/**
 * The `maxMetal` of a map whose metal is drawn from spots, where the author typed
 * none and the map has no `mapinfo.lua` yet (issue #7583). Splinter Faction, Metal
 * Factions, Beyond All Reason, Zero-K and Total Annihilation Recoil then find
 * one spot for each of up to 10 metal, wherever it lies in its cells. At 1.25
 * Splinter Faction finds two in some of 10. A higher value makes it likelier
 * that Metal Factions passes over a small spot on a map with large ones, as it
 * does with 0.5 among spots of 5. The bytes of a spot are within 0.0007 metal of
 * its amount.
 */
export const SPOTS_MAX_METAL = 1.4;

/**
 * The `extractorRadius` of the same maps. In a game that extracts metal from the
 * map, such as Metal Factions, an extractor takes all metal within this. At the
 * engine's 500 the first of a few near spots took that of its neighbours, and
 * those gave nothing.
 */
export const SPOTS_EXTRACTOR_RADIUS = 100;

/**
 * How far apart Splinter Faction takes two places with metal as two spots, in
 * cells between their middles. No other of the games above splits a disc that
 * it takes as one.
 */
const FINDER_REACH = 9;

/** The map and the two `mapinfo.lua` numbers the drawing depends on. */
export interface MetalImageRules {
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  maxMetal: number;
  extractorRadius: number;
}

/**
 * Why a spot cannot be written. `low`: Max metal is too low for an extractor's
 * reach to hold the amount. `crowded`: a neighbour or the map's edge leaves too
 * little room. `empty`: the amount is not above zero. `outside`: off the map.
 */
export type UnfitReason = "low" | "crowded" | "empty" | "outside";

export interface UnfitSpot {
  /** The spot's index in the list. */
  index: number;
  why: UnfitReason;
  /** For `low`, the Max metal that the spot can be written with, in a disc that is not wide.
   *  Absent where no amount is enough, because the radius covers no sample. */
  needs?: number;
}

/** A spot whose disc is so wide that a game can find several spots in it. */
export interface WideSpot {
  /** The spot's index in the list. */
  index: number;
  /** The Max metal that makes it narrow enough. */
  needs: number;
}

export interface MetalImage {
  grid: MetalGrid;
  /** The spots left out of the grid. */
  unfit: UnfitSpot[];
  /** The spots in the grid that a game can find as several. */
  wide: WideSpot[];
}

interface Cell {
  at: number;
  away: number;
  /** Distance from the map's centre, which settles a tie the same way on both
   *  sides of a symmetric map. */
  inward: number;
}

/**
 * The cells one spot may use within `reach`, nearest first, keeping only those
 * joined to the nearest.
 */
function cellsFor(
  spot: MetalSpot,
  others: MetalSpot[],
  width: number,
  height: number,
  rules: MetalImageRules,
  reach: number,
): Cell[] {
  const { worldWidth, worldHeight } = rules;
  const spanX = Math.max(METAL_CELL, Math.min(spot.x, worldWidth - spot.x));
  const spanZ = Math.max(METAL_CELL, Math.min(spot.z, worldHeight - spot.z));
  const sides = others.map((o) => {
    const d = Math.hypot(o.x - spot.x, o.z - spot.z);
    const toward = d / 2 - HALF_GAP;
    return {
      ux: (o.x - spot.x) / d,
      uz: (o.z - spot.z) / d,
      toward,
      // As far behind as in front, so the disc stays centred. A spot with very
      // close neighbours may still reach one sample behind itself.
      away: Math.max(toward, METAL_CELL),
    };
  });
  const first = (v: number) =>
    Math.max(0, Math.floor((v - reach) / METAL_CELL));
  const last = (v: number, n: number) =>
    Math.min(n - 1, Math.floor((v + reach) / METAL_CELL));
  const found: Cell[] = [];
  for (let z = first(spot.z); z <= last(spot.z, height); z++) {
    for (let x = first(spot.x); x <= last(spot.x, width); x++) {
      const px = (x + 0.5) * METAL_CELL;
      const pz = (z + 0.5) * METAL_CELL;
      const dx = px - spot.x;
      const dz = pz - spot.z;
      const away = Math.hypot(dx, dz);
      if (away > reach || Math.abs(dx) > spanX || Math.abs(dz) > spanZ)
        continue;
      const crowded = sides.some((s) => {
        const along = dx * s.ux + dz * s.uz;
        return along > s.toward || along < -s.away;
      });
      if (crowded) continue;
      found.push({
        at: z * width + x,
        away,
        inward: Math.hypot(px - worldWidth / 2, pz - worldHeight / 2),
      });
    }
  }
  found.sort((a, b) => a.away - b.away || a.inward - b.inward || a.at - b.at);
  return joined(found, width);
}

/** The cells reachable from the first by steps to a touching cell. */
function joined(cells: Cell[], width: number): Cell[] {
  if (cells.length === 0) return cells;
  const left = new Set(cells.map((c) => c.at));
  const queue = [cells[0].at];
  left.delete(cells[0].at);
  for (let head = 0; head < queue.length; head++) {
    const x = queue[head] % width;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= width) continue;
        const next = queue[head] + dz * width + dx;
        if (left.delete(next)) queue.push(next);
      }
    }
  }
  return cells.filter((c) => !left.has(c.at));
}

/** `total` shared over `count` cells as evenly as whole bytes allow, without
 *  the values `mapcompile` misreads. */
function share(total: number, count: number): number[] {
  const base = Math.floor(total / count);
  const bytes = Array.from(
    { length: count },
    (_, i) => base + (i < total - base * count ? 1 : 0),
  );
  let owed = 0;
  for (let i = 0; i < count; i++) {
    if (MISREAD_BYTES.has(bytes[i])) {
      bytes[i] -= 1;
      owed += 1;
    }
  }
  // More than one pass, because a cell that could not take 1 can once it has
  // been raised past a misread value.
  for (let moved = true; moved && owed > 0; ) {
    moved = false;
    for (let i = 0; i < count && owed > 0; i++) {
      for (let step = 1; step <= owed; step++) {
        const value = bytes[i] + step;
        if (value > FULL || MISREAD_BYTES.has(value)) continue;
        bytes[i] = value;
        owed -= step;
        moved = true;
        break;
      }
    }
  }
  return bytes;
}

/**
 * The cells and bytes for a sum of `total` around `spot`, or null when the
 * cells it may use cannot hold it.
 */
function disc(
  spot: MetalSpot,
  others: MetalSpot[],
  width: number,
  height: number,
  rules: MetalImageRules,
  total: number,
): [number, number][] | null {
  const need = Math.ceil(total / FULL);
  const most = rules.extractorRadius;
  // Start a little past the radius that many cells cover, and widen until
  // there are enough.
  let reach = Math.min(most, METAL_CELL * (Math.sqrt(need / Math.PI) + 2));
  let cells = cellsFor(spot, others, width, height, rules, reach);
  while (cells.length < need && reach < most) {
    reach = Math.min(most, reach * 2);
    cells = cellsFor(spot, others, width, height, rules, reach);
  }
  if (cells.length < need) return null;
  // Every cell as far out as the last one, so the disc is the same all round.
  let count = need;
  while (
    count < cells.length &&
    cells[count].away - cells[count - 1].away < 1e-6
  )
    count++;
  return share(total, count).map((byte, i) => [cells[i].at, byte]);
}

/**
 * Whether Splinter Faction finds more than one spot in these cells. It scans the
 * columns from the west, each from the north, for a place with metal in the 3 by
 * 3 cells round it. The next spot is a place `FINDER_REACH` or more from that.
 */
function isWide(cells: number[], width: number): boolean {
  let west = Number.POSITIVE_INFINITY;
  let north = 0;
  for (const at of cells) {
    const x = at % width;
    const z = (at - x) / width;
    if (x < west || (x === west && z < north)) [west, north] = [x, z];
  }
  // The first place has that cell at its south east corner, and the farthest
  // one from it has some other cell at its opposite corner.
  return cells.some((at) => {
    const x = at % width;
    const dz = (at - x) / width - (north - 1);
    return Math.hypot(x - west + 2, Math.abs(dz) + 1) >= FINDER_REACH;
  });
}

/** The least Max metal that a spot between `others` can be written with in a
 *  disc that is not wide, rounded up to two digits. */
function leastMaxMetal(
  spot: MetalSpot,
  others: MetalSpot[],
  width: number,
  height: number,
  rules: MetalImageRules,
): number | undefined {
  // A disc that reaches this far is wide.
  const reach = Math.min(rules.extractorRadius, FINDER_REACH * METAL_CELL);
  const cells = cellsFor(spot, others, width, height, rules, reach);
  if (cells.length === 0) return undefined;
  let count = 0;
  for (let end = 1; end <= cells.length; end++) {
    // A disc has every cell as far out as its last one.
    if (end < cells.length && cells[end].away - cells[end - 1].away < 1e-6)
      continue;
    const inDisc = cells.slice(0, end).map((c) => c.at);
    if (count > 0 && isWide(inDisc, width)) break;
    count = end;
  }
  const least = spot.metal / (EXTRACTS_METAL * count * FULL);
  const digit = 10 ** (1 - Math.floor(Math.log10(least)));
  return Number((Math.ceil(least * digit) / digit).toPrecision(2));
}

/** Draw `spots` into a metal map for a map of this size. */
export function drawMetalImage(
  spots: MetalSpot[],
  rules: MetalImageRules,
): MetalImage {
  const width = Math.floor(rules.worldWidth / METAL_CELL);
  const height = Math.floor(rules.worldHeight / METAL_CELL);
  const bytes = new Uint8Array(width * height);
  const unfit: UnfitSpot[] = [];
  const wide: WideSpot[] = [];
  const onMap = (s: MetalSpot) =>
    s.x >= 0 && s.z >= 0 && s.x <= rules.worldWidth && s.z <= rules.worldHeight;
  const drawn = spots.filter((s) => s.metal > 0 && onMap(s));
  spots.forEach((spot, index) => {
    if (!(spot.metal > 0)) {
      unfit.push({ index, why: "empty" });
      return;
    }
    if (!onMap(spot)) {
      unfit.push({ index, why: "outside" });
      return;
    }
    const total =
      rules.maxMetal > 0
        ? Math.max(
            1,
            Math.round(spot.metal / (EXTRACTS_METAL * rules.maxMetal)),
          )
        : Number.POSITIVE_INFINITY;
    // Only a neighbour near enough can narrow a disc.
    const near = 2 * (rules.extractorRadius + METAL_CELL);
    const others = drawn.filter(
      (o) => o !== spot && Math.hypot(o.x - spot.x, o.z - spot.z) < near,
    );
    const same = others.some((o) => o.x === spot.x && o.z === spot.z);
    const cells =
      Number.isFinite(total) && !same
        ? disc(spot, others, width, height, rules, total)
        : null;
    if (cells) {
      for (const [at, byte] of cells) bytes[at] = byte;
      const at = cells.map(([cell]) => cell);
      if (isWide(at, width)) {
        const needs = leastMaxMetal(spot, others, width, height, rules);
        if (needs !== undefined) wide.push({ index, needs });
      }
      return;
    }
    const alone =
      Number.isFinite(total) &&
      disc(spot, [], width, height, rules, total) !== null;
    if (alone) {
      unfit.push({ index, why: "crowded" });
      return;
    }
    const needs = leastMaxMetal(spot, [], width, height, rules);
    unfit.push({ index, why: "low", ...(needs !== undefined && { needs }) });
  });
  return { grid: { bytes, width, height }, unfit, wide };
}

/** The grid's cells that hold metal, as `[index, byte]`, for the writer. */
export function metalCells(grid: MetalGrid): [number, number][] {
  const out: [number, number][] = [];
  grid.bytes.forEach((byte, at) => {
    if (byte > 0) out.push([at, byte]);
  });
  return out;
}
