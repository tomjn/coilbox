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
  /** For `low`, the Max metal that the spot can be written with. Absent where no amount is
   *  enough, because the radius covers no sample. */
  needs?: number;
}

export interface MetalImage {
  grid: MetalGrid;
  /** The spots left out of the grid. */
  unfit: UnfitSpot[];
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

/** The least Max metal that a spot on its own can be written with, rounded up to two
 *  digits. */
function leastMaxMetal(
  spot: MetalSpot,
  width: number,
  height: number,
  rules: MetalImageRules,
): number | undefined {
  const reach = rules.extractorRadius;
  const cells = cellsFor(spot, [], width, height, rules, reach).length;
  if (cells === 0) return undefined;
  const least = spot.metal / (EXTRACTS_METAL * cells * FULL);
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
      return;
    }
    const alone =
      Number.isFinite(total) &&
      disc(spot, [], width, height, rules, total) !== null;
    if (alone) {
      unfit.push({ index, why: "crowded" });
      return;
    }
    const needs = leastMaxMetal(spot, width, height, rules);
    unfit.push({ index, why: "low", ...(needs !== undefined && { needs }) });
  });
  return { grid: { bytes, width, height }, unfit };
}

/** The grid's cells that hold metal, as `[index, byte]`, for the writer. */
export function metalCells(grid: MetalGrid): [number, number][] {
  const out: [number, number][] = [];
  grid.bytes.forEach((byte, at) => {
    if (byte > 0) out.push([at, byte]);
  });
  return out;
}
