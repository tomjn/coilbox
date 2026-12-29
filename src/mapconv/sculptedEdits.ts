/**
 * Moves what was sculpted on a map (issue #7354) with the ground when the map gets another
 * size, a copy of itself beside it, or is made symmetric.
 */

import type { Extension, MirrorKeep, Squares } from "./bindings";
import { extended } from "./extendSides";
import type { MapPoint } from "./mapDoc";
import {
  type KeepRule,
  type KeepSide,
  type KeepSlice,
  keepsSlice,
  keptBy,
  sourceNumberBy,
} from "./mirrorPlaced";
import { symmetryCopies } from "./placedCopies";
import type { Resized } from "./resizePlaced";
import { insideOf } from "./ringSlices";
import {
  type Samples,
  SQUARE,
  STEP,
  samplesOf,
  squareOf,
} from "./strokeHeights";
import { isLeftOut, ringSides } from "./symmetry";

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
function inside({ symmetry, keep }: KeepSide, x: number, z: number): number {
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

/** How much of a blended join is from a place that is so far inside the kept side. */
export function shareOf(far: number, blend: number): number {
  const t = Math.min(1, Math.max(0, (far + blend) / (2 * blend)));
  return t * t * (3 - 2 * t);
}

/** The changes with those of one slice of a ring turned into the others. A turned sample is
 *  between others, so its value is between the four round it. */
function turnedChanges(
  changes: Int32Array,
  { width, height }: Samples,
  rule: KeepSlice,
  blend: number,
): Int32Array {
  const { symmetry, slice, worldWidth, worldHeight } = rule;
  const sides = ringSides(symmetry) ?? 1;
  const copies = symmetryCopies(symmetry, worldWidth, worldHeight);
  const isKept = keptBy(rule);
  const numberOf = sourceNumberBy(rule);
  const insideSlice = insideOf({ sides, slice });
  const inside = ({ x, z }: MapPoint) =>
    insideSlice(x - worldWidth / 2, z - worldHeight / 2);
  const isOnMap = (place: MapPoint) =>
    !isLeftOut(place, symmetry, worldWidth, worldHeight);

  /** The value of the nearest sample of the kept part, looked for in squares round one that is
   *  not. A slice can be narrower than a sample near the middle. `nearest_kept` in
   *  `any_angle.rs` does the same. */
  const nearestKept = (place: MapPoint, column: number, row: number) => {
    for (let reach = 1; reach < Math.max(width, height); reach++) {
      let nearest: number | null = null;
      let least = Number.POSITIVE_INFINITY;
      for (let down = -reach; down <= reach; down++) {
        const step = Math.abs(down) === reach ? 1 : 2 * reach;
        for (let across = -reach; across <= reach; across += step) {
          const at = { x: (column + across) * STEP, z: (row + down) * STEP };
          if (!isOnMap(at) || !isKept(at)) continue;
          const far = (at.x - place.x) ** 2 + (at.z - place.z) ** 2;
          if (far >= least) continue;
          least = far;
          nearest = changes[(row + down) * width + column + across];
        }
      }
      if (nearest !== null) return nearest;
    }
    // The middle of the map is a sample that every slice has.
    return 0;
  };

  /** The value at a place on the map. A join takes those of other slices too. */
  const sampled = (place: MapPoint, isJoin: boolean): number => {
    const west = Math.floor(place.x / STEP);
    const north = Math.floor(place.z / STEP);
    // Those past an edge get no share.
    const east = Math.min(width - 1, west + 1);
    const south = Math.min(height - 1, north + 1);
    const values = [
      changes[north * width + west],
      changes[north * width + east],
      changes[south * width + west],
      changes[south * width + east],
    ];
    const takesAll = isJoin || inside(place) > Math.SQRT2 * STEP;
    if (takesAll && values.every((value) => value === values[0]))
      return values[0];
    const across = place.x / STEP - west;
    const down = place.z / STEP - north;
    const shares = [
      (1 - across) * (1 - down),
      across * (1 - down),
      (1 - across) * down,
      across * down,
    ];
    let sum = 0;
    let total = 0;
    for (let n = 0; n < 4; n++) {
      const corner = {
        x: (n % 2 ? east : west) * STEP,
        z: (n < 2 ? north : south) * STEP,
      };
      if (!takesAll && !isKept(corner)) continue;
      sum += shares[n] * values[n];
      total += shares[n];
    }
    return total > 0
      ? sum / total
      : nearestKept(place, west + Math.round(across), north + Math.round(down));
  };

  const next = changes.slice();
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const p = { x: column * STEP, z: row * STEP };
      const number = numberOf(p);
      if (number === 0 && blend <= 0) continue;
      /** The place turned into the kept slice, and then by some slices more. */
      const turned = (more: number) => {
        const by = (number + more + sides) % sides;
        return by === 0 ? p : copies[by - 1].at(p);
      };
      let sum = 0;
      let total = 0;
      /** Adds what is so many slices from the kept one, and answers whether it has a share. */
      const add = (more: number) => {
        const place = turned(more);
        const share = shareOf(inside(place), blend);
        if (share > 0 && isOnMap(place)) {
          sum += share * sampled(place, true);
          total += share;
        }
        return share > 0;
      };
      if (blend > 0) {
        // Each way from the kept slice, a place is further from it than the one before.
        for (let more = 0; more <= sides / 2 && add(more); more++);
        for (let more = 1; more < sides / 2 && add(-more); more++);
      }
      const source = turned(0);
      if (total > 0) next[row * width + column] = Math.round(sum / total);
      else if (isOnMap(source))
        next[row * width + column] = Math.round(sampled(source, false));
    }
  return next;
}

/**
 * The changes with those of the kept side in place of the others, as `mirror.rs` does it to
 * a heightmap. Ground whose source is outside the map keeps what it has. `blend` softens the
 * join over that many elmos.
 */
export function mirroredChanges(
  changes: Int32Array,
  map: Samples,
  kept: KeepRule,
  blend = 0,
): Int32Array {
  const { width, height } = map;
  const worldWidth = (width - 1) * STEP;
  const worldHeight = (height - 1) * STEP;
  const rule: KeepRule = { ...kept, worldWidth, worldHeight };
  if (keepsSlice(rule)) return turnedChanges(changes, map, rule, blend);
  const copies = symmetryCopies(rule.symmetry, worldWidth, worldHeight);
  const numberOf = sourceNumberBy(rule);
  const placesOf = (p: MapPoint) => copies.map((copy) => copy.at(p));
  const valueAt = ({ x, z }: MapPoint) =>
    changes[(z / STEP) * width + x / STEP];
  const weightOf = ({ x, z }: MapPoint) =>
    shareOf(inside(rule, x - worldWidth / 2, z - worldHeight / 2), blend);

  /** The value of a place on the kept side, which its copies get too. */
  const keptValue = (p: MapPoint): number => {
    const own = valueAt(p);
    if (blend <= 0) return own;
    let weight = weightOf(p);
    let sum = weight * own;
    for (const copy of placesOf(p)) {
      const share = weightOf(copy);
      sum += share * valueAt(copy);
      weight += share;
    }
    return weight > 0 ? sum / weight : own;
  };

  const next = changes.slice();
  const done = new Uint8Array(changes.length);
  const work = (p: MapPoint, places: MapPoint[]) => {
    const at = (p.z / STEP) * width + p.x / STEP;
    if (done[at]) return;
    done[at] = 1;
    const number = numberOf(p);
    next[at] = Math.round(keptValue(number === 0 ? p : places[number - 1]));
  };
  // Only what a change is on or goes to can get another, and most maps are changed in few
  // places.
  for (let at = 0; at < changes.length; at++) {
    if (changes[at] === 0) continue;
    const column = at % width;
    const p = { x: column * STEP, z: ((at - column) / width) * STEP };
    const places = placesOf(p);
    work(p, places);
    for (const place of places) work(place, placesOf(place));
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
