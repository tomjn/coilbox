import * as THREE from "three";
import { createBend } from "./bend";

/**
 * The camera that draws a bent map. The controls, the picking and everything
 * placed on the flat map keep the flat camera, and this one is set from it
 * before each draw, so the picture the flat camera would see is the one shown
 * on the planet.
 */

/** Where the drawing camera stands, which way is up, and what it looks at. */
export interface CameraPose {
  position: THREE.Vector3;
  up: THREE.Vector3;
  target: THREE.Vector3;
}

/**
 * The drawing camera's pose for a flat camera at `position`, turned by
 * `quaternion` and looking at `target`, on a planet of `radius`. The camera's
 * offset from `target` and its up are both turned with the ground under
 * `target`, so the target is seen from the same height and angle as on the
 * flat map. A radius of 0 gives back the flat pose.
 *
 * The camera is not bent as a point would be: zoomed out it stands further
 * from its target than the planet's radius, and bending it would carry it
 * round under the planet.
 */
export function bentCameraPose(
  radius: number,
  position: THREE.Vector3,
  quaternion: THREE.Quaternion,
  target: THREE.Vector3,
): CameraPose {
  const { bend, bendDirection } = createBend(radius);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
  const bentTarget = bend(target);
  const offset = position.clone().sub(target);
  return {
    position: bentTarget.clone().add(bendDirection(target, offset)),
    up: bendDirection(target, up),
    target: bentTarget,
  };
}

/**
 * Set `drawing` from `flat` for a planet of `radius`. With a radius of 0 it is
 * an exact copy.
 */
export function syncDrawingCamera(
  drawing: THREE.PerspectiveCamera,
  flat: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  radius: number,
): void {
  drawing.copy(flat, false);
  if (radius !== 0) {
    const pose = bentCameraPose(radius, flat.position, flat.quaternion, target);
    drawing.position.copy(pose.position);
    drawing.up.copy(pose.up);
    drawing.lookAt(pose.target);
  }
  drawing.updateMatrixWorld();
}

/**
 * Where a CSS2D mark must stand, to be drawn by the flat camera at the place
 * the drawing camera shows the flat point `anchor`. A radius of 0 gives back
 * `anchor`.
 */
export function bentMarkPosition(
  radius: number,
  anchor: THREE.Vector3,
  flat: THREE.Camera,
  drawing: THREE.Camera,
): THREE.Vector3 {
  if (radius === 0) return anchor.clone();
  return createBend(radius)
    .bend(anchor)
    .applyMatrix4(drawing.matrixWorldInverse)
    .applyMatrix4(flat.matrixWorld);
}
