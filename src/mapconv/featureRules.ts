/**
 * Automatic features (issue #7426): rules that place trees and rocks by the shape of the land
 * and what it is made of. `featurePattern.ts` has the places that a rule can choose from. Each
 * place is then used or left by the land right there, so a change of the land has no effect
 * further off. Compile gets the features as if they had been placed by hand.
 *
 * It runs in a worker, and is pure, so it tests without one.
 */

import { hashString } from "@/conquest/rng";
import { pieceOfFeature } from "@/lego/indoorPieces";
import {
  cellHash,
  DRAWS,
  FeaturePattern,
  type PatternMap,
} from "./featurePattern";
import type { PaintSquares } from "./groundPaint";
import {
  acrossOf,
  edgeNoise,
  type Grid,
  type Lattice,
  squareRect,
  squaresOf,
  visitPath,
  visitRamp,
} from "./landforms";
import type { FeatureRule, Landform, MapFeature, MapPoint } from "./mapDoc";
import { amountAt, type GroundParts, shareOf } from "./materialsAt";
import type { Heights } from "./playability";
import { type GridSize, LAND, quarterAt } from "./roomQuarters";
import {
  heightAt,
  MIN_SPACING,
  SLOPE_CELL,
  slopeDegreesAt,
  slopesOf,
} from "./scatter";
import { smooth } from "./shore";
import { mirroredFeature, type Symmetry } from "./symmetry";

/** The most features that the engine has room for: `MAX_FEATURES` in its
 *  `rts/Sim/Misc/GlobalConstants.h`. The wrecks of a match are among them. */
export const MOST_FEATURES = 32_000;

/** Above this many features on a map a match gets slow: the last count measured that kept over
 *  half the frames a second of the bare map. That was the engine in a window on an M1 Pro, with
 *  Metal Factions trees on a map of 16 by 16, seen from half way up. */
export const MANY_FEATURES = 12_000;

export interface FeatureJob {
  rules: readonly FeatureRule[];
  ground: GroundParts;
  /** The ramps and paths, for the rules that keep off them. */
  roads: readonly Landform[];
  metal: readonly MapPoint[];
  starts: readonly MapPoint[];
  /** Where the author keeps the rules off, by how much. */
  off: PaintSquares;
  /** What the author placed. */
  placed: readonly (MapPoint & Pick<MapFeature, "room">)[];
  symmetry: Symmetry;
  /** The rooms of the map, which the rules keep off, and `count` as many features as their
   *  walls and doors are. */
  rooms?: (GridSize & { state: Uint8Array; count: number }) | null;
}

export interface MadeFeatures {
  /** What each rule makes, in the order of the rules. */
  features: MapFeature[][];
  /** Whether the map would have more than the engine has room for. No rule makes any then. */
  tooMany: boolean;
}

/** How far from the flat middle of a ramp or a path a feature stands, in elmos. */
const ROADSIDE = 16;

/** How far from a floor, a wall or a drop a feature stands, in elmos: outside the hull, which is
 *  the widest piece and reaches 44 past its line. */
const FROM_ROOMS = 48;

/** Slopes thin out over the last few degrees, as the Shore rule does. */
const SLOPE_FADE = 5;
/** What is near the greatest height thins out from this part of the way up. */
const HEIGHT_FADE = 0.75;
/** The features at the foot of a cliff thin out from this part of the way. */
const CLIFF_FADE = 0.25;
/** A cliff goes up at least this far above the place that is at its foot, in elmos. */
const CLIFF_RISE = 4;

/** How long the bends of the groups of a rule are, in spacings, and the noise from which a
 *  group begins and at which it is full. Some 4 parts in 10 of the land are in a group. */
const GROUP_SIZE = 18;
const GROUP_FROM = -0.08;
const GROUP_FULL = 0.3;

/** How far the groups are bent out of the square grid that their noise has, in their size. */
const GROUP_BEND = 0.45;

/** Answers how much of a group a place is in, from 0 to 1. */
function groupsOf({ spacing, seed, origin }: FeatureRule) {
  const size = spacing * GROUP_SIZE;
  const bend = (x: number, z: number, more: number) =>
    GROUP_BEND * size * edgeNoise(x, z, { size: size / 2, seed: seed + more });
  return (at: MapPoint): number => {
    const [x, z] = [at.x - origin.x, at.z - origin.z];
    // Turned by 30 degrees, so that no edge runs along the map.
    const u = x * 0.866 - z * 0.5 + bend(x, z, 1);
    const v = x * 0.5 + z * 0.866 + bend(x, z, 2);
    return smooth(GROUP_FROM, GROUP_FULL, edgeNoise(u, v, { size, seed }));
  };
}

/** How far a rule keeps other features away. */
const roomOf = ({ avoidFeatures, spacing }: FeatureRule) =>
  avoidFeatures ? Math.max(MIN_SPACING, spacing) : 0;

/** Places by where they are, to find those that are too near. */
class Standing {
  private readonly by = new Map<number, Map<string, MapPoint[]>>();

  /** `own` is how far the one that asks keeps from all of them. */
  constructor(private readonly own: number) {}

  private reach(room: number) {
    return Math.max(this.own, room);
  }

  /** `room` is how far this one keeps others away. */
  add({ x, z }: MapPoint, room: number) {
    const reach = this.reach(room);
    if (reach <= 0) return;
    const cells = this.by.get(room) ?? new Map<string, MapPoint[]>();
    this.by.set(room, cells);
    const key = `${Math.floor(x / reach)},${Math.floor(z / reach)}`;
    const cell = cells.get(key);
    if (cell) cell.push({ x, z });
    else cells.set(key, [{ x, z }]);
  }

  isNear({ x, z }: MapPoint): boolean {
    for (const [room, cells] of this.by) {
      const reach = this.reach(room);
      const [column, row] = [Math.floor(x / reach), Math.floor(z / reach)];
      for (let r = row - 1; r <= row + 1; r++)
        for (let c = column - 1; c <= column + 1; c++)
          for (const one of cells.get(`${c},${r}`) ?? [])
            if ((one.x - x) ** 2 + (one.z - z) ** 2 < reach * reach)
              return true;
    }
    return false;
  }
}

/** The values that say where the roads are, one for each 4 elmos. */
const ROAD_VALUES: Lattice = {
  ...{ step: 4, first: 2, square: 128, margin: ROADSIDE },
};

/** Answers whether a place is on the flat middle of a ramp or a path, or right beside it. */
function roadsOf(roads: readonly Landform[], { width, height }: MapSides) {
  const { step, square: side } = ROAD_VALUES;
  const grid: Grid = {
    ...{ width: Math.ceil(width / step), height: Math.ceil(height / step) },
    lattice: ROAD_VALUES,
  };
  const across = acrossOf(grid);
  const squares = new Map<number, Uint8Array>();
  for (const road of roads)
    for (const [square, pieces] of squaresOf(road, grid)) {
      const rect = squareRect(square, grid);
      const on = squares.get(square) ?? new Uint8Array(side * side);
      squares.set(square, on);
      const visit = (
        x: number,
        z: number,
        _: number,
        __: number,
        in_: number,
      ) => {
        if (in_ > -ROADSIDE) on[(z - rect.z0) * side + x - rect.x0] = 1;
      };
      if (road.kind === "ramp") visitRamp(road, rect, visit, ROAD_VALUES);
      else visitPath(road, pieces, rect, () => 0, visit, ROAD_VALUES);
    }
  return ({ x, z }: MapPoint): boolean => {
    const column = Math.min(grid.width - 1, Math.floor(x / step));
    const row = Math.min(grid.height - 1, Math.floor(z / step));
    const square = Math.floor(row / side) * across + Math.floor(column / side);
    return squares.get(square)?.[(row % side) * side + (column % side)] === 1;
  };
}

interface MapSides {
  width: number;
  height: number;
}

/**
 * Answers how near the foot of a cliff a place is, from 1 at the foot to 0 at `distance`. The
 * ground is a cliff where it is as steep as `slope` or more, and a place is at its foot where
 * that stands higher than it does.
 */
function footOf(heights: Heights, distance: number, slope: number) {
  const { cellsX, cellsZ } = slopesOf(heights);
  // How many steep cells there are in the rectangle from the north west corner to each cell.
  const steep = new Uint32Array((cellsX + 1) * (cellsZ + 1));
  const middle = (cell: number) => (cell + 0.5) * SLOPE_CELL;
  for (let z = 0; z < cellsZ; z++)
    for (let x = 0, row = 0; x < cellsX; x++) {
      const at = (z + 1) * (cellsX + 1) + x + 1;
      if (slopeDegreesAt(heights, { x: middle(x), z: middle(z) }) >= slope)
        row++;
      steep[at] = steep[at - cellsX - 1] + row;
    }
  const count = (x0: number, z0: number, x1: number, z1: number) => {
    const at = (x: number, z: number) => steep[z * (cellsX + 1) + x];
    return at(x1, z1) - at(x0, z1) - at(x1, z0) + at(x0, z0);
  };
  const cellOf = (at: number, cells: number) =>
    Math.min(cells, Math.max(0, Math.floor(at / SLOPE_CELL)));
  return (at: MapPoint, height: number): number => {
    const [x0, z0] = [
      cellOf(at.x - distance, cellsX),
      cellOf(at.z - distance, cellsZ),
    ];
    const [x1, z1] = [
      cellOf(at.x + distance + SLOPE_CELL, cellsX),
      cellOf(at.z + distance + SLOPE_CELL, cellsZ),
    ];
    if (count(x0, z0, x1, z1) === 0) return 0;
    let nearest = distance;
    for (let z = z0; z < z1; z++) {
      if (count(x0, z, x1, z + 1) === 0) continue;
      for (let x = x0; x < x1; x++) {
        if (count(x, z, x + 1, z + 1) === 0) continue;
        const [mx, mz] = [middle(x), middle(z)];
        const past = (away: number) =>
          Math.max(0, Math.abs(away) - SLOPE_CELL / 2);
        const away = Math.hypot(past(at.x - mx), past(at.z - mz));
        if (away >= nearest) continue;
        if (heightAt(heights, { x: mx, z: mz }) >= height + CLIFF_RISE)
          nearest = away;
      }
    }
    return 1 - smooth(distance * CLIFF_FADE, distance, nearest);
  };
}

/** Answers whether a place is outside the rooms, their walls and their drops, with room beside it. */
function outsideOf(rooms: FeatureJob["rooms"]) {
  if (!rooms) return () => true;
  const near = Array.from({ length: 8 }, (_, n) => ({
    x: FROM_ROOMS * Math.cos((n * Math.PI) / 4),
    z: FROM_ROOMS * Math.sin((n * Math.PI) / 4),
  }));
  const isLand = (x: number, z: number) => {
    const n = quarterAt(rooms, { x, z });
    return n < 0 || rooms.state[n] === LAND;
  };
  return ({ x, z }: MapPoint) =>
    isLand(x, z) && near.every((by) => isLand(x + by.x, z + by.z));
}

/** Answers how good the land at a place is for a rule, from 0 for not at all to 1. */
function landFor(rule: FeatureRule, job: FeatureJob) {
  const { ground, metal, starts, off } = job;
  const { heights } = ground;
  const { slopeFrom, slopeTo, heightFrom = -Infinity, heightTo } = rule;
  const sides = sidesOfMap(heights);
  const isOnRoad =
    rule.avoidRoads && job.roads.length > 0
      ? roadsOf(job.roads, sides)
      : () => false;
  const isOutside = outsideOf(job.rooms);
  const foot =
    rule.cliffDistance > 0
      ? footOf(heights, rule.cliffDistance, rule.cliffSlope)
      : () => 1;
  const materials =
    rule.materials.length > 0 ? shareOf(ground, rule.materials) : () => 1;
  const isClear = (p: MapPoint, places: readonly MapPoint[], away: number) =>
    away <= 0 ||
    places.every(({ x, z }) => (x - p.x) ** 2 + (z - p.z) ** 2 >= away * away);
  // Where the ground can be under water there is no height to count from.
  const low = Math.max(heightFrom, heights.minHeight);
  return (p: MapPoint): number => {
    if (!isOutside(p)) return 0;
    const height = heightAt(heights, p);
    if (height < heightFrom || (heightTo !== undefined && height > heightTo))
      return 0;
    const slope = slopeDegreesAt(heights, p);
    if (slope < slopeFrom || slope > slopeTo) return 0;
    let share = foot(p, height) * (1 - amountAt(off, heights, p));
    if (share === 0 || isOnRoad(p)) return 0;
    if (slopeFrom > 0)
      share *= smooth(slopeFrom, slopeFrom + SLOPE_FADE, slope);
    if (slopeTo > 0 && slopeTo < 90)
      share *= 1 - smooth(slopeTo - SLOPE_FADE, slopeTo, slope);
    if (heightTo !== undefined && heightTo > low)
      share *=
        1 - smooth(low + (heightTo - low) * HEIGHT_FADE, heightTo, height);
    if (
      share === 0 ||
      !isClear(p, metal, rule.metalDistance) ||
      !isClear(p, starts, rule.startDistance)
    )
      return 0;
    return share * materials(p.x, p.z);
  };
}

const sidesOfMap = ({ width, height }: Heights): MapSides => ({
  width: (width - 1) * 8,
  height: (height - 1) * 8,
});

/** The type that a place gets. Each type draws for itself, so another one in the list only
 *  takes the places that it wins. */
function typeFor(
  rule: FeatureRule,
  hashes: readonly number[],
  column: number,
  row: number,
): string {
  let [best, most] = [0, -1];
  for (const [n, hash] of hashes.entries()) {
    const drawn = cellHash(rule.seed ^ hash, column, row, DRAWS.type);
    if (drawn > most) [best, most] = [n, drawn];
  }
  return rule.types[best];
}

/** What one rule makes, with `standing` in its way, or null for more than `most`. */
function madeBy(
  given: FeatureRule,
  job: FeatureJob,
  map: PatternMap,
  standing: Standing,
  most: number,
): MapFeature[] | null {
  const rule = { ...given, spacing: Math.max(MIN_SPACING, given.spacing) };
  const { width, height, symmetry } = map;
  const density = Math.min(1, rule.density / 100);
  if (rule.types.length === 0 || density <= 0) return [];
  const pattern = new FeaturePattern(rule, map);
  const landAt = landFor(rule, job);
  const hashes = rule.types.map((type) => hashString(type.toLowerCase()));
  const groups = Math.min(1, rule.groups / 100);
  const groupAt = groupsOf(rule);
  const isOn = ({ x, z }: MapPoint) =>
    x >= 0 && z >= 0 && x <= width && z <= height;
  const made: MapFeature[] = [];
  for (let row = pattern.rows[0]; row < pattern.rows[1]; row++)
    for (
      let column = pattern.columns[0];
      column < pattern.columns[1];
      column++
    ) {
      // How good a place has to be for this one to stand there.
      let need = pattern.draw(column, row, DRAWS.chance) / density;
      if (need >= 1) continue;
      const at = pattern.placeOf(column, row);
      if (groups > 0) {
        const share = 1 - groups * (1 - groupAt(at));
        if (need >= share) continue;
        need /= share;
      }
      const rot = Math.floor(pattern.draw(column, row, DRAWS.angle) * 360);
      const placesOf = (name?: string) => [
        ...(isOn(at) ? [{ ...at, rot }] : []),
        ...mirroredFeature({ name, ...at, rot }, symmetry, width, height)
          .filter(isOn)
          .map((copy) => ({
            ...copy,
            x: Math.round(copy.x),
            z: Math.round(copy.z),
            rot: Math.round(copy.rot * 1000) / 1000,
          })),
      ];
      const places = placesOf();
      if (
        places.length === 0 ||
        !places.every((place) => need < landAt(place)) ||
        !pattern.has(column, row) ||
        places.some((place) => standing.isNear(place))
      )
        continue;
      const name = typeFor(rule, hashes, column, row);
      // Few types have an image, and their places only matter once one stands there.
      const own = pieceOfFeature(name)?.image ? placesOf(name) : places;
      for (const place of own) made.push({ name, ...place });
      // Counting the rest of what cannot be used would take seconds.
      if (made.length > most) return null;
    }
  return made;
}

/** The features of all the rules. */
export function featuresOf(job: FeatureJob): MadeFeatures {
  const { rules, placed, symmetry } = job;
  const map = { ...sidesOfMap(job.ground.heights), symmetry };
  const features: MapFeature[][] = [];
  let left = MOST_FEATURES - placed.length - (job.rooms?.count ?? 0);
  for (const rule of rules) {
    // The larger of two rooms counts, whichever rule is first. So nothing else changes when
    // the features of one become the author's own, with that room.
    const standing = new Standing(roomOf(rule));
    for (const one of placed) standing.add(one, one.room ?? 0);
    for (const [n, made] of features.entries())
      for (const one of made) standing.add(one, roomOf(rules[n]));
    const made = madeBy(rule, job, map, standing, left);
    if (!made) return { features: rules.map(() => []), tooMany: true };
    features.push(made);
    left -= made.length;
  }
  return { features, tooMany: false };
}

/** The features of a rule as the author's own. */
export const asPlaced = (
  rule: FeatureRule,
  features: readonly MapFeature[],
): MapFeature[] => {
  const room = roomOf(rule);
  return features.map((one) => (room > 0 ? { ...one, room } : one));
};
