/**
 * Where a ray from the pointer meets level ground, for everything that puts a
 * point there: the measure tool, a dropped tile, a path point and the dragged
 * stand-in.
 */

import * as THREE from "three";

/**
 * How far off level a ray has to be before it meets the ground, as the y of its
 * direction. The front, back and side views look along the ground, and rounding
 * in the camera's turn would otherwise meet it a very long way off (#7308). This
 * is the smallest angle OrbitControls tells apart (`Spherical.makeSafe`).
 */
const ALONG_THE_GROUND = 1e-6;

const UP = new THREE.Vector3(0, 1, 0);

/** The point where `ray` meets the level plane at height `y`, or null where it
 *  misses or looks along it. */
export function levelHit(ray: THREE.Ray, y = 0): THREE.Vector3 | null {
  if (Math.abs(ray.direction.y) <= ALONG_THE_GROUND) return null;
  return ray.intersectPlane(new THREE.Plane(UP, -y), new THREE.Vector3());
}
