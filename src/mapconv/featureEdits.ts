/**
 * What the Features tool does to a map's features (issue #6081).
 *
 * Every function takes the document's `features` and answers a new list, so a
 * change is one `change` call and one undo step. Positions are in elmos from the
 * map's north west corner. `rot` is in degrees, where 0 faces south and a
 * positive angle turns towards the east.
 *
 * The document keeps no link between a feature and its copies on the other side
 * of the symmetry. A feature's copies are found by name and position: they are
 * the features of the same type that sit where `mirroredFeature` puts the old
 * one. A copy the author has since deleted is not found, and is not put back. An
 * indoor piece can have another piece for its copy, such as the left fin for the
 * right one.
 *
 * A selection is a list of indices into `features`. When a selection moves or
 * turns, a feature that is itself selected goes where the selection takes it,
 * and only the copies that are not selected follow their originals. Without
 * that, selecting a feature and its copy and moving both would move the copy
 * twice. Pure arithmetic, so it tests without a scene.
 */

import type { FeatureType } from "@/content/bindings";
import { clampToMap } from "@/placement/pointer";
import type { MapFeature, MapPoint, Mark } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { copiedLook, copyWays, turnedCopy } from "./placedCopies";
import {
  mirrored,
  mirroredFeature,
  mirroredMarks,
  near,
  normalRot,
  SAME_PLACE,
} from "./symmetry";

/** How far an arrow key moves the selection, in elmos: the heightmap's spacing. */
export const NUDGE = 8;

/** How far `[` and `]` turn a feature, in degrees. */
export const TURN = 15;

/** The geothermal vent. Not a type any game defines: the engine makes a vent
 *  wherever a map places a feature of this name. */
export const GEO_VENT = "GeoVent";

/** Whether a feature's name is the geothermal vent's. */
export function isVent(name: string): boolean {
  return sameType(name, GEO_VENT);
}

/** The placed geothermal vents with no marks of their own, which take the
 *  document's `ventMark`. */
export function plainVents(features: readonly MapFeature[]): MapFeature[] {
  return features.filter((f) => isVent(f.name) && !f.marks);
}

/** A new list of features, and which of them the edit leaves selected. */
export interface FeatureEdit {
  features: MapFeature[];
  selected: number[];
}

/** An angle chosen at random, in whole degrees. `random` is `Math.random`'s
 *  shape, so a test can hand it a fixed answer. */
export function randomRot(random: () => number = Math.random): number {
  return Math.floor(random() * 360);
}

/** The angle, in whole degrees, that has a feature at `from` face `to`, or null
 *  when they are the same place. */
export function rotTowards(from: MapPoint, to: MapPoint): number | null {
  const x = to.x - from.x;
  const z = to.z - from.z;
  if (x === 0 && z === 0) return null;
  return normalRot(Math.round((Math.atan2(x, z) * 180) / Math.PI));
}

const sameType = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Where `feature`'s copies go: none with the switch off. */
function copiesOf(feature: MapFeature, rule: MirrorRule) {
  return rule.on
    ? mirroredFeature(feature, rule.symmetry, rule.worldWidth, rule.worldHeight)
    : [];
}

/** The copies of `feature`, with its marks mirrored too. */
function featureCopies(feature: MapFeature, rule: MirrorRule): MapFeature[] {
  const { symmetry, worldWidth: w, worldHeight: h } = rule;
  const marks = mirroredMarks(feature, symmetry, w, h);
  const { name, indoor } = feature;
  const ways = indoor ? copyWays(feature, symmetry, w, h) : [];
  return copiesOf(feature, rule).map((copy, i) => ({
    name,
    ...copy,
    ...(marks[i] && { marks: marks[i] }),
    ...(indoor && { indoor: copiedLook(indoor, ways[i]) }),
  }));
}

/** The side of the squares that `finder` sorts features into, in elmos. */
const FIND_CELL = 2;

/** Finds the first feature of a type at a place, but for those in `taken`. */
type Find = (
  name: string,
  at: MapPoint,
  taken: ReadonlySet<number>,
) => number | undefined;

/** The features are sorted by type and place when the first is looked for, because a
 *  selection of thousands would else look through all of them for each one. */
function finder(features: MapFeature[]): Find {
  let cells: Map<string, number[]> | null = null;
  const cell = (at: number) => Math.floor(at / FIND_CELL);
  const key = (name: string, x: number, z: number) =>
    `${x} ${z} ${name.toLowerCase()}`;
  const sorted = () => {
    const all = new Map<string, number[]>();
    features.forEach(({ name, x, z }, i) => {
      const own = key(name, cell(x), cell(z));
      const there = all.get(own);
      if (there) there.push(i);
      else all.set(own, [i]);
    });
    return all;
  };
  return (name, at, taken) => {
    cells ??= sorted();
    let first: number | undefined;
    // More than `near` allows, so that rounding leaves no square out.
    const reach = SAME_PLACE * 2;
    for (let x = cell(at.x - reach); x <= cell(at.x + reach); x++)
      for (let z = cell(at.z - reach); z <= cell(at.z + reach); z++) {
        const found = cells
          .get(key(name, x, z))
          ?.find((i) => !taken.has(i) && near(features[i], at));
        if (found !== undefined && (first === undefined || found < first))
          first = found;
      }
    return first;
  };
}

/**
 * The feature standing at each of the copy places of `old`, in the order
 * `mirroredFeature` lists them, or null where none stands. A feature answers for
 * one place only, and none in `taken` answers at all. Each one found is added to
 * `taken`.
 *
 * Before #7632 the copy of an indoor piece was always the same piece, turned as if its halves
 * were alike. A map can still have one of those, and it is found as well.
 */
function copiesAt(
  old: MapFeature,
  find: Find,
  taken: Set<number>,
  rule: MirrorRule,
): (number | null)[] {
  const before = mirrored(
    old,
    rule.symmetry,
    rule.worldWidth,
    rule.worldHeight,
  );
  return copiesOf(old, rule).map((place, n) => {
    const found =
      find(place.name ?? old.name, place, taken) ??
      find(old.name, before[n], taken);
    if (found === undefined) return null;
    taken.add(found);
    return found;
  });
}

/** The indices that name a feature, once each. */
function valid(features: MapFeature[], indices: number[]): number[] {
  return [...new Set(indices)].filter((i) => !!features[i]);
}

/** A selected feature, and the feature at each of its copy places, or null where none
 *  stands or that one is selected too. */
export interface WithCopies {
  feature: MapFeature;
  copies: (MapFeature | null)[];
}

/** The selected features, each with its copies. */
export function withCopies(
  features: MapFeature[],
  indices: number[],
  rule: MirrorRule,
): WithCopies[] {
  const chosen = valid(features, indices);
  const taken = new Set(chosen);
  const find = finder(features);
  return chosen.map((index) => ({
    feature: features[index],
    copies: copiesAt(features[index], find, taken, rule).map((at) =>
      at === null ? null : features[at],
    ),
  }));
}

/** Where the copies are once the selected features have moved by `by`, as `moveFeatures`
 *  puts them. One that comes off an axis gets copies it did not have. */
export const movedCopies = (
  selected: readonly WithCopies[],
  by: MapPoint,
  rule: MirrorRule,
): MapPoint[] =>
  selected.flatMap(({ feature, copies }) => {
    const moved = { ...feature, x: feature.x + by.x, z: feature.z + by.z };
    const places = copiesOf(moved, rule);
    return places.length === copies.length
      ? places.filter((_, n) => copies[n] !== null)
      : places;
  });

/**
 * Add a feature of type `name` at `at`, held on the map and facing `rot`, with a
 * copy of it wherever the symmetry puts one. A copy lands only where a feature
 * of that type does not already stand. The new feature is the one selected.
 */
export function placeFeature(
  features: MapFeature[],
  placing: { name: string; at: MapPoint; rot: number; marks?: Mark[] },
  rule: MirrorRule,
): FeatureEdit {
  const at = clampToMap(placing.at, rule.worldWidth, rule.worldHeight);
  const placed: MapFeature = {
    name: placing.name,
    x: at.x,
    z: at.z,
    rot: normalRot(placing.rot),
    ...(placing.marks && { marks: placing.marks }),
  };
  const next = [...features, placed];
  for (const copy of featureCopies(placed, rule)) {
    if (!next.some((f) => sameType(f.name, copy.name) && near(f, copy))) {
      next.push(copy);
    }
  }
  return { features: next, selected: [features.length] };
}

/**
 * Change each selected feature by `change`, and its copies to where the symmetry
 * now puts them, each copy keeping its own name unless it is an indoor piece whose image is
 * another. When a feature has copies in one
 * place and not the other, because it moved onto or off an axis, its old copies
 * go and it gets the new ones.
 */
function editFeatures(
  features: MapFeature[],
  indices: number[],
  change: (feature: MapFeature) => MapFeature,
  rule: MirrorRule,
): FeatureEdit {
  const chosen = valid(features, indices);
  if (chosen.length === 0) return { features, selected: [] };
  // The selected are themselves, never another's copy.
  const taken = new Set(chosen);
  const next: (MapFeature | null)[] = [...features];
  const extra: MapFeature[] = [];
  const find = finder(features);
  for (const index of chosen) {
    const old = features[index];
    const moved = change(old);
    next[index] = moved;
    const found = copiesAt(old, find, taken, rule);
    const copies = copiesOf(moved, rule);
    if (found.length === copies.length) {
      const { symmetry, worldWidth: w, worldHeight: h } = rule;
      const from = copyWays(old, symmetry, w, h);
      const to = copyWays(moved, symmetry, w, h);
      found.forEach((at, i) => {
        if (at === null) return;
        const copy = turnedCopy(features[at], from[i], to[i]);
        next[at] = { ...copy, ...copies[i] };
      });
    } else {
      for (const at of found) if (at !== null) next[at] = null;
      extra.push(...featureCopies(moved, rule));
    }
  }
  const kept = next.filter((f): f is MapFeature => f !== null);
  const added = extra.filter(
    (e) => !kept.some((f) => sameType(f.name, e.name) && near(f, e)),
  );
  const newIndex: number[] = [];
  let at = 0;
  for (const f of next) newIndex.push(f === null ? -1 : at++);
  return {
    features: [...kept, ...added],
    selected: chosen.map((i) => newIndex[i]),
  };
}

/** How far a selection can move by `by` without a feature leaving the map. The
 *  whole selection is held, so it keeps its shape against an edge. */
export function clampMove(
  features: MapFeature[],
  indices: number[],
  by: MapPoint,
  worldWidth: number,
  worldHeight: number,
): MapPoint {
  const chosen = valid(features, indices).map((i) => features[i]);
  if (chosen.length === 0) return { x: 0, z: 0 };
  const xs = chosen.map((f) => f.x);
  const zs = chosen.map((f) => f.z);
  return {
    x: Math.min(worldWidth - Math.max(...xs), Math.max(-Math.min(...xs), by.x)),
    z: Math.min(
      worldHeight - Math.max(...zs),
      Math.max(-Math.min(...zs), by.z),
    ),
  };
}

/**
 * Move the selected features by `by`, held on the map, and their copies with
 * them. A selected feature moves by `by` itself even when it is another's copy.
 */
export function moveFeatures(
  features: MapFeature[],
  indices: number[],
  by: MapPoint,
  rule: MirrorRule,
): FeatureEdit {
  const to = clampMove(
    features,
    indices,
    by,
    rule.worldWidth,
    rule.worldHeight,
  );
  return editFeatures(
    features,
    indices,
    (f) => ({ ...f, x: f.x + to.x, z: f.z + to.z }),
    rule,
  );
}

/** Turn each selected feature by `degrees`, and its copies by the mirrored
 *  amount. */
export function turnFeatures(
  features: MapFeature[],
  indices: number[],
  degrees: number,
  rule: MirrorRule,
): FeatureEdit {
  return editFeatures(
    features,
    indices,
    (f) => ({ ...f, rot: normalRot(f.rot + degrees) }),
    rule,
  );
}

/** Face the feature at `index` towards `rot`, and its copies the mirrored way. */
export function setAngle(
  features: MapFeature[],
  index: number,
  rot: number,
  rule: MirrorRule,
): FeatureEdit {
  return editFeatures(
    features,
    [index],
    (f) => ({ ...f, rot: normalRot(rot) }),
    rule,
  );
}

/** Take the selected features away, and their copies. Nothing is selected
 *  after. */
export function deleteFeatures(
  features: MapFeature[],
  indices: number[],
  rule: MirrorRule,
): FeatureEdit {
  const chosen = valid(features, indices);
  const taken = new Set(chosen);
  const gone = new Set(chosen);
  const find = finder(features);
  for (const index of chosen) {
    for (const at of copiesAt(features[index], find, taken, rule)) {
      if (at !== null) gone.add(at);
    }
  }
  return { features: features.filter((_, i) => !gone.has(i)), selected: [] };
}

/** The indices of every feature of type `name`. */
export function featuresOfType(features: MapFeature[], name: string): number[] {
  const found: number[] = [];
  features.forEach((f, i) => {
    if (sameType(f.name, name)) found.push(i);
  });
  return found;
}

/** Take away every feature of type `name`. */
export function deleteType(features: MapFeature[], name: string): FeatureEdit {
  return {
    features: features.filter((f) => !sameType(f.name, name)),
    selected: [],
  };
}

/** One type the project places and how many of it, named as first placed. */
export interface TypeCount {
  name: string;
  count: number;
}

/** Each type placed with its count, in name order. Names that differ only in
 *  case are one type, as the engine lowercases them. */
export function typeCounts(features: MapFeature[]): TypeCount[] {
  const counts = new Map<string, TypeCount>();
  for (const f of features) {
    const key = f.name.toLowerCase();
    const entry = counts.get(key);
    if (entry) entry.count++;
    else counts.set(key, { name: f.name, count: 1 });
  }
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, entry]) => entry);
}

/** A point in pixels. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** The indices of the points inside the box with corners `a` and `b`, edges
 *  included. A point that is off screen, which is null, is never inside. */
export function boxSelect(
  points: (ScreenPoint | null)[],
  a: ScreenPoint,
  b: ScreenPoint,
): number[] {
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y, b.y);
  const inside: number[] = [];
  points.forEach((p, i) => {
    if (p && p.x >= left && p.x <= right && p.y >= top && p.y <= bottom) {
      inside.push(i);
    }
  });
  return inside;
}

/** The index of the point nearest `at` and within `radius` pixels of it, or null
 *  when none is. A null point is off screen and is never found. */
export function nearestWithin(
  points: (ScreenPoint | null)[],
  at: ScreenPoint,
  radius: number,
): number | null {
  let best: number | null = null;
  let bestDistance = radius;
  points.forEach((p, i) => {
    if (!p) return;
    const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d <= bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return best;
}

/** How far a key turns a feature, in degrees, or null for any other key. */
export function turnFor(key: string): number | null {
  return key === "]" ? TURN : key === "[" ? -TURN : null;
}

/** The game's feature types and the geothermal vent, in name order. A game that
 *  defines a vent of its own keeps its own. */
export function withGeoVent(types: readonly FeatureType[]): FeatureType[] {
  if (types.some((t) => sameType(t.name, GEO_VENT))) return [...types];
  const vent: FeatureType = {
    name: GEO_VENT,
    footprintX: 1,
    footprintZ: 1,
    metal: 0,
    energy: 0,
    reclaimable: false,
    blocking: false,
  };
  const key = vent.name.toLowerCase();
  const at = types.findIndex((t) => t.name.toLowerCase() > key);
  return at < 0
    ? [...types, vent]
    : [...types.slice(0, at), vent, ...types.slice(at)];
}
