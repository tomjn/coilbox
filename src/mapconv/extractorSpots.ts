/**
 * The metal spots where none of a game's extractors can be built (issue #7370).
 *
 * A spot passes if one extractor can stand somewhere that its radius reaches the
 * middle of the spot. Whether one stands is `standsOn`, the engine's own rule. The
 * places are those of `Pos2BuildPos`, 16 elmos apart, and `TestUnitBuildSquare`
 * refuses a building that is partly off the map. Trees and rocks do not count,
 * because a builder can clear most of them.
 */

import { type Ground, standsOn } from "@/blueprint/buildable";
import {
  BUILD_SQUARE,
  facedFootprint,
  SQUARE_SIZE,
  type Standing,
  snapToBuildGrid,
} from "@/blueprint/footprint";
import type { Facing } from "@/scenario/model";
import type { Footing } from "./extractors";
import type { MapPoint } from "./mapDoc";
import type { Heights } from "./playability";

/** Why nothing can be built. */
export type SpotFault = "steep" | "deep" | "shallow" | "edge";

/** What is wrong with the spots, by `placeKey`, so that it never goes with another
 *  spot when the list changes. */
export type SpotFaults = ReadonlyMap<string, SpotFault>;
export const NO_FAULTS: SpotFaults = new Map();

export const placeKey = ({ x, z }: MapPoint): string => `${x},${z}`;

export interface SpotJob {
  heights: Heights;
  footings: Footing[];
  spots: MapPoint[];
  /** The map's extractor radius, in elmos. */
  radius: number;
}

/** The ground of a map in the engine's own numbers, which are 32 bit floats. */
export function mapGround(heights: Heights): Ground {
  const { words, width, height, minHeight, maxHeight } = heights;
  const base = Math.fround(minHeight);
  const step = Math.fround((maxHeight - minHeight) / 65536);
  const clamp = (v: number, size: number) => Math.min(size - 1, Math.max(0, v));
  return {
    cornerAt: (x, z) =>
      Math.fround(
        base +
          Math.fround(words[clamp(z, height) * width + clamp(x, width)] * step),
      ),
    slack: 0,
    minHeight,
    maxHeight,
    hasWater: true,
  };
}

/** How far each answer got. The reason given for a spot is that of the extractor
 *  that got furthest. */
const RANK: Record<SpotFault, number> = {
  edge: 0,
  shallow: 1,
  deep: 1,
  steep: 2,
};

const FAULTS: Partial<Record<Standing, SpotFault>> = {
  slope: "steep",
  "too-deep": "deep",
  "too-shallow": "shallow",
};

/** What stops a building at one place, or null where it stands. */
export function faultAt(
  ground: Ground,
  size: { x: number; z: number },
  { footprint, limits }: Footing,
  facing: Facing,
  pos: MapPoint,
): SpotFault | null {
  const { x, z } = facedFootprint(footprint, facing);
  const halfX = (x * BUILD_SQUARE) / 2;
  const halfZ = (z * BUILD_SQUARE) / 2;
  if (
    pos.x < halfX ||
    pos.z < halfZ ||
    pos.x + halfX > size.x ||
    pos.z + halfZ > size.z
  )
    return "edge";
  return FAULTS[standsOn({ pos, facing, footprint }, ground, limits)] ?? null;
}

/** The places for the middle of a building that are closer to a spot than `radius`,
 *  without `first`, the one on the spot, and going out from it. */
export function* placesRound(
  spot: MapPoint,
  first: MapPoint,
  radius: number,
  size: { x: number; z: number },
): Generator<MapPoint> {
  // `first` is up to half a build square from the spot.
  const reach = Math.min(radius, Math.max(size.x, size.z)) + BUILD_SQUARE / 2;
  for (let ring = 1; ring * BUILD_SQUARE < reach; ring++) {
    for (let dz = -ring; dz <= ring; dz++) {
      const step = Math.abs(dz) === ring ? 1 : 2 * ring;
      for (let dx = -ring; dx <= ring; dx += step) {
        const x = first.x + dx * BUILD_SQUARE;
        const z = first.z + dz * BUILD_SQUARE;
        if (x < 0 || z < 0 || x > size.x || z > size.z) continue;
        if ((x - spot.x) ** 2 + (z - spot.z) ** 2 < radius ** 2) yield { x, z };
      }
    }
  }
}

/** The size in elmos of the map that has these heights. */
export const mapSize = ({ width, height }: Heights) => ({
  x: (width - 1) * SQUARE_SIZE,
  z: (height - 1) * SQUARE_SIZE,
});

/** A turned footprint is another one only when it is not square. */
export const facingsOf = ({ footprint }: Footing): Facing[] =>
  footprint.x === footprint.z ? [0] : [0, 1];

/**
 * What is wrong with each spot, in the order of the spots, or null for one that an
 * extractor can be built on. A spot outside the map gets null, as that is a problem
 * of its own, and so does every spot of a game with no extractors.
 */
export function spotFaults(job: SpotJob): (SpotFault | null)[] {
  const { heights, spots, radius } = job;
  const ground = mapGround(heights);
  const size = mapSize(heights);
  const buildings = job.footings.flatMap((footing) =>
    facingsOf(footing).map((facing) => ({ footing, facing })),
  );
  return spots.map((spot) => {
    if (spot.x < 0 || spot.z < 0 || spot.x > size.x || spot.z > size.z)
      return null;
    let worst: SpotFault | null = null;
    const search: (() => boolean)[] = [];
    for (const { footing, facing } of buildings) {
      const first = snapToBuildGrid(spot, footing.footprint, facing);
      // Tested at any radius, as this is where a click on the spot builds.
      const fault = faultAt(ground, size, footing, facing, first);
      if (!fault) return null;
      if (!worst || RANK[fault] > RANK[worst]) worst = fault;
      search.push(() => {
        for (const pos of placesRound(spot, first, radius, size))
          if (!faultAt(ground, size, footing, facing, pos)) return true;
        return false;
      });
    }
    return search.some((stands) => stands()) ? null : worst;
  });
}
