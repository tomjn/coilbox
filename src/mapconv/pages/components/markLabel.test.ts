// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { labelPixelSize } from "@/lego/pages/components/labelSize";
import type { MapScene3D } from "@/lib/mapScene";
import { createMarkLabels, labelPlace } from "./markLabel";

describe("the place of a label", () => {
  const size = { width: 40, height: 20 };
  const view = { width: 400, height: 300 };
  const place = (x: number, y: number, reach: number) =>
    labelPlace({ x, y }, reach, size, view);

  it("is over the point", () => {
    expect(place(10, 20, 50)).toEqual({ x: 10, y: 84 });
  });

  it("is under a point near the top of the view", () => {
    expect(place(10, 120, 50)).toEqual({ x: 10, y: 56 });
  });

  it("is in the view at its sides, and with no room over or under", () => {
    expect(place(-195, 0, 50)?.x).toBe(-180);
    expect(place(0, 0, 500)?.y).toBe(140);
  });

  const at = (x: number, y: number) => ({ x, y, ...size });

  it("is clear of another label, under its point or beside it", () => {
    const over = at(0, 24);
    const under = at(0, -24);
    const to = (labels: object[]) =>
      labelPlace({ x: 0, y: 0 }, 10, size, view, labels as (typeof over)[]);
    expect(to([])).toEqual({ x: 0, y: 24 });
    expect(to([over])).toEqual({ x: 0, y: -24 });
    expect(to([over, under])).toEqual({ x: 34, y: 0 });
    expect(to([over, under, at(34, 0)])).toEqual({ x: -34, y: 0 });
    expect(to([over, under, at(34, 0), at(-34, 0)])).toEqual({ x: 0, y: 48 });
  });

  it("is nowhere when every place is taken", () => {
    const all = { x: 0, y: 0, width: 400, height: 300 };
    expect(labelPlace({ x: 0, y: 0 }, 10, size, view, [all])).toBeNull();
  });

  it("is off the marker of another point where it can be", () => {
    const from = { x: 0, y: 0 };
    const marker = { x: 0, y: 24, width: 20, height: 20 };
    expect(labelPlace(from, 10, size, view, [], [marker])?.y).toBe(-24);
    const wide = { ...marker, width: 400, height: 300 };
    expect(labelPlace(from, 10, size, view, [], [wide])?.y).toBe(24);
  });
});

describe("the labels of a layer", () => {
  const SCALE = 0.01;
  const VIEW = 800;

  /** Markers at these places in elmos, seen from straight above, and their labels. */
  function labels(places: [x: number, z: number][], height = 40) {
    const scene = new THREE.Scene();
    const handle = { scale: SCALE } as unknown as MapScene3D;
    const wanted = places.map(([x, z], i) => {
      const on = new THREE.Group();
      on.position.set(x * SCALE, 0, z * SCALE);
      on.scale.setScalar(SCALE);
      scene.add(on);
      return { on, text: String(i), reach: 70 };
    });
    const made = createMarkLabels(handle, "test");
    made.set(wanted);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    camera.up.set(0, 0, -1);
    camera.position.set(0, height, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const renderer = {
      getViewport: (v: THREE.Vector4) => v.set(0, 0, VIEW, VIEW),
    } as unknown as THREE.WebGLRenderer;
    /** Each label's box on the view, or null for one that is not drawn. */
    const boxes = () =>
      wanted.map(({ on }) => {
        const sprite = on.getObjectByName("test") as THREE.Sprite;
        const size = labelPixelSize(sprite);
        sprite.onBeforeRender(
          renderer,
          scene,
          camera,
          sprite.geometry,
          sprite.material,
          new THREE.Group(),
        );
        if (sprite.scale.x === 0) return null;
        const at = on.getWorldPosition(new THREE.Vector3()).project(camera);
        return {
          x: (at.x * VIEW) / 2 + (0.5 - sprite.center.x) * size.width,
          y: (at.y * VIEW) / 2 + (0.5 - sprite.center.y) * size.height,
          ...size,
        };
      });
    return { made, wanted, boxes };
  }

  it("keeps the labels of two markers side by side apart", () => {
    const [a, b] = labels([
      [0, 0],
      [16, 0],
    ]).boxes();
    if (!a || !b) throw new Error("a label is not drawn");
    expect(
      Math.abs(a.x - b.x) >= (a.width + b.width) / 2 ||
        Math.abs(a.y - b.y) >= (a.height + b.height) / 2,
    ).toBe(true);
  });

  it("draws the first ones where there is no room for all", () => {
    const drawn = labels(Array.from({ length: 16 }, () => [0, 0])).boxes();
    expect(drawn.slice(0, 3)).not.toContain(null);
    expect(drawn).toContain(null);
  });

  it("does not draw the label of a marker that is out of view", () => {
    const [near, far] = labels([
      [0, 0],
      [9000, 0],
    ]).boxes();
    expect(near).not.toBeNull();
    expect(far).toBeNull();
  });

  it("keeps a label that is still wanted, and frees one that is not", () => {
    const { made, wanted } = labels([
      [0, 0],
      [500, 0],
    ]);
    const [kept, gone] = wanted.map(
      ({ on }) => on.getObjectByName("test") as THREE.Sprite,
    );
    let freed = 0;
    gone.material.addEventListener("dispose", () => freed++);
    made.set([{ ...wanted[0] }]);
    expect(wanted[0].on.getObjectByName("test")).toBe(kept);
    expect(wanted[1].on.children).toEqual([]);
    expect(freed).toBe(1);
  });
});
