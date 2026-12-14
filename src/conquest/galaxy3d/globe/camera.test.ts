import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { describe, expect, it } from "vitest";
import { createBend, globeRadius } from "./bend";
import {
  bentCameraPose,
  holdTilt,
  syncDrawingCamera,
  tiltHolder,
} from "./camera";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function expectClose(actual: THREE.Vector3, expected: THREE.Vector3) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.z).toBeCloseTo(expected.z, 6);
}

const RADIUS = globeRadius(100);

/** A flat camera at `position` looking at `target`, as OrbitControls leaves it. */
function flatCamera(position: THREE.Vector3, target: THREE.Vector3) {
  const camera = new THREE.PerspectiveCamera(40, 1.5, 0.1, 2500);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

describe("bentCameraPose", () => {
  it("gives back the flat pose on a flat map", () => {
    const target = v(20, 3, -10);
    const camera = flatCamera(v(30, 60, 25), target);
    const pose = bentCameraPose(0, camera.position, camera.quaternion, target);
    expectClose(pose.position, camera.position);
    expectClose(pose.target, target);
    expectClose(pose.up, v(0, 1, 0).applyQuaternion(camera.quaternion));
  });

  it("leaves a camera looking straight down at the centre where it is", () => {
    const target = v(0, 0, 0);
    const camera = flatCamera(v(0, 80, 0), target);
    const pose = bentCameraPose(
      RADIUS,
      camera.position,
      camera.quaternion,
      target,
    );
    expectClose(pose.position, camera.position);
    expectClose(pose.target, target);
    expectClose(pose.up, v(0, 1, 0).applyQuaternion(camera.quaternion));
  });

  it("puts a camera over a corner above the bent corner, looking at it", () => {
    const corner = v(50, 0, -30);
    const camera = flatCamera(v(50, 40, -30), corner);
    const pose = bentCameraPose(
      RADIUS,
      camera.position,
      camera.quaternion,
      corner,
    );
    const bentCorner = createBend(RADIUS).bend(corner);
    expectClose(pose.target, bentCorner);
    // Straight out from the planet's centre, 40 above the ground.
    const outward = bentCorner
      .clone()
      .add(v(0, RADIUS, 0))
      .normalize();
    expectClose(pose.position, bentCorner.clone().addScaledVector(outward, 40));
    // Up stays square to the view, as it is on the flat map, to within the
    // nudge three.js gives a camera looking straight down.
    expect(pose.up.dot(outward)).toBeCloseTo(0, 3);
    expect(pose.up.length()).toBeCloseTo(1, 6);
  });

  it("keeps a camera zoomed far out above the map, at its flat height and tilt", () => {
    // Further from its target sideways than the planet's radius, so bending
    // the camera as a point would carry it under the planet.
    const target = v(10, 2, -5);
    const position = v(10, 190, 105);
    const camera = flatCamera(position, target);
    expect(position.z - target.z).toBeGreaterThan(RADIUS);
    const pose = bentCameraPose(
      RADIUS,
      camera.position,
      camera.quaternion,
      target,
    );
    const { bend } = createBend(RADIUS);
    expectClose(pose.target, bend(target));
    const outward = pose.target
      .clone()
      .add(v(0, RADIUS, 0))
      .normalize();
    const offset = pose.position.clone().sub(pose.target);
    const flatOffset = position.clone().sub(target);
    expect(offset.length()).toBeCloseTo(flatOffset.length(), 6);
    // Its height over the ground under the target, as on the flat map.
    expect(offset.dot(outward)).toBeCloseTo(flatOffset.y, 6);
  });
});

describe("holdTilt", () => {
  const target = v(10, 2, -5);
  const tiltOf = (position: THREE.Vector3) =>
    new THREE.Spherical().setFromVector3(position.clone().sub(target)).phi;

  it("leaves a pose inside the limit alone", () => {
    const position = v(10, 62, 25);
    expect(tiltOf(position)).toBeLessThan(0.6);
    expectClose(holdTilt(position, target, 0.6), position);
  });

  it("brings a pose outside the limit back to it, at its distance and heading", () => {
    const position = v(40, 12, 35);
    expect(tiltOf(position)).toBeGreaterThan(0.6);
    const held = holdTilt(position, target, 0.6);
    expect(tiltOf(held)).toBeCloseTo(0.6, 6);
    expect(held.distanceTo(target)).toBeCloseTo(position.distanceTo(target), 6);
    const heading = (p: THREE.Vector3) =>
      Math.atan2(p.x - target.x, p.z - target.z);
    expect(heading(held)).toBeCloseTo(heading(position), 6);
  });

  it("looks straight down at a limit of 0", () => {
    const held = holdTilt(v(40, 12, 35), target, 0);
    expect(held.x).toBeCloseTo(target.x, 6);
    expect(held.z).toBeCloseTo(target.z, 6);
    expect(held.y).toBeGreaterThan(target.y);
  });
});

describe("tiltHolder", () => {
  /** Controls straight above the target with no tilt allowed, as at the
   *  furthest zoom of a globe, holding the limit on each "change". */
  function controlsAt(position: THREE.Vector3, maxPolar: number) {
    const camera = flatCamera(position, v(0, 0, 0));
    const controls = new OrbitControls(camera);
    const hold = tiltHolder(controls);
    controls.addEventListener("change", () => {
      controls.maxPolarAngle = maxPolar;
      hold();
    });
    return controls;
  }

  it("takes a move at the furthest zoom without recursing", () => {
    // three.js keeps the tilt above 0, so it stays past a limit of 0.
    const controls = controlsAt(v(0, 220, 0), 0);
    controls.target.set(5, 0, 5);
    expect(() => controls.update()).not.toThrow();
    expect(controls.getPolarAngle()).toBeCloseTo(0, 5);
  });

  it("brings a tilt past the limit back inside it at once", () => {
    const controls = controlsAt(v(0, 100, 100), 0.3);
    controls.target.set(5, 0, 5);
    controls.update();
    expect(controls.getPolarAngle()).toBeCloseTo(0.3, 6);
  });
});

describe("syncDrawingCamera", () => {
  it("copies the flat camera exactly on a flat map", () => {
    const target = v(5, 0, 5);
    const flat = flatCamera(v(10, 50, 30), target);
    const drawing = new THREE.PerspectiveCamera();
    syncDrawingCamera(drawing, flat, target, 0);
    expect(drawing.matrixWorld.elements).toEqual(flat.matrixWorld.elements);
    expect(drawing.projectionMatrix.elements).toEqual(
      flat.projectionMatrix.elements,
    );
  });

  it("looks at the bent target on a globe", () => {
    const target = v(30, 0, 10);
    const flat = flatCamera(v(30, 50, 40), target);
    const drawing = new THREE.PerspectiveCamera();
    syncDrawingCamera(drawing, flat, target, RADIUS);
    const { bend } = createBend(RADIUS);
    const ahead = v(0, 0, -1).applyQuaternion(drawing.quaternion);
    const toTarget = bend(target).sub(drawing.position).normalize();
    expectClose(ahead, toTarget);
    expect(drawing.fov).toBe(flat.fov);
    expect(drawing.aspect).toBe(flat.aspect);
  });

  it("draws a pose past the tilt limit at the limit, leaving the flat camera", () => {
    const target = v(30, 0, 10);
    const position = v(30, 20, 90);
    const flat = flatCamera(position, target);
    const drawing = new THREE.PerspectiveCamera();
    syncDrawingCamera(drawing, flat, target, RADIUS, 0);
    expectClose(flat.position, position);
    const bentTarget = createBend(RADIUS).bend(target);
    const outward = bentTarget
      .clone()
      .add(v(0, RADIUS, 0))
      .normalize();
    // Straight down onto the target, from the flat camera's distance.
    expectClose(
      drawing.position,
      bentTarget.addScaledVector(outward, position.distanceTo(target)),
    );
  });
});
