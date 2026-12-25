/** Moves a camera back until it sees a set of points, without turning it. */

import { type PerspectiveCamera, Vector3 } from "three";

/** How much of the view's width and height the points may fill. */
const FILL = 0.9;

/** Rounding when a point is at the very edge of the view. */
const SLACK = 1e-6;

/** The points along the camera's right, up and forward. */
function facing(camera: PerspectiveCamera, points: readonly Vector3[]) {
  const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const high = Math.tan((camera.fov * Math.PI) / 360);
  return {
    axes: { right, up, forward },
    /** How far the view reaches to each side for each unit away. */
    reach: { across: high * camera.aspect, up: high },
    seen: points.map((point) => ({
      across: point.dot(right),
      up: point.dot(up),
      away: point.dot(forward),
    })),
  };
}

export function seesAll(
  camera: PerspectiveCamera,
  points: readonly Vector3[],
): boolean {
  const from = facing(camera, [camera.position]).seen[0];
  const { reach, seen } = facing(camera, points);
  return seen.every((point) => {
    const away = point.away - from.away;
    return (
      away >= camera.near &&
      Math.abs(point.across - from.across) <= reach.across * away + SLACK &&
      Math.abs(point.up - from.up) <= reach.up * away + SLACK
    );
  });
}

/** Where the camera stands to have the points in the middle of its view and as large as
 *  they go, and the place it then looks at, which is as far away as `middle` is. */
export function fitView(
  camera: PerspectiveCamera,
  points: readonly Vector3[],
  middle: Vector3,
): { position: Vector3; target: Vector3 } {
  const { axes, reach, seen } = facing(camera, points);
  // On one axis each point keeps the camera behind two lines, one for each side of the
  // view. The two outermost lines cross at the nearest place that sees them all.
  const along = (axis: "across" | "up") => {
    const slope = reach[axis] * FILL;
    let more = Number.NEGATIVE_INFINITY;
    let less = Number.NEGATIVE_INFINITY;
    for (const point of seen) {
      more = Math.max(more, point[axis] - slope * point.away);
      less = Math.max(less, -point[axis] - slope * point.away);
    }
    return { at: (more - less) / 2, away: -(more + less) / (2 * slope) };
  };
  const across = along("across");
  const up = along("up");
  const away = Math.min(across.away, up.away);
  const position = new Vector3()
    .addScaledVector(axes.right, across.at)
    .addScaledVector(axes.up, up.at)
    .addScaledVector(axes.forward, away);
  const target = position
    .clone()
    .addScaledVector(axes.forward, middle.dot(axes.forward) - away);
  return { position, target };
}
