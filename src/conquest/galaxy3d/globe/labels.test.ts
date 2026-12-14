import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createBend } from "./bend";
import { bendMarks, onNearSide } from "./labels";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const RADIUS = 100;
const centre = v(0, -RADIUS, 0);

describe("onNearSide", () => {
  it("shows a label facing the camera and hides one past the planet's edge", () => {
    const eye = v(0, 50, 0);
    expect(onNearSide(v(0, 0, 0), centre, eye)).toBe(true);
    expect(onNearSide(v(0, -2 * RADIUS, 0), centre, eye)).toBe(false);
  });
});

describe("bendMarks", () => {
  const layer0 = new THREE.Layers();

  it("draws a mark at the bend of its flat position and keeps that position", () => {
    const mark = new THREE.Object3D();
    mark.position.set(40, 2, -30);
    bendMarks([mark], RADIUS, v(0, 300, 0));
    expect(mark.position.toArray()).toEqual([40, 2, -30]);
    const drawn = new THREE.Vector3().setFromMatrixPosition(mark.matrixWorld);
    expect(drawn.distanceTo(createBend(RADIUS).bend(mark.position))).toBe(0);
    // The scene's own update leaves the bent place alone.
    const scene = new THREE.Scene();
    scene.add(mark);
    scene.updateMatrixWorld();
    expect(
      new THREE.Vector3()
        .setFromMatrixPosition(mark.matrixWorld)
        .distanceTo(drawn),
    ).toBe(0);
  });

  it("hides a mark behind the edge until the camera comes round, apart from fog", () => {
    // A quarter of the way round the planet from the map's middle.
    const far = new THREE.Object3D();
    far.position.set((Math.PI / 2) * RADIUS, 0, 0);
    const fogged = new THREE.Object3D();
    fogged.position.set((Math.PI / 2) * RADIUS, 0, 0);
    fogged.visible = false;

    bendMarks([far, fogged], RADIUS, v(-30, 40, 0));
    expect(far.layers.test(layer0)).toBe(false);
    expect(far.visible).toBe(true);

    bendMarks([far, fogged], RADIUS, v(300, 0, 0));
    expect(far.layers.test(layer0)).toBe(true);
    expect(fogged.layers.test(layer0)).toBe(true);
    expect(fogged.visible).toBe(false);
  });

  it("leaves marks alone on a flat map", () => {
    const mark = new THREE.Object3D();
    mark.position.set(40, 2, -30);
    bendMarks([mark], 0, v(0, 300, 0));
    expect(mark.matrixWorldAutoUpdate).toBe(true);
    expect(mark.layers.test(layer0)).toBe(true);
  });
});
