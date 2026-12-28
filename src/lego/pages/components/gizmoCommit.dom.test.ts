// @vitest-environment happy-dom

import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import type { Vec3 } from "../../snapping";
import { commitPivot } from "./gizmoCommit";
import type { SceneState } from "./sceneState";

/** A piece at (3, 5, 0), with the marker put on its origin and then dragged. */
function dragged(to: Vec3, scale: Vec3, pivot?: Vec3) {
  const group = new THREE.Group();
  group.position.set(3, 5, 0);
  group.scale.set(...scale);
  const pivotMark = new THREE.Object3D();
  pivotMark.position.set(...to);
  const changed = vi.fn();
  commitPivot({
    editPivotId: "leg",
    pivotFrom: [3, 5, 0],
    pivotMark,
    groups: new Map([["leg", group]]),
    projectRef: { current: { pieces: [{ id: "leg", pivot }] } },
    onPivotChangeRef: { current: changed },
  } as unknown as SceneState);
  return { changed, pivotMark };
}

describe("commitPivot", () => {
  it.each<[Vec3, Vec3 | undefined, Vec3]>([
    [[2, 1, 1], undefined, [1, 0, 0]],
    [[-2, 1, 1], undefined, [-1, 0, 0]],
    [
      [2, 1, 1],
      [0, 2, 0],
      [1, 2, 0],
    ],
    [
      [-2, 1, 1],
      [0, 2, 0],
      [-1, 2, 0],
    ],
  ])("with scale %j and pivot %j gives %j", (scale, pivot, expected) => {
    const { changed } = dragged([5, 5, 0], scale, pivot);
    const [[pieceId, at]] = changed.mock.calls;
    expect(pieceId).toBe("leg");
    at.forEach((value: number, axis: number) => {
      expect(value).toBeCloseTo(expected[axis]);
    });
  });

  it("makes no edit for a marker that did not move", () => {
    expect(dragged([3, 5, 0], [2, 1, 1]).changed).not.toHaveBeenCalled();
  });

  it("puts the marker back on a piece with a scale of 0", () => {
    const { changed, pivotMark } = dragged([5, 5, 0], [0, 1, 1]);
    expect(changed).not.toHaveBeenCalled();
    expect(pivotMark.position.toArray()).toEqual([3, 5, 0]);
  });
});
