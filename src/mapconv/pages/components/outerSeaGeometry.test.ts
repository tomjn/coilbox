import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { outerSeaGeometry } from "./outerSeaGeometry";

const mesh = new Mesh(outerSeaGeometry(100, 60, 500), new MeshBasicMaterial());
const seen = (from: number[], to: number[]) => {
  const eye = new Vector3(...from);
  const way = new Vector3(...to).sub(eye).normalize();
  return new Raycaster(eye, way).intersectObject(mesh)[0]?.point;
};

describe("outerSeaGeometry", () => {
  it("leaves the map itself open and covers what is past it", () => {
    expect(seen([0, 50, 0], [49, 0, 29])?.y ?? -1).toBeLessThan(0);
    for (const [x, z] of [
      [51, 0],
      [-51, 0],
      [0, 31],
      [0, -31],
      [400, 400],
    ])
      expect(seen([x, 50, z], [x, 0, z])?.y).toBeCloseTo(0);
  });

  it("has no walls for the water's surface", () => {
    const flat = outerSeaGeometry(100, 60, 500, false);
    expect(flat.index?.count).toBe(24);
    const heights = Array.from(flat.index?.array ?? [], (at) =>
      flat.attributes.position.getY(at),
    );
    expect(new Set(heights)).toEqual(new Set([0]));
  });

  it("shows no gap over a deep floor at any edge", () => {
    for (const [x, z] of [
      [60, 0],
      [-60, 0],
      [0, 40],
      [0, -40],
    ])
      expect(seen([0, 5, 0], [x, -2, z])).toBeDefined();
  });
});
