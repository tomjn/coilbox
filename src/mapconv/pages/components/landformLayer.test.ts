// @vitest-environment happy-dom
/** The discs at the ends of a ramp on the 3D view (issue #7356). */
import * as THREE from "three";
import { expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import type { Ramp } from "../../mapDoc";
import { createLandformLayer, LANDFORM_ROOT_NAME } from "./landformLayer";

const SCALE = 0.01;
/** The pixels of the view, from top to bottom. */
const VIEW = 800;
const RAMP: Ramp = {
  ...{ id: "a", kind: "ramp", width: 160, side: 0, runIn: 0, runOut: 0 },
  from: { x: 400, z: 512, height: 0 },
  to: { x: 624, z: 512, height: 0 },
};

/** The radius of each disc in pixels, seen from straight above. */
function radii(away: number) {
  const handle = {
    scene: new THREE.Scene(),
    renderer: { getSize: (v: THREE.Vector2) => v.set(VIEW, VIEW) },
    scale: SCALE,
    render: vi.fn(),
  } as unknown as MapScene3D;
  createLandformLayer(handle, 1024, 1024).draw(RAMP, [], () => 0);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, away, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  handle.scene.updateMatrixWorld(true);
  const renderer = {
    getViewport: (v: THREE.Vector4) => v.set(0, 0, VIEW, VIEW),
  };
  const discs = handle.scene
    .getObjectByName(LANDFORM_ROOT_NAME)
    ?.children.filter((one) => one instanceof THREE.Mesh && one.visible);
  return (discs ?? []).map((disc) => {
    disc.onBeforeRender(
      ...([renderer, handle.scene, camera] as unknown as Parameters<
        typeof disc.onBeforeRender
      >),
    );
    const at = (x: number) =>
      new THREE.Vector3(x, 0, 0).applyMatrix4(disc.matrixWorld).project(camera)
        .x;
    return ((at(32) - at(0)) * VIEW) / 2;
  });
}

it("are 32 elmos close up, and 9 pixels from far away", () => {
  const close = radii(5);
  expect(close).toHaveLength(2);
  // Raised a little over the ground, they are a little nearer to the camera.
  const pixels = VIEW / (2 * Math.tan(Math.PI / 8) * 4.94);
  for (const radius of close)
    expect(radius).toBeCloseTo(32 * SCALE * pixels, 0);
  for (const radius of radii(500)) expect(radius).toBeCloseTo(9, 1);
});
