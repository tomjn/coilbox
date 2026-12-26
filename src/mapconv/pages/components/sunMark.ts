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

/** A box on the screen, as `getBoundingClientRect` gives it. */
type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

/** Whether the disc at `at` is drawn under a box that lies over the view. */
export function markUnder(
  at: THREE.Vector3,
  camera: THREE.Camera,
  view: Box,
  box: Box,
): boolean {
  const pixels = (point: THREE.Vector3) => {
    const { x, y, z } = point.clone().project(camera);
    return {
      x: view.left + ((x + 1) / 2) * (view.right - view.left),
      y: view.top + ((1 - y) / 2) * (view.bottom - view.top),
      ahead: z < 1,
    };
  };
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const middle = pixels(at);
  const edge = pixels(up.multiplyScalar(RADIUS).add(at));
  const radius = Math.hypot(edge.x - middle.x, edge.y - middle.y);
  const across = Math.max(box.left - middle.x, middle.x - box.right, 0);
  const down = Math.max(box.top - middle.y, middle.y - box.bottom, 0);
  return middle.ahead && Math.hypot(across, down) < radius;
}

export function createSunMark(
  scene: THREE.Scene,
  /** Called each time the view is drawn, with where the disc is. */
  onDraw: (at: THREE.Vector3, camera: THREE.Camera) => void = () => {},
) {
  const geometry = new THREE.SphereGeometry(RADIUS, 24, 16);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffe08a,
    depthTest: false,
    fog: false,
  });
  const disc = new THREE.Mesh(geometry, material);
  // Drawn when it is outside the view too, so that `onDraw` hears that it has left.
  disc.frustumCulled = false;
  disc.onBeforeRender = (_renderer, _scene, camera) =>
    onDraw(disc.position, camera);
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
