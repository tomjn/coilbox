/** The ground under features, to protect it from being deformed (issue #7524). */

import { isGeovent } from "@/lib/mapFeatures/featuresLayer";
import {
  type PaintMoves,
  type PaintSquares,
  PaintStroke,
  PROTECTED,
  protectedAs,
} from "./groundPaint";
import type { MapFeature } from "./mapDoc";
import type { Footprint } from "./turnedFeatures";

/** The elmos along a square of a footprint. */
const FOOT = 16;
/** How far round a footprint the ground is protected too, in elmos. A crater beside it would
 *  dig under its edge otherwise. */
const ROUND = 16;

/**
 * The stroke that protects the ground under `features`, or null where all of it is protected
 * `before`. A footprint is turned as its feature stands. `unknown` has the names of those in no
 * definition in `types`, whose ground is left out.
 */
export function groundUnder(
  features: readonly MapFeature[],
  types: ReadonlyMap<string, Footprint>,
  map: { width: number; height: number },
  before: PaintSquares,
): { moves: PaintMoves | null; unknown: string[] } {
  const stroke = new PaintStroke(
    ...([protectedAs(before), PROTECTED, 1, map, "add", true] as const),
  );
  const unknown = new Set<string>();
  for (const { name, x, z, rot } of features) {
    const type = types.get(name.toLowerCase());
    if (!type && !isGeovent(name)) {
      unknown.add(name);
      continue;
    }
    const half = (squares = 1) =>
      (Math.max(1, Math.trunc(squares)) * FOOT) / 2 + ROUND;
    const [wide, long] = [half(type?.footprintX), half(type?.footprintZ)];
    // At 0 a feature faces south, and at 90 east.
    const angle = (rot * Math.PI) / 180;
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const reach = Math.hypot(wide, long);
    stroke.area(
      { x: x - reach, z: z - reach },
      { x: x + reach, z: z + reach },
      (at) => {
        const [dx, dz] = [at.x - x, at.z - z];
        return (
          Math.abs(dx * cos - dz * sin) <= wide &&
          Math.abs(dx * sin + dz * cos) <= long
        );
      },
    );
  }
  return { moves: stroke.moves(), unknown: [...unknown] };
}
