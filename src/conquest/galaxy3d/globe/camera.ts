import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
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
 * `position` with its tilt from straight down over `target` held to at most
 * `maxPolar` radians, at the same distance and heading. A position inside the
 * limit comes back unchanged.
 */
export function holdTilt(
  position: THREE.Vector3,
  target: THREE.Vector3,
  maxPolar: number,
): THREE.Vector3 {
  const offset = position.clone().sub(target);
  const spherical = new THREE.Spherical().setFromVector3(offset);
  if (spherical.phi <= maxPolar) return position.clone();
  spherical.phi = maxPolar;
  return offset.setFromSpherical(spherical).add(target);
}

/**
 * A call for the controls' "change" listener, which brings a camera left past
 * `controls.maxPolarAngle` back inside it. `update()` raises "change" again
 * before it records where the camera went, and three.js keeps the tilt above 0,
 * so at a limit of 0 the nested call must do nothing.
 */
export function tiltHolder(
  controls: Pick<OrbitControls, "getPolarAngle" | "maxPolarAngle" | "update">,
): () => void {
  let holding = false;
  return () => {
    if (holding || controls.getPolarAngle() <= controls.maxPolarAngle) return;
    holding = true;
    controls.update();
    holding = false;
  };
}

/**
 * Set `drawing` from `flat` for a planet of `radius`. With a radius of 0 it is
 * an exact copy. `maxPolar` holds the drawn pose's tilt without moving `flat`,
 * for the moves that do not go through the controls' own limit.
 */
export function syncDrawingCamera(
  drawing: THREE.PerspectiveCamera,
  flat: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  radius: number,
  maxPolar = Math.PI,
): void {
  drawing.copy(flat, false);
  if (radius !== 0) {
    const position = holdTilt(flat.position, target, maxPolar);
    const pose = bentCameraPose(radius, position, flat.quaternion, target);
    drawing.position.copy(pose.position);
    drawing.up.copy(pose.up);
    drawing.lookAt(pose.target);
  }
  drawing.updateMatrixWorld();
}
