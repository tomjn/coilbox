/**
 * What the gesture tests of the map tools share: a camera looking straight down
 * at a 1024 by 1024 map from 10 scene units up, over a 100 pixel canvas, and
 * pointer events at pixels of it.
 */
import * as THREE from "three";

export const WORLD = 1024;
export const SCALE = 0.01;
const SIZE = 100;

/** The canvas, added to the page, and the camera over it. */
export function topDownView() {
  const dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, 10, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return { dom, camera };
}

/** A pointer event at a pixel of the canvas. */
export function pointer(type: string, x: number, y: number, shiftKey = false) {
  return new PointerEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    pointerId: 1,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
}

/** The pixel where a map position lies, from the camera of {@link topDownView}. */
export const pixel = (elmos: number) =>
  SIZE / 2 +
  ((elmos - WORLD / 2) * SCALE * (SIZE / 2)) / (10 * Math.tan(Math.PI / 8));
