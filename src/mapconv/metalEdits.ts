/**
 * What the Metal tool does to a map's metal spots (issue #6075).
 *
 * Every function takes the document's `metalSpots` and answers a new list, so a
 * change is one `change` call and one undo step. Positions are in elmos from the
 * map's north west corner. `metal` is the metal a second an extractor with
 * `extractsMetal` 0.001 (`EXTRACTS_METAL`) takes on the spot, the figure
 * `map_metal_layout.lua` gives too.
 *
 * Placing, moving and deleting with mirrored copies is `placedEdits.ts`, which
 * says how copies are found. Pure arithmetic, so it tests without a scene.
 */

import { median } from "@/lib/median";
import { clampToMap } from "@/placement/pointer";

import type { IndoorLook, MapPoint, Mark, MetalSpot } from "./mapDoc";
import { EXTRACTS_METAL, METAL_CELL } from "./metalSpots";
import { copiedLook, copyWays } from "./placedCopies";
import {
  changeThing,
  copiesAt,
  deleteThing,
  type ListEdit,
  placeThing,
} from "./placedEdits";
import { near, type Symmetry } from "./symmetry";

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

/** A point on the nearest 16 elmo cell corner, held on the map. */
export function snapToCell(
  at: MapPoint,
  worldWidth: number,
  worldHeight: number,
): MapPoint {
  return clampToMap(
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

/** An amount as the Metal tool shows it: to two decimals, and one under 1 to two
 *  digits, because the spots found in a metal map can be a few thousandths. */
export const amountText = (metal: number): string =>
  String(
    Math.abs(metal) < 1
      ? Number(metal.toPrecision(2))
      : Math.round(metal * 100) / 100,
  );

/** The indices of the copies of the spot at `index`, which change with it. */
export const copiesOfSpot = (
  spots: MetalSpot[],
  index: number,
  rule: MirrorRule,
): number[] =>
  spots[index]
    ? copiesAt(spots, index, spots[index], rule).filter((at) => at !== null)
    : [];

const spotEdit = ({ list, selected }: ListEdit<MetalSpot>): SpotEdit => ({
  spots: list,
  selected,
});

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
  return spotEdit(placeThing(spots, placed, rule));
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
  const target = clampToMap(to, rule.worldWidth, rule.worldHeight);
  const moved: MetalSpot = { ...old, x: target.x, z: target.z };
  return spotEdit(changeThing(spots, index, moved, rule));
}

/** Take the spot at `index` away, and its copies. Nothing is selected after. */
export function deleteSpot(
  spots: MetalSpot[],
  index: number,
  rule: MirrorRule,
): SpotEdit {
  return spotEdit(deleteThing(spots, index, rule));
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

/** `list` with `indoor` on the spot or vent at `index` and, turned as it lies, on its copies.
 *  `isCopy` says what a copy of it can be, where the list has other things too. */
export function withIndoor<T extends MapPoint & { indoor?: IndoorLook }>(
  list: T[],
  index: number,
  indoor: IndoorLook,
  rule: MirrorRule,
  isCopy: (thing: T) => boolean = () => true,
): T[] {
  const thing = list[index];
  if (!thing) return list;
  const { symmetry, worldWidth, worldHeight } = rule;
  const looks = new Map([[index, indoor]]);
  const others = list.flatMap((one, n) =>
    n === index || isCopy(one) ? [n] : [],
  );
  const ways = rule.on
    ? copyWays(thing, symmetry, worldWidth, worldHeight)
    : [];
  copiesAt(
    others.map((n) => list[n]),
    others.indexOf(index),
    thing,
    rule,
  ).forEach((at, n) => {
    if (at !== null) looks.set(others[at], copiedLook(indoor, ways[n]));
  });
  return list.map((one, n) => {
    const look = looks.get(n);
    if (!look) return one;
    const next: T = { ...one, indoor: look };
    if (Object.keys(look).length === 0) next.indoor = undefined;
    return next;
  });
}

/** `list` with `marks` on every spot in place of its own. */
export function withAllMarks<T extends { marks?: Mark[] }>(
  list: T[],
  marks: Mark[] | undefined,
): T[] {
  return list.map((item) => {
    const next = { ...item, marks };
    if (!marks) delete next.marks;
    return next;
  });
}

/** Whether every spot has exactly `marks`: the same pictures at the same places. */
export function allHaveMarks(
  list: { marks?: Mark[] }[],
  marks: readonly Mark[] = [],
): boolean {
  return list.every(
    ({ marks: own = [] }) =>
      own.length === marks.length &&
      own.every(
        (m, i) =>
          m.picture === marks[i].picture &&
          m.x === marks[i].x &&
          m.z === marks[i].z,
      ),
  );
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
 *  at the same place, and with what the author chose for it in a room. */
export function keepMarks(found: MetalSpot[], spots: MetalSpot[]): MetalSpot[] {
  return found.map((s) => {
    const { marks, indoor } = spots.find((old) => near(old, s)) ?? {};
    return marks || indoor
      ? { ...s, ...(marks && { marks }), ...(indoor && { indoor }) }
      : s;
  });
}

/** The middle amount, or the mean of the two in the middle. Zero for no spots. */
export function medianMetal(spots: MetalSpot[]): number {
  return median(spots.map((s) => s.metal)) ?? 0;
}

/**
 * Every spot whose amount is within `percent` of the median gets the median,
 * as PyMapConv's `--normalizemetal` does. A spot exactly `percent` away counts
 * as within it. The slack is for floating point, where 2.3 is not quite 15
 * percent from 2.0 in either direction.
 */
export function evenOut(spots: MetalSpot[], percent: number): MetalSpot[] {
  if (!Number.isFinite(percent) || percent < 0) return spots;
  const middle = medianMetal(spots);
  const reach = (Math.abs(middle) * percent) / 100;
  return spots.map((s) =>
    Math.abs(s.metal - middle) <= reach + 1e-9 ? { ...s, metal: middle } : s,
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

/** Which way an arrow key moves something `step` elmos, or null for any other
 *  key. */
export function nudgeFor(key: string, step: number): MapPoint | null {
  switch (key) {
    case "ArrowLeft":
      return { x: -step, z: 0 };
    case "ArrowRight":
      return { x: step, z: 0 };
    case "ArrowUp":
      return { x: 0, z: -step };
    case "ArrowDown":
      return { x: 0, z: step };
    default:
      return null;
  }
}
