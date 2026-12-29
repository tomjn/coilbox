/**
 * Moves what was sculpted on a map (issue #7354) with the ground when the map gets another
 * size, a copy of itself beside it, or is made symmetric.
 */

import type { Extension, MirrorKeep, Squares } from "./bindings";
import { extended } from "./extendSides";
import type { MapPoint } from "./mapDoc";
import { type KeepRule, keptBy, keptOf } from "./mirrorPlaced";
import { symmetryCopies } from "./placedCopies";
import type { Resized } from "./resizePlaced";
import {
  type Samples,
  SQUARE,
  STEP,
  samplesOf,
  squareOf,
} from "./strokeHeights";

/** The changes on the map of the new size. Those of ground that is cut off are gone, and new
 *  ground has none. */
export function movedChanges(
  changes: Int32Array,
  from: Samples,
  { by, to }: Resized,
): Int32Array {
  const map = samplesOf(to);
  const next = new Int32Array(map.width * map.height);
  const x = by.x / STEP;
  const z = by.z / STEP;
  const west = Math.max(0, x);
  const east = Math.min(map.width, from.width + x);
  const south = Math.min(map.height, from.height + z);
  if (west >= east) return next;
  for (let row = Math.max(0, z); row < south; row++) {
    const old = (row - z) * from.width - x;
    next.set(changes.subarray(old + west, old + east), row * map.width + west);
  }
  return next;
}

/** The changes with those of each copy that the map is extended with. Where a copy meets the
 *  map, the map's own stay. */
export function copiedChanges(
  changes: Int32Array,
  from: Samples,
  extension: Extension,
  size: Resized["from"],
): Int32Array {
  const { resized, own, copies } = extended(extension, size);
  const next = movedChanges(changes, from, resized);
  const { width, height } = samplesOf(resized.to);
  const taken = new Uint8Array(width * height);
  // The map itself comes first, which leaves its own samples as they are.
  for (const placeOf of [(at: MapPoint) => at, ...copies.map(({ at }) => at)])
    for (let row = 0; row < from.height; row++)
      for (let column = 0; column < from.width; column++) {
        const place = placeOf({
          x: own.x + column * STEP,
          z: own.z + row * STEP,
        });
        const at = (place.z / STEP) * width + place.x / STEP;
        if (taken[at]) continue;
        taken[at] = 1;
        next[at] = changes[row * from.width + column];
      }
  return next;
}

/** How far inside the kept side a place is, from the middle of the map, as `Rule::inside` in
 *  `mirror.rs` has it. Below 0 outside it. */
function inside({ symmetry, keep }: KeepRule, x: number, z: number): number {
  if (symmetry === "quarterTurn" || symmetry === "bothMirrors")
    return Math.min(
      keep === "northEast" || keep === "southEast" ? x : -x,
      keep === "southEast" || keep === "southWest" ? z : -z,
    );
  const sides: Record<MirrorKeep, number> = {
    ...{ west: -x, east: x, north: -z, south: z },
    ...{ northEast: (x - z) * Math.SQRT1_2, southWest: (z - x) * Math.SQRT1_2 },
    ...{
      northWest: (-x - z) * Math.SQRT1_2,
      southEast: (x + z) * Math.SQRT1_2,
    },
  };
  return sides[keep];
}

/**
 * The changes with those of the kept side in place of the others, as `mirror.rs` does it to
 * a heightmap. It takes any copy that `symmetryCopies` gives. Where that turns a sample to a
 * place between samples, the value is between the four round it, of those that are on the
 * kept side. Ground whose source is outside the map keeps what it has.
 *
 * `blend` softens the join over that many elmos. Copies between samples have no blend yet.
 */
export function mirroredChanges(
  changes: Int32Array,
  { width, height }: Samples,
  { symmetry, keep }: KeepRule,
  blend = 0,
): Int32Array {
  const worldWidth = (width - 1) * STEP;
  const worldHeight = (height - 1) * STEP;
  const rule: KeepRule = { symmetry, keep, worldWidth, worldHeight };
  const copies = symmetryCopies(symmetry, worldWidth, worldHeight);
  const between = copies.some(({ way }) => way.turn % 1 !== 0);
  const isKept = keptBy(rule);
  const placesOf = (p: MapPoint) => copies.map((copy) => copy.at(p));
  const isOnMap = ({ x, z }: MapPoint) =>
    x >= 0 && z >= 0 && x <= worldWidth && z <= worldHeight;

  const sampled = ({ x, z }: MapPoint): number => {
    const west = Math.floor(x / STEP);
    const north = Math.floor(z / STEP);
    const across = x / STEP - west;
    const down = z / STEP - north;
    let sum = 0;
    let total = 0;
    let nearest = 0;
    let most = 0;
    for (const [column, row, share] of [
      [west, north, (1 - across) * (1 - down)],
      [west + 1, north, across * (1 - down)],
      [west, north + 1, (1 - across) * down],
      [west + 1, north + 1, across * down],
    ]) {
      if (share === 0) continue;
      const value = changes[row * width + column];
      if (share > most) {
        most = share;
        nearest = value;
      }
      if (between && !isKept({ x: column * STEP, z: row * STEP })) continue;
      sum += share * value;
      total += share;
    }
    return total > 0 ? sum / total : nearest;
  };

  const weightOf = ({ x, z }: MapPoint) => {
    const far = inside(rule, x - worldWidth / 2, z - worldHeight / 2);
    const t = Math.min(1, Math.max(0, (far + blend) / (2 * blend)));
    return t * t * (3 - 2 * t);
  };
  /** The value of a place on the kept side, which its copies get too. */
  const keptValue = (p: MapPoint): number => {
    const own = sampled(p);
    if (blend <= 0 || between) return own;
    let weight = weightOf(p);
    let sum = weight * own;
    for (const copy of placesOf(p)) {
      const share = weightOf(copy);
      sum += share * sampled(copy);
      weight += share;
    }
    return weight > 0 ? sum / weight : own;
  };

  const next = changes.slice();
  const done = new Uint8Array(changes.length);
  const work = (column: number, row: number) => {
    if (column < 0 || row < 0 || column >= width || row >= height) return;
    const at = row * width + column;
    if (done[at]) return;
    done[at] = 1;
    const p = { x: column * STEP, z: row * STEP };
    const places = [p, ...placesOf(p)];
    const source = places[keptOf(places, rule)];
    if (isOnMap(source)) next[at] = Math.round(keptValue(source));
  };
  // Only what a change is on or goes to can get another, and most maps are changed in few
  // places.
  const [first, last] = between ? [-1, 2] : [0, 0];
  for (let at = 0; at < changes.length; at++) {
    if (changes[at] === 0) continue;
    const column = at % width;
    const row = (at - column) / width;
    work(column, row);
    for (const place of placesOf({ x: column * STEP, z: row * STEP })) {
      const x = Math.floor(place.x / STEP);
      const z = Math.floor(place.z / STEP);
      for (let down = first; down <= last; down++)
        for (let across = first; across <= last; across++)
          work(x + across, z + down);
    }
  }
  return next;
}

/** What is sculpted on a map, and the names of its squares. */
export interface Sculpting {
  changes: Int32Array | null;
  map: Samples;
  names: Squares;
}

export interface Resculpted {
  changes: Int32Array;
  map: Samples;
  /** How far the old ground moved, in elmos. */
  by?: MapPoint;
}

/** The squares of other changes: the names of those that have a file already, and the values
 *  of those that need one. */
export function newSquares(
  { changes: before, map: from, names }: Sculpting,
  { changes, map, by = { x: 0, z: 0 } }: Resculpted,
): { kept: Squares; changed: Map<string, Int32Array> } {
  const kept: Squares = {};
  const changed = new Map<string, Int32Array>();
  for (let row = 0; row * SQUARE < map.height; row++)
    for (let column = 0; column * SQUARE < map.width; column++) {
      const key = `${column},${row}`;
      const square = squareOf(changes, key, map);
      if (square.every((value) => value === 0)) continue;
      const oldColumn = column - by.x / STEP / SQUARE;
      const oldRow = row - by.z / STEP / SQUARE;
      const oldKey = `${oldColumn},${oldRow}`;
      const name = names[oldKey];
      // The file of a square that reached past the edge can hold more than is on the map.
      const same =
        name !== undefined &&
        (oldColumn + 1) * SQUARE <= from.width &&
        (oldRow + 1) * SQUARE <= from.height &&
        squareOf(before, oldKey, from).every((v, at) => v === square[at]);
      if (same) kept[key] = name;
      else changed.set(key, square);
    }
  return { kept, changed };
}
