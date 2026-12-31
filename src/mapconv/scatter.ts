/**
 * Filling the ground under a brush with features, and clearing them again
 * (issue #6084).
 *
 * One drag is a stroke. The pointer's path is swept as a brush `radius` elmos
 * wide, and the swept ground is filled from a grid of cells `spacing / √2`
 * across, so no cell can hold two features. Each cell the brush reaches is
 * given a few random places, in a random order, and takes the first that is
 * clear of every other feature by `spacing`. A cell the brush has covered
 * whole is not tried again, so dragging back and forth costs next to nothing.
 *
 * With the mirror on, a place is taken only if its copies are allowed there
 * too, so both sides hold the same forest and no copy lands in the sea.
 *
 * All the random numbers come from the stroke's seed, so the same seed over the
 * same path gives the same features. Pure arithmetic, so it tests without a
 * scene. Positions are in elmos from the map's north west corner.
 */

import { mulberry32, pick, shuffled } from "@/conquest/rng";
import { randomRot } from "./featureEdits";
import type { MapFeature, MapPoint } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { type Heights, slopeMap } from "./playability";
import { mirrored, mirroredFeature } from "./symmetry";

/** The least spacing, in elmos: the heightmap's own. */
export const MIN_SPACING = 8;

/** Random places each cell is given each time the brush reaches it. */
const TRIES = 4;

/** Elmos between heightmap corners. */
const SQUARE = 8;
/** Elmos across one slope map cell. */
export const SLOPE_CELL = 16;

export interface ScatterSettings {
  /** The types to take one of for each feature. */
  types: string[];
  /** The brush's radius in elmos. */
  radius: number;
  /** The least distance between two features, in elmos. */
  spacing: number;
  /** In degrees. Null takes any slope. */
  maxSlope: number | null;
  /** Leave out ground below height 0. */
  keepDry: boolean;
  /** Leave out ground this near a metal spot, in elmos. 0 takes it all. */
  metalDistance: number;
  /** Leave out ground this near a start position, in elmos. 0 takes it all. */
  startDistance: number;
}

export interface ScatterGround {
  /** The heights the compile writes, or null when they cannot be worked out. */
  heights: Heights | null;
  metal: MapPoint[];
  starts: MapPoint[];
}

/** Whether these settings cannot be kept to without the map's heights. */
export function needsHeights(settings: ScatterSettings): boolean {
  return settings.maxSlope !== null || settings.keepDry;
}

/** One drag of the brush. */
export interface Stroke {
  /** Whether the drag removes features in place of adding them. */
  erase: boolean;
  /** The features added so far, in the order they were placed. */
  added: MapFeature[];
  /** The features removed so far. */
  removed: Set<MapFeature>;
  /** Sweep the brush from where it last was to `at`. */
  to: (at: MapPoint) => void;
  /** `features` with this stroke's changes made, or `features` itself when it
   *  made none. */
  apply: (features: MapFeature[]) => MapFeature[];
}

export interface StrokeOptions {
  seed: number;
  erase: boolean;
  settings: ScatterSettings;
  ground: ScatterGround;
  mirror: MirrorRule;
}

const squared = (a: MapPoint, b: MapPoint) =>
  (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

/** How far `p` is from the line from `a` to `b`, squared. */
function fromSegment(p: MapPoint, a: MapPoint, b: MapPoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = dx * dx + dz * dz;
  const t =
    length === 0
      ? 0
      : Math.min(
          1,
          Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / length),
        );
  return squared(p, { x: a.x + dx * t, z: a.z + dz * t });
}

/** The ground height at a position, between the four corners round it. */
export function heightAt(h: Heights, at: MapPoint): number {
  const x = Math.min(h.width - 1, Math.max(0, at.x / SQUARE));
  const z = Math.min(h.height - 1, Math.max(0, at.z / SQUARE));
  const col = Math.min(h.width - 2, Math.floor(x));
  const row = Math.min(h.height - 2, Math.floor(z));
  const fx = x - col;
  const fz = z - row;
  const top = row * h.width + col;
  const bottom = top + h.width;
  const north = h.words[top] * (1 - fx) + h.words[top + 1] * fx;
  const south = h.words[bottom] * (1 - fx) + h.words[bottom + 1] * fx;
  const word = north * (1 - fz) + south * fz;
  return h.minHeight + (word * (h.maxHeight - h.minHeight)) / 65536;
}

const slopeMaps = new WeakMap<Heights, ReturnType<typeof slopeMap>>();

/** The slope map of some heights, which is worked out once. */
export function slopesOf(h: Heights): ReturnType<typeof slopeMap> {
  const map = slopeMaps.get(h) ?? slopeMap(h);
  slopeMaps.set(h, map);
  return map;
}

/** The slope in degrees at a position, as the Slope layer shades it. */
export function slopeDegreesAt(h: Heights, at: MapPoint): number {
  const map = slopesOf(h);
  const col = Math.min(map.cellsX - 1, Math.max(0, (at.x / SLOPE_CELL) | 0));
  const row = Math.min(map.cellsZ - 1, Math.max(0, (at.z / SLOPE_CELL) | 0));
  // The slope map holds `1 - cos` of the angle.
  return (Math.acos(1 - map.slope[row * map.cellsX + col]) * 180) / Math.PI;
}

/** Whether a feature may stand at a position. */
export function groundRule(settings: ScatterSettings, ground: ScatterGround) {
  const { maxSlope, keepDry, metalDistance, startDistance } = settings;
  const { heights, metal, starts } = ground;
  const clear = (p: MapPoint, places: MapPoint[], distance: number) =>
    distance <= 0 || places.every((s) => squared(p, s) >= distance * distance);
  return (p: MapPoint): boolean => {
    if (heights) {
      if (keepDry && heightAt(heights, p) < 0) return false;
      if (maxSlope !== null && slopeDegreesAt(heights, p) > maxSlope)
        return false;
    }
    return clear(p, metal, metalDistance) && clear(p, starts, startDistance);
  };
}

/** The features already standing, looked up by where they stand. */
function placeIndex(spacing: number) {
  const buckets = new Map<number, MapPoint[]>();
  const key = (col: number, row: number) => row * 100_000 + col;
  return {
    add(p: MapPoint) {
      const k = key(Math.floor(p.x / spacing), Math.floor(p.z / spacing));
      const bucket = buckets.get(k);
      if (bucket) bucket.push(p);
      else buckets.set(k, [p]);
    },
    /** Whether nothing stands within the spacing of `p`. */
    free(p: MapPoint): boolean {
      const col = Math.floor(p.x / spacing);
      const row = Math.floor(p.z / spacing);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const bucket = buckets.get(key(col + dx, row + dz));
          if (bucket?.some((o) => squared(o, p) < spacing * spacing))
            return false;
        }
      }
      return true;
    },
  };
}

function filler(
  features: MapFeature[],
  added: MapFeature[],
  { seed, settings, ground, mirror }: StrokeOptions,
) {
  const random = mulberry32(seed);
  const spacing = Math.max(MIN_SPACING, settings.spacing);
  const size = spacing / Math.SQRT2;
  const { worldWidth: w, worldHeight: h } = mirror;
  const allowed = groundRule(settings, ground);
  const standing = placeIndex(spacing);
  for (const f of features) standing.add(f);
  const done = new Set<number>();

  /** Stand a feature at `at`, and its copies, if the rules allow all of them. */
  const place = (at: MapPoint): boolean => {
    if (!allowed(at) || !standing.free(at)) return false;
    const copies = mirror.on
      ? mirroredFeature({ ...at, rot: 0 }, mirror.symmetry, w, h)
      : [];
    const places: MapPoint[] = [at];
    for (const copy of copies) {
      if (!allowed(copy) || !standing.free(copy)) return false;
      if (places.some((p) => squared(p, copy) < spacing * spacing))
        return false;
      places.push(copy);
    }
    const name = pick(random, settings.types);
    const rot = randomRot(random);
    const turned = mirror.on
      ? mirroredFeature({ name, ...at, rot }, mirror.symmetry, w, h)
      : [];
    for (const f of [
      { name, x: at.x, z: at.z, rot },
      ...turned.map((c) => ({ name, ...c })),
    ]) {
      added.push(f);
      standing.add(f);
    }
    return true;
  };

  return (from: MapPoint, to: MapPoint) => {
    if (settings.types.length === 0 || w <= 0 || h <= 0) return;
    const r = settings.radius;
    const within = (p: MapPoint) => fromSegment(p, from, to) <= r * r;
    const first = (v: number) => Math.max(0, Math.floor((v - r) / size));
    const last = (v: number, edge: number) =>
      Math.floor(Math.min(edge, v + r) / size);
    const cells: [number, number][] = [];
    for (
      let row = first(Math.min(from.z, to.z));
      row <= last(Math.max(from.z, to.z), h);
      row++
    ) {
      for (
        let col = first(Math.min(from.x, to.x));
        col <= last(Math.max(from.x, to.x), w);
        col++
      ) {
        if (!done.has(row * 100_000 + col)) cells.push([col, row]);
      }
    }
    for (const [col, row] of shuffled(random, cells)) {
      const x = col * size;
      const z = row * size;
      // The brush's sweep is convex, so a cell with its corners inside is
      // inside whole.
      if (
        within({ x, z }) &&
        within({ x: x + size, z }) &&
        within({ x, z: z + size }) &&
        within({ x: x + size, z: z + size })
      ) {
        done.add(row * 100_000 + col);
      }
      for (let i = 0; i < TRIES; i++) {
        // Whole elmos, which is what the map file holds.
        const at = {
          x: Math.round(x + random() * size),
          z: Math.round(z + random() * size),
        };
        if (at.x > w || at.z > h || !within(at)) continue;
        if (place(at)) {
          done.add(row * 100_000 + col);
          break;
        }
      }
    }
  };
}

/** Removes the chosen types under the brush, and with the mirror on the copies
 *  of each, found by type and place. */
function eraser(
  features: MapFeature[],
  removed: Set<MapFeature>,
  { settings, mirror }: StrokeOptions,
) {
  const chosen = new Set(settings.types.map((t) => t.toLowerCase()));
  const key = (name: string, x: number, z: number) =>
    `${name.toLowerCase()} ${Math.round(x)} ${Math.round(z)}`;
  const byPlace = new Map<string, MapFeature>();
  if (mirror.on && mirror.symmetry !== "none") {
    for (const f of features) byPlace.set(key(f.name, f.x, f.z), f);
  }
  return (from: MapPoint, to: MapPoint) => {
    const r = settings.radius;
    for (const f of features) {
      if (removed.has(f) || !chosen.has(f.name.toLowerCase())) continue;
      if (fromSegment(f, from, to) > r * r) continue;
      removed.add(f);
      if (!mirror.on) continue;
      const { symmetry, worldWidth: w, worldHeight: h } = mirror;
      // Where the copy of an indoor piece was before #7632, which an old map can still have.
      const before = mirrored(f, symmetry, w, h);
      for (const [n, copy] of mirroredFeature(f, symmetry, w, h).entries()) {
        const found =
          byPlace.get(key(copy.name ?? f.name, copy.x, copy.z)) ??
          byPlace.get(key(f.name, before[n].x, before[n].z));
        if (found) removed.add(found);
      }
    }
  };
}

/** Start a stroke over the features a map has now. */
export function scatterStroke(
  features: MapFeature[],
  options: StrokeOptions,
): Stroke {
  const added: MapFeature[] = [];
  const removed = new Set<MapFeature>();
  const sweep = options.erase
    ? eraser(features, removed, options)
    : filler(features, added, options);
  let last: MapPoint | null = null;
  return {
    erase: options.erase,
    added,
    removed,
    to(at) {
      sweep(last ?? at, at);
      last = at;
    },
    apply(current) {
      if (added.length === 0 && removed.size === 0) return current;
      return [...current.filter((f) => !removed.has(f)), ...added];
    },
  };
}
