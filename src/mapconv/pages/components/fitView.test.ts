import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { fitView, seesAll } from "./fitView";

function camera(aspect: number, from: [number, number, number]) {
  const made = new PerspectiveCamera(45, aspect, 0.5, 10000);
  made.position.set(...from);
  made.lookAt(0, 0, 0);
  made.updateMatrixWorld(true);
  return made;
}

/** Ground of `width` by `depth` whose west edge is at -50. */
const ground = (width: number, depth: number) =>
  [0, width].flatMap((x) =>
    [0, depth].map((z) => new Vector3(x - 50, 0, z - depth / 2)),
  );

describe("fitting the view to the new map", () => {
  it.each([
    [2.4, 200, 100],
    [0.6, 200, 100],
    [1.2, 200, 400],
    [1.8, 100, 20],
  ])(
    "sees all of it at %d, %d by %d, and is no farther off than it needs",
    (aspect, width, depth) => {
      const made = camera(aspect, [30, 70, 100]);
      const turn = made.quaternion.clone();
      const points = ground(width, depth);
      const middle = new Vector3(width / 2 - 50, 0, 0);
      const { position, target } = fitView(made, points, middle);
      made.position.copy(position);
      made.lookAt(target);
      made.updateMatrixWorld(true);
      expect(made.quaternion.angleTo(turn)).toBeCloseTo(0, 5);
      expect(seesAll(made, points)).toBe(true);
      // A tenth is left free on the axis that decides, and no more.
      const shown = points.map((point) => point.clone().project(made));
      for (const axis of ["x", "y"] as const) {
        const all = shown.map((point) => point[axis]);
        expect(Math.min(...all) + Math.max(...all)).toBeCloseTo(0, 5);
      }
      const most = Math.max(
        ...shown.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]),
      );
      expect(most).toBeCloseTo(0.9, 5);
    },
  );

  it("tells when a part is out of view or behind the camera", () => {
    const made = camera(1.5, [0, 70, 100]);
    expect(seesAll(made, ground(100, 100))).toBe(true);
    expect(seesAll(made, ground(200, 100))).toBe(false);
    expect(seesAll(made, [new Vector3(0, 140, 200)])).toBe(false);
  });
});
