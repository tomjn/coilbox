/**
 * Where a ray from the pointer meets the ground (#7308). The front, back and
 * side views look along the ground, so there is no point on it to give.
 */

import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { pickGround } from "./drivePlayback";
import { groundPoint } from "./measureLayer";
import type { SceneState } from "./sceneState";
import { moveStandIn } from "./standInDrag";

const FLAT = { groundShape: null, shaped: null };

/** A ray through the middle of a view that looks at the origin from `from`. */
function through(from: [number, number, number]): THREE.Raycaster {
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.05, 1000);
  camera.position.set(...from);
  camera.lookAt(0, from[1], 0);
  camera.updateMatrixWorld();
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(0.5, -0.5), camera);
  return raycaster;
}

/** A ray going one elmo down for each hundred along, from 10 up. */
const low = () =>
  new THREE.Raycaster(
    new THREE.Vector3(0, 10, 0),
    new THREE.Vector3(100, -1, 0).normalize(),
  );

const VIEWS: [string, [number, number, number]][] = [
  ["front", [0, 20, 100]],
  ["back", [0, 20, -100]],
  ["right", [100, 20, 0]],
  ["left", [-100, 20, 0]],
];

describe.each(VIEWS)("the %s view", (_name, from) => {
  /** The camera's turn leaves a little rounding in the ray, which is enough
   *  to meet the ground a very long way off. */
  const rounded = () => {
    const raycaster = through(from);
    raycaster.ray.direction.y = -6e-17;
    return raycaster;
  };

  it("has no ground point to measure to or pick", () => {
    for (const raycaster of [through(from), rounded()]) {
      expect(groundPoint(FLAT, raycaster)).toBeNull();
      expect(pickGround(FLAT, raycaster)).toBeNull();
    }
  });

  it("leaves a dragged stand-in where it is", () => {
    const standIn = new THREE.Group();
    standIn.position.set(3, 0, 4);
    const render = vi.fn();
    moveStandIn(
      { standIn, standInDrag: { y: 0 }, render } as unknown as SceneState,
      rounded(),
    );
    expect(standIn.position.toArray()).toEqual([3, 0, 4]);
    expect(render).not.toHaveBeenCalled();
  });
});

describe("a low view that can see the ground", () => {
  it("still finds the point on it", () => {
    const at = groundPoint(FLAT, low());
    expect(at?.[0]).toBeCloseTo(1000);
    expect(at?.[1]).toBeCloseTo(0);
    expect(pickGround(FLAT, low())?.[0]).toBeCloseTo(1000);
  });
});
