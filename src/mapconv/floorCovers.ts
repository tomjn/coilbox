/**
 * What the pieces of a map cover of its floors (issue #7505). `roomFloors.ts` keeps paint clear of it:
 * a number with a hatch over half of it looks like a mistake.
 *
 * It goes by what one sees and not by what blocks units, because a hatch or a medallion lies flat and
 * blocks nothing.
 */

import { pieceOfFeature } from "@/lego/indoorPieces";
import { isVent } from "./featureEdits";
import { APART } from "./furnish";
import { originOf } from "./indoorFeatures";
import { AROUND_SPOT } from "./indoorSpots";
import type { MapFeature, MapPoint } from "./mapDoc";

/** A part of a floor that something covers, by its corners in order. It has no corner inwards. */
export interface Cover {
  corners: MapPoint[];
  /** The longest side is at most {@link SMALL}. */
  isSmall: boolean;
}

/** A lane or a border can go on under something of this size, such as a lamp post or a crate. */
const SMALL = 64;

const box = (
  { x, z }: MapPoint,
  [across, deep]: readonly [number, number],
  rot = 0,
): MapPoint[] => {
  const angle = (rot * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([a, b]) => {
    const [u, v] = [(a * across) / 2, (b * deep) / 2];
    return { x: x + u * cos + v * sin, z: z + v * cos - u * sin };
  });
};

/** What the features and the metal spots of a map cover. */
export function coversOf({
  features,
  metalSpots,
}: {
  features: readonly MapFeature[];
  metalSpots: readonly MapPoint[];
}): Cover[] {
  const spots = [...metalSpots, ...features.filter(({ name }) => isVent(name))];
  return [
    ...spots.map((spot) => ({
      corners: box(spot, [2 * AROUND_SPOT, 2 * AROUND_SPOT]),
      isSmall: false,
    })),
    ...features.flatMap((feature): Cover[] => {
      const { name, rot } = feature;
      // One that only blocks belongs to a piece, which is there as well.
      if (isVent(name) || name.startsWith("cbi_block_")) return [];
      const piece = pieceOfFeature(name);
      // Nobody knows here how large another one is.
      if (!piece) return [{ corners: box(feature, [96, 96]), isSmall: false }];
      const origin = originOf(feature, piece);
      if (piece.covers) {
        const [across, deep] = piece.covers;
        const isSmall = Math.max(across, deep) <= SMALL;
        if (!piece.round)
          return [{ corners: box(origin, [across, deep], rot), isSmall }];
        const corners = Array.from({ length: 24 }, (_, n) => ({
          x: origin.x + (across / 2) * Math.cos((n * Math.PI) / 12),
          z: origin.z + (across / 2) * Math.sin((n * Math.PI) / 12),
        }));
        return [{ corners, isSmall }];
      }
      const angle = (rot * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      return (piece.blocks ?? []).map(({ at: [u, v], size }) => {
        const [across, deep] = [size[0] * 16, size[1] * 16];
        const at = {
          x: origin.x + u * cos + v * sin,
          z: origin.z + v * cos - u * sin,
        };
        return {
          corners: box(at, [across, deep], rot),
          isSmall: Math.max(across, deep) <= SMALL,
        };
      });
    }),
  ];
}

/** How far two shapes without inward corners are apart along the best of their sides. Below 0 they
 *  overlap. A line counts as a shape. */
function gap(a: readonly MapPoint[], b: readonly MapPoint[]): number {
  let most = Number.NEGATIVE_INFINITY;
  for (const one of [a, b])
    for (const [n, from] of one.entries()) {
      const to = one[(n + 1) % one.length];
      const long = Math.hypot(to.x - from.x, to.z - from.z);
      if (long === 0) continue;
      const [nx, nz] = [(to.z - from.z) / long, (from.x - to.x) / long];
      const spread = (all: readonly MapPoint[]) => {
        const on = all.map(({ x, z }) => x * nx + z * nz);
        return [Math.min(...on), Math.max(...on)];
      };
      const [[lowA, highA], [lowB, highB]] = [spread(a), spread(b)];
      most = Math.max(most, lowB - highA, lowA - highB);
    }
  return most;
}

/** Whether something covers a part of a shape, or comes as close to it as props are to each other. */
export const isCovered = (
  covers: readonly Cover[],
  shape: readonly MapPoint[],
): boolean => covers.some(({ corners }) => gap(corners, shape) < APART);

/** Whether something covers a part of a closed line, and not only what is inside of it. */
export const isCrossed = (
  covers: readonly Cover[],
  line: readonly MapPoint[],
): boolean =>
  line.some((from, n) =>
    isCovered(covers, [from, line[(n + 1) % line.length]]),
  );
