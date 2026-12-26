/**
 * What the Metal tool does to a map's metal spots (issue #6075).
 *
 * Every function takes the document's `metalSpots` and answers a new list, so a
 * change is one `change` call and one undo step. Positions are in elmos from the
 * map's north west corner. `metal` is the metal a second an extractor with
 * `extractsMetal` 0.001 (`EXTRACTS_METAL`) takes on the spot, the figure
 * `map_metal_layout.lua` gives too.
 *
 * The document keeps no link between a spot and its copies on the other side of
 * the symmetry, because `coilbox-map.json` holds a flat list. A spot's copies
 * are found by position: they are the spots that sit where `mirrored` puts the
 * spot's old position. A copy the author has since deleted is not found, and is
 * not put back. Pure arithmetic, so it tests without a scene.
 */

import type { MapPoint, Mark, MetalSpot } from "./mapDoc";
import { EXTRACTS_METAL, METAL_CELL } from "./metalSpots";
import { copyWays, turnedCopy } from "./placedCopies";
import { mirrored, mirroredMarks, type Symmetry } from "./symmetry";

/** How far apart, in elmos, two positions can be and still be the same place. */
const SAME_PLACE = 0.5;

/** The map's size and the symmetry the tool mirrors across. `on` is the
 *  "Mirror what I place" switch: off, no spot has copies. */
export interface MirrorRule {
  symmetry: Symmetry;
  worldWidth: number;
  worldHeight: number;
  on: boolean;
}

/** A new list of spots, and which of them the edit leaves selected. */
export interface SpotEdit {
  spots: MetalSpot[];
  selected: number | null;
}

/** How far an arrow key moves the selected spot, in elmos. */
export const NUDGE = METAL_CELL;

/** A point held on the map. */
export function clampToWorld(
  at: MapPoint,
  worldWidth: number,
  worldHeight: number,
): MapPoint {
  return {
    x: Math.min(worldWidth, Math.max(0, at.x)),
    z: Math.min(worldHeight, Math.max(0, at.z)),
  };
}

/** A point on the nearest 16 elmo cell corner, held on the map. */
export function snapToCell(
  at: MapPoint,
  worldWidth: number,
  worldHeight: number,
): MapPoint {
  return clampToWorld(
    {
      x: Math.round(at.x / METAL_CELL) * METAL_CELL,
      z: Math.round(at.z / METAL_CELL) * METAL_CELL,
    },
    worldWidth,
    worldHeight,
  );
}

/** The spots `findSpots` found in a metal map, as the document keeps them: a
 *  position and the metal a second at the map's `maxMetal`, without the cells
 *  they were found from. */
export function docSpots(found: MetalSpot[], maxMetal: number): MetalSpot[] {
  return found.map(({ x, z, metal }) => ({
    // To a whole elmo. Leftover bytes move a drawn disc's centre by less than
    // that, and the spot has to draw back as it was.
    x: Math.round(x),
    z: Math.round(z),
    // Rounded past what a byte can hold apart, to drop float noise.
    metal: Math.round(metal * EXTRACTS_METAL * maxMetal * 1e9) / 1e9,
  }));
}

const near = (a: MapPoint, b: MapPoint) =>
  Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.z - b.z) <= SAME_PLACE;

/** Where `at`'s copies go: none with the switch off. */
function copiesOf(at: MapPoint, rule: MirrorRule): MapPoint[] {
  return rule.on
    ? mirrored(at, rule.symmetry, rule.worldWidth, rule.worldHeight)
    : [];
}

/** The copies of `spot`, each with its amount and with its marks mirrored. */
function spotCopies(spot: MetalSpot, rule: MirrorRule): MetalSpot[] {
  const { symmetry, worldWidth: w, worldHeight: h } = rule;
  const marks = mirroredMarks(spot, symmetry, w, h);
  return copiesOf(spot, rule).map((place, i) => ({
    ...place,
    metal: spot.metal,
    ...(marks[i] && { marks: marks[i] }),
  }));
}

/**
 * The spot standing at each of `at`'s copy positions, in the order `mirrored`
 * lists them, or null where none stands. A spot answers for one position only,
 * and the spot at `index` answers for none.
 */
function copiesAt(
  spots: MetalSpot[],
  index: number,
  at: MapPoint,
  rule: MirrorRule,
): (number | null)[] {
  const claimed = new Set<number>([index]);
  return copiesOf(at, rule).map((place) => {
    const found = spots.findIndex((s, i) => !claimed.has(i) && near(s, place));
    if (found < 0) return null;
    claimed.add(found);
    return found;
  });
}

/** The indices of the copies of the spot at `index`, which change with it. */
export const copiesOfSpot = (
  spots: MetalSpot[],
  index: number,
  rule: MirrorRule,
): number[] =>
  spots[index]
    ? copiesAt(spots, index, spots[index], rule).filter((at) => at !== null)
    : [];

/**
 * Add a spot at `at`, with a copy of it wherever the symmetry puts one. A copy
 * lands only where no spot already stands. The new spot is the one selected. It
 * and its copies get `marks`.
 */
export function placeSpot(
  spots: MetalSpot[],
  at: MapPoint,
  metal: number,
  rule: MirrorRule,
  marks?: Mark[],
): SpotEdit {
  const placed: MetalSpot = {
    x: at.x,
    z: at.z,
    metal,
    ...(marks && { marks }),
  };
  const next = [...spots, placed];
  for (const copy of spotCopies(placed, rule)) {
    if (!next.some((s) => near(s, copy))) next.push(copy);
  }
  return { spots: next, selected: spots.length };
}

/**
 * Move the spot at `index` to `to`, held on the map, and its copies to where the
 * symmetry now puts them, each keeping its own amount and marks. When the spot has
 * more copies in one place than in the other, because it moved onto or off an axis,
 * its old copies go and it gets the new ones, with its own amount and marks.
 */
export function moveSpot(
  spots: MetalSpot[],
  index: number,
  to: MapPoint,
  rule: MirrorRule,
): SpotEdit {
  const old = spots[index];
  if (!old) return { spots, selected: null };
  const target = clampToWorld(to, rule.worldWidth, rule.worldHeight);
  const found = copiesAt(spots, index, old, rule);
  const copies = copiesOf(target, rule);
  const moved: MetalSpot = { ...old, x: target.x, z: target.z };
  const next: (MetalSpot | null)[] = spots.map((s, i) =>
    i === index ? moved : s,
  );
  const extra: MetalSpot[] = [];
  if (found.length === copies.length) {
    const { symmetry, worldWidth: w, worldHeight: h } = rule;
    const from = copyWays(old, symmetry, w, h);
    const to = copyWays(target, symmetry, w, h);
    found.forEach((at, i) => {
      if (at !== null)
        next[at] = { ...turnedCopy(spots[at], from[i], to[i]), ...copies[i] };
    });
  } else {
    for (const at of found) if (at !== null) next[at] = null;
    extra.push(...spotCopies(moved, rule));
  }
  const kept = next.filter((s): s is MetalSpot => s !== null);
  const result = [
    ...kept,
    ...extra.filter((e) => !kept.some((s) => near(s, e))),
  ];
  return { spots: result, selected: kept.indexOf(moved) };
}

/** Take the spot at `index` away, and its copies. Nothing is selected after. */
export function deleteSpot(
  spots: MetalSpot[],
  index: number,
  rule: MirrorRule,
): SpotEdit {
  const old = spots[index];
  if (!old) return { spots, selected: null };
  const gone = new Set<number>([index]);
  for (const at of copiesAt(spots, index, old, rule)) {
    if (at !== null) gone.add(at);
  }
  return { spots: spots.filter((_, i) => !gone.has(i)), selected: null };
}

/** The spot at `index` with `metal`. Its copies keep their own amounts. */
export function setMetal(
  spots: MetalSpot[],
  index: number,
  metal: number,
): MetalSpot[] {
  return spots.map((s, i) => (i === index ? { ...s, metal } : s));
}

/** `list` with `marks` on the spot or vent at `index` in place of its own. */
export function withMarks<T extends { marks?: Mark[] }>(
  list: T[],
  index: number,
  marks: Mark[] | undefined,
): T[] {
  return list.map((item, i) => {
    if (i !== index) return item;
    const next = { ...item, marks };
    if (!marks) delete next.marks;
    return next;
  });
}

/** Whether the two lists have the same amounts at the same places. Marks do not
 *  count, because a layout file has none. */
export function sameMetal(a: MetalSpot[], b: MetalSpot[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (s, i) => s.x === b[i].x && s.z === b[i].z && s.metal === b[i].metal,
    )
  );
}

/** `found`, spots with no marks, each with those of the spot of `spots` that is
 *  at the same place. */
export function keepMarks(found: MetalSpot[], spots: MetalSpot[]): MetalSpot[] {
  return found.map((s) => {
    const marks = spots.find((old) => near(old, s))?.marks;
    return marks ? { ...s, marks } : s;
  });
}

/** The middle amount, or the mean of the two in the middle. Zero for no spots. */
export function medianMetal(spots: MetalSpot[]): number {
  if (spots.length === 0) return 0;
  const sorted = spots.map((s) => s.metal).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Every spot whose amount is within `percent` of the median gets the median,
 * as PyMapConv's `--normalizemetal` does. A spot exactly `percent` away counts
 * as within it. The slack is for floating point, where 2.3 is not quite 15
 * percent from 2.0 in either direction.
 */
export function evenOut(spots: MetalSpot[], percent: number): MetalSpot[] {
  if (!Number.isFinite(percent) || percent < 0) return spots;
  const median = medianMetal(spots);
  const reach = (Math.abs(median) * percent) / 100;
  return spots.map((s) =>
    Math.abs(s.metal - median) <= reach + 1e-9 ? { ...s, metal: median } : s,
  );
}

/** The distance in elmos from a spot to the nearest of `starts`, or null with
 *  no starts. */
export function nearestStart(
  spot: MapPoint,
  starts: MapPoint[],
): number | null {
  let best: number | null = null;
  for (const start of starts) {
    const d = Math.hypot(start.x - spot.x, start.z - spot.z);
    if (best === null || d < best) best = d;
  }
  return best;
}

/** Which way an arrow key moves a spot, in elmos, or null for any other key. */
export function nudgeFor(key: string): MapPoint | null {
  switch (key) {
    case "ArrowLeft":
      return { x: -NUDGE, z: 0 };
    case "ArrowRight":
      return { x: NUDGE, z: 0 };
    case "ArrowUp":
      return { x: 0, z: -NUDGE };
    case "ArrowDown":
      return { x: 0, z: NUDGE };
    default:
      return null;
  }
}
