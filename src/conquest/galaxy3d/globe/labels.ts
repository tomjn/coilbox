import * as THREE from "three";
import { createBend } from "./bend";

/**
 * Names and other CSS2D marks on a globe. Each layer keeps setting a mark's
 * `position` on the flat map, and the mark is drawn at the bend of it.
 */

/**
 * Whether `point` on a planet centred at `centre` faces `eye`, so it is not
 * behind the planet's edge.
 */
export function onNearSide(
  point: THREE.Vector3,
  centre: THREE.Vector3,
  eye: THREE.Vector3,
): boolean {
  const out = point.clone().sub(centre);
  const look = eye.clone().sub(point);
  return out.dot(look) > 0;
}

/**
 * Draw each of `marks` at the bend of its flat `position` on a planet of
 * `radius`, seen from `eye`. A mark behind the planet's edge leaves layer 0,
 * so `CSS2DRenderer` hides it until the camera brings it round again, and its
 * `visible`, which fog and the layers set, is left alone. The marks must be
 * children of the scene. A radius of 0 leaves them as they are.
 */
export function bendMarks(
  marks: readonly THREE.Object3D[],
  radius: number,
  eye: THREE.Vector3,
): void {
  if (radius === 0) return;
  const { bend } = createBend(radius);
  const centre = new THREE.Vector3(0, -radius, 0);
  for (const mark of marks) {
    const at = bend(mark.position);
    mark.matrixWorldAutoUpdate = false;
    mark.matrixWorld.makeTranslation(at);
    if (onNearSide(at, centre, eye)) mark.layers.enable(0);
    else mark.layers.disable(0);
  }
}
