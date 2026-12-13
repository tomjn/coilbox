/**
 * Framing a whole map in the part of the view that a panel on the left leaves
 * free (issue #5992). The camera's projection is offset by half the panel, so
 * the middle of the view it frames is the middle of the free space, and it
 * stands far enough back for every point to fit there.
 */

interface Point {
  x: number;
  y: number;
  z: number;
}

/** Pixels kept clear between the map and the edges of the free space. */
const PADDING_PX = 16;

/** Whether a panel `left` pixels wide leaves room to frame a map beside it. */
export function leavesRoom(width: number, left: number): boolean {
  return left > 0 && width - left > 2 * PADDING_PX;
}

/**
 * How far from `target` the camera must be to show every one of `points` in the
 * view right of `left`. `towards` points from the target to the camera, in the
 * YZ plane, with the camera's right along world X.
 */
export function framingDistance(
  points: Iterable<Point>,
  target: Point,
  towards: Point,
  fovDegrees: number,
  width: number,
  height: number,
  left: number,
): number {
  const length = Math.hypot(towards.y, towards.z);
  const ny = towards.y / length;
  const nz = towards.z / length;
  const perPixel = (2 * Math.tan((fovDegrees * Math.PI) / 360)) / height;
  const acrossTan = (perPixel * (width - left - 2 * PADDING_PX)) / 2;
  const downTan = (perPixel * Math.max(1, height - 2 * PADDING_PX)) / 2;
  let distance = 0;
  for (const p of points) {
    const x = p.x - target.x;
    const y = p.y - target.y;
    const z = p.z - target.z;
    const up = y * nz - z * ny;
    const nearer = y * ny + z * nz;
    distance = Math.max(
      distance,
      nearer + Math.max(Math.abs(x) / acrossTan, Math.abs(up) / downTan),
    );
  }
  return distance;
}
