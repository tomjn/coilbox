/**
 * How a map is extended with copies of itself (issue #6675). The map stays whole in one corner
 * of the new one. A copy lies west or east of it, and another north or south, each with a gap
 * or none. `layout.rs` has the same rules for the pictures and the heights.
 */

import type { Extension, ExtensionCopy, ExtensionWay } from "./bindings";
import type { MapPoint } from "./mapDoc";
import type { PlacedCopy } from "./placedCopies";
import { type Resized, resizedBy } from "./resizePlaced";
import { eachSide, type Side, UNIT } from "./resizeSides";
import type { Symmetry } from "./symmetry";
import { STEP, TILE_GRID } from "./tileGround";
import { HALF_TURN, NORTH_TO_SOUTH, UNTURNED, WEST_TO_EAST } from "./tileTurn";

export const EXTENSION_WAYS: readonly ExtensionWay[] = [
  "mirrored",
  "turned",
  "repeated",
];

type MapSides = Resized["from"];

/** The map size units that are added at each side of a map of `size` elmos. */
export const addedUnits = ({ across, down }: Extension, size: MapSides) =>
  eachSide((side) => {
    if (across?.side === side) return size.width / UNIT + across.gap;
    return down?.side === side ? size.height / UNIT + down.gap : 0;
  });

/**
 * The symmetries of a map that is extended with a copy to the west or east, to the north or
 * south, or both ways. `across` and `down` are how each copy lies.
 */
export function extendedSymmetries({
  across,
  down,
}: {
  across?: ExtensionWay;
  down?: ExtensionWay;
}): Symmetry[] {
  const both = [across, down].filter((way) => way !== undefined);
  const count = (way: ExtensionWay) => both.filter((one) => one === way).length;
  const turns =
    both.length === 1
      ? count("turned") === 1
      : count("mirrored") === 2 ||
        (count("turned") === 1 && count("repeated") === 1);
  return [
    ...(across === "mirrored" ? (["eastWest"] as const) : []),
    ...(down === "mirrored" ? (["northSouth"] as const) : []),
    ...(turns ? (["centre"] as const) : []),
  ];
}

/** The symmetry of a map once it is extended. */
export function extendedSymmetry({ across, down }: Extension): Symmetry {
  const [first = "none", ...others] = extendedSymmetries({
    across: across?.way,
    down: down?.way,
  });
  return others.length > 0 ? "bothMirrors" : first;
}

/** Which directions a part of the new map has the other way round, by the ways of the copies
 *  that it is in. */
function turned(across?: ExtensionWay, down?: ExtensionWay) {
  const flips = (along?: ExtensionWay, other?: ExtensionWay) =>
    (along === "mirrored" || along === "turned") !== (other === "turned");
  return { x: flips(across, down), z: flips(down, across) };
}

type MapPart = MapPoint & MapSides;

/** A copy of the map on the new map. */
export interface ExtendedCopy extends PlacedCopy {
  /** Where it is. */
  part: MapPart;
}

export interface Extended {
  resized: Resized;
  /** Where the map itself is on the new map. */
  own: MapPart;
  /** The copy west or east of the map, the one north or south of it, and the one in the
   *  corner between those. `at` is from a place that the old map covers. */
  copies: ExtendedCopy[];
}

/** Where a map of `from` and its copies go. */
export function extended(extension: Extension, from: MapSides): Extended {
  const { across, down } = extension;
  const units = addedUnits(extension, from);
  const resized = resizedBy(from, units);
  const { by, to } = resized;
  const other = {
    x: across?.side === "west" ? 0 : to.width - from.width,
    z: down?.side === "north" ? 0 : to.height - from.height,
  };
  const copyIn = (inAcross: boolean, inDown: boolean): ExtendedCopy => {
    const part = {
      x: inAcross ? other.x : by.x,
      z: inDown ? other.z : by.z,
      ...from,
    };
    const { x, z } = turned(
      inAcross ? across?.way : undefined,
      inDown ? down?.way : undefined,
    );
    const mirrored = z ? NORTH_TO_SOUTH : WEST_TO_EAST;
    return {
      part,
      at: (at) => ({
        x: x ? part.x + from.width + by.x - at.x : at.x + part.x - by.x,
        z: z ? part.z + from.height + by.z - at.z : at.z + part.z - by.z,
      }),
      way: x && z ? HALF_TURN : x || z ? mirrored : UNTURNED,
    };
  };
  return {
    resized,
    own: { ...by, ...from },
    copies: [
      ...(across ? [copyIn(true, false)] : []),
      ...(down ? [copyIn(false, true)] : []),
      ...(across && down ? [copyIn(true, true)] : []),
    ],
  };
}

type AnyCopy = ExtensionCopy<Side> | null;

/** Whether a copy is west or north of the map. */
const isBefore = (copy: AnyCopy) =>
  copy?.side === "west" || copy?.side === "north";

/** The new ground between the map and its copies, no part of it twice, in elmos from the
 *  north west corner of the map as it is. */
export function gapAreas(extension: Extension, size: MapSides): MapPart[] {
  const { across, down } = extension;
  const { resized, own, copies } = extended(extension, size);
  const { by, to } = resized;
  const start = (copy: ExtensionCopy<Side>, length: number) =>
    isBefore(copy) ? -copy.gap * UNIT : length;
  const areas: MapPart[] = [];
  if (across)
    areas.push({
      ...{ x: start(across, size.width), z: -by.z },
      ...{ width: across.gap * UNIT, height: to.height },
    });
  if (down) {
    const columns = new Set(
      [own, ...copies.map(({ part }) => part)].map((part) => part.x),
    );
    for (const x of columns)
      areas.push({
        ...{ x: x - by.x, z: start(down, size.height) },
        ...{ width: size.width, height: down.gap * UNIT },
      });
  }
  return areas.filter(({ width, height }) => width > 0 && height > 0);
}

/** A place along one direction of the old map, before it is turned round. */
interface Spot {
  at: number;
  copied: boolean;
}

/** The places that the ground at `along` goes between, and how far it is on the way. Away
 *  from a gap that is one place. */
function placesAlong(
  along: number,
  length: number,
  copy: AnyCopy,
): { ends: [Spot, Spot]; share: number } {
  const on = (at: number, copied: boolean) => {
    const spot = { at, copied };
    return { ends: [spot, spot] as [Spot, Spot], share: 0 };
  };
  if (!copy || (along >= 0 && along <= length)) return on(along, false);
  const gap = copy.gap * UNIT;
  const before = isBefore(copy);
  const away = before ? -along : along - length;
  if (away >= gap) return on(before ? length - (away - gap) : away - gap, true);
  const t = away / gap;
  return {
    ends: [
      { at: before ? 0 : length, copied: false },
      { at: before ? length : 0, copied: true },
    ],
    share: t * t * (3 - 2 * t),
  };
}

/** How high the ground will be at a place, in elmos from the north west corner of the map as
 *  it is. */
export function extendedHeight(
  at: MapPoint,
  { across, down }: Extension,
  { width, height }: MapSides,
  groundAt: (at: MapPoint) => number,
): number {
  const x = placesAlong(at.x, width, across);
  const z = placesAlong(at.z, height, down);
  const ground = (a: Spot, b: Spot) => {
    const flips = turned(
      a.copied ? across?.way : undefined,
      b.copied ? down?.way : undefined,
    );
    return groundAt({
      x: flips.x ? width - a.at : a.at,
      z: flips.z ? height - b.at : b.at,
    });
  };
  const mix = (low: number, high: number, share: number) =>
    low + (high - low) * share;
  const row = (b: Spot) =>
    mix(ground(x.ends[0], b), ground(x.ends[1], b), x.share);
  return mix(row(z.ends[0]), row(z.ends[1]), z.share);
}

/** A piece of a line where a copy lies against the map with no gap. */
export interface EdgeStep {
  from: MapPoint;
  to: MapPoint;
  /** The largest difference in height across it, in elmos. */
  height: number;
}

/** Far enough over the edge to be on the copy, in elmos. */
const OVER = 1e-6;

/** How far the ground steps along each edge that has no gap, for every square that a terrain
 *  tile can lie on. Places are in elmos from the north west corner of the map as it is. */
export function edgeSteps(
  extension: Extension,
  size: MapSides,
  groundAt: (at: MapPoint) => number,
): EdgeStep[] {
  const { by, to } = extended(extension, size).resized;
  const heightAt = (at: MapPoint) =>
    extendedHeight(at, extension, size, groundAt);
  const along = (
    copy: ExtensionCopy<Side> | null,
    edge: number,
    start: number,
    length: number,
    place: (across: number, along: number) => MapPoint,
  ): EdgeStep[] => {
    if (!copy || copy.gap > 0) return [];
    const line = isBefore(copy) ? 0 : edge;
    const over = isBefore(copy) ? -OVER : OVER;
    return Array.from({ length: length / TILE_GRID }, (_, n) => {
      const from = start + n * TILE_GRID;
      let height = 0;
      for (let at = from; at <= from + TILE_GRID; at += STEP)
        height = Math.max(
          height,
          Math.abs(
            heightAt(place(line, at)) - heightAt(place(line + over, at)),
          ),
        );
      return {
        from: place(line, from),
        to: place(line, from + TILE_GRID),
        height,
      };
    });
  };
  return [
    ...along(extension.across, size.width, -by.z, to.height, (x, z) => ({
      x,
      z,
    })),
    ...along(extension.down, size.height, -by.x, to.width, (z, x) => ({
      x,
      z,
    })),
  ];
}
