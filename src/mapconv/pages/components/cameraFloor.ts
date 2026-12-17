import type { Camera, Vector3 } from "three";

/** Rounding slack when asking whether the camera is still where it was put. */
const SAME = 1e-6;

/**
 * Holds a camera above a floor, aimed at its target, and remembers where it was
 * held from, so a floor that drops again gives the view its own height back.
 * Turning the view round the target while held keeps the turn. Any other orbit
 * or zoom makes the held view the user's own.
 */
export function cameraFloor() {
  let held: { from: Vector3; at: Vector3 } | null = null;
  return (camera: Camera, target: Vector3, floor: number) => {
    const offset = camera.position.clone().sub(target);
    const radius = Math.hypot(offset.x, offset.z);
    const still =
      !!held &&
      Math.abs(offset.y - held.at.y) < SAME &&
      Math.abs(radius - Math.hypot(held.at.x, held.at.z)) < SAME;
    if (!still && camera.position.y >= floor) {
      held = null;
      return;
    }
    const from = offset.clone();
    if (still && held) {
      const scale = radius ? Math.hypot(held.from.x, held.from.z) / radius : 0;
      from.set(offset.x * scale, held.from.y, offset.z * scale);
    }
    camera.position.copy(target).add(from);
    const lifted = camera.position.y < floor;
    if (lifted) camera.position.y = floor;
    held = lifted ? { from, at: camera.position.clone().sub(target) } : null;
    camera.lookAt(target);
  };
}
