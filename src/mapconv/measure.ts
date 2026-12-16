/** The figures the 3D view's readout and Measure tool show (issue #6071). */

import { clampToMap } from "@/placement/pointer";
import type { MapPoint } from "./mapDoc";

/** How far each side of a point the slope is read, in elmos: the spacing of
 *  the heightmap. */
const SLOPE_ELMOS = 8;

type GroundAt = (pos: MapPoint) => number;

const degrees = (rise: number, run: number) =>
  run > 0 ? (Math.atan(rise / run) * 180) / Math.PI : 0;

/** The ground's slope at a point, in degrees from level. At the map's edge it
 *  is read from the side that is on the map. */
export function slopeAt(
  groundAt: GroundAt,
  at: MapPoint,
  worldWidth: number,
  worldHeight: number,
): number {
  const gradient = (dx: number, dz: number) => {
    const from = clampToMap(
      { x: at.x - dx, z: at.z - dz },
      worldWidth,
      worldHeight,
    );
    const to = clampToMap(
      { x: at.x + dx, z: at.z + dz },
      worldWidth,
      worldHeight,
    );
    const run = Math.hypot(to.x - from.x, to.z - from.z);
    return run > 0 ? (groundAt(to) - groundAt(from)) / run : 0;
  };
  return degrees(
    Math.hypot(gradient(SLOPE_ELMOS, 0), gradient(0, SLOPE_ELMOS)),
    1,
  );
}

/** What lies between two points: the distance along the flat, how much higher
 *  the second is, and the slope of the straight line joining them. */
export function measureBetween(groundAt: GroundAt, a: MapPoint, b: MapPoint) {
  const distance = Math.hypot(b.x - a.x, b.z - a.z);
  const rise = groundAt(b) - groundAt(a);
  return { distance, rise, slope: degrees(Math.abs(rise), distance) };
}
