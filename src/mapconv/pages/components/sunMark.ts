/**
 * The sun on the 3D view (issue #6073): where the light comes from, and the disc
 * that marks it in the sky while the Sun tool is on.
 */

import * as THREE from "three";

import type { SunDir } from "../../sunAngles";

/** What the disc is named, so it can be found as one thing. */
export const SUN_MARK_NAME = "map-sun";

/** How far out the disc stands and how big it is, in scene units, where the
 *  map's longer side is 100. */
const DISTANCE = 60;
const RADIUS = 2;

/** The direction to the sun, held at or above the horizon so the map is never
 *  lit from below. */
function above([x, y, z]: SunDir): THREE.Vector3 {
  const to = new THREE.Vector3(x, Math.max(y, 0), z);
  return to.lengthSq() > 0 ? to.normalize() : to.set(0, 1, 0);
}

export function placeSunLight(light: THREE.Object3D, dir: SunDir): void {
  light.position.copy(above(dir)).multiplyScalar(100);
}

export function createSunMark(scene: THREE.Scene) {
  const geometry = new THREE.SphereGeometry(RADIUS, 24, 16);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffe08a,
    depthTest: false,
    fog: false,
  });
  const disc = new THREE.Mesh(geometry, material);
  disc.name = SUN_MARK_NAME;
  disc.renderOrder = 5;
  scene.add(disc);
  return {
    place: (dir: SunDir) => {
      disc.position.copy(above(dir)).multiplyScalar(DISTANCE);
    },
    dispose: () => {
      disc.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
