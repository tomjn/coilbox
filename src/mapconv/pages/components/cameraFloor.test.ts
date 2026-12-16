import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { cameraFloor } from "./cameraFloor";

const target = new Vector3(5, 0, -3);

function setup() {
  const camera = new PerspectiveCamera();
  camera.position.set(5, 7, 7);
  camera.lookAt(target);
  return { camera, hold: cameraFloor() };
}

describe("cameraFloor", () => {
  it("gives the height back once the floor drops", () => {
    const { camera, hold } = setup();
    hold(camera, target, 18);
    // A second rise must not take the lifted place for the view's own.
    hold(camera, target, 25);
    expect(camera.position.y).toBe(25);
    hold(camera, target, 1);
    expect(camera.position.distanceTo(new Vector3(5, 7, 7))).toBeCloseTo(0);
    const facing = camera
      .getWorldDirection(new Vector3())
      .dot(target.clone().sub(camera.position).normalize());
    expect(facing).toBeCloseTo(1);
  });

  it("keeps a turn round the target made while held", () => {
    const { camera, hold } = setup();
    hold(camera, target, 18);
    camera.position.set(target.x + 10, 18, target.z);
    hold(camera, target, 1);
    expect(camera.position.distanceTo(new Vector3(15, 7, -3))).toBeCloseTo(0);
  });

  it("leaves a view the user has zoomed since", () => {
    const { camera, hold } = setup();
    hold(camera, target, 18);
    camera.position.set(5, 30, 20);
    hold(camera, target, 1);
    expect(camera.position.toArray()).toEqual([5, 30, 20]);
  });
});
