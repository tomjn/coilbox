// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import { labelPixelSize } from "@/lego/pages/components/labelSize";
import type { MapScene3D } from "@/lib/mapScene";
import type { PointOverlay } from "../../mapDoc";
import { createPointLayer, labelPlace } from "./pointLayer";

const overlay = (key: string, color: string, value?: number): PointOverlay => ({
  key,
  color,
  kinds: [],
  points: [
    { x: 100, z: 100, rot: 0, ...(value !== undefined && { value }) },
    { x: 500, z: 500, rot: 0 },
  ],
});

function layer() {
  const handle = {
    scene: new THREE.Scene(),
    renderer: { getSize: (v: THREE.Vector2) => v.set(100, 100) },
    scale: 0.01,
    render: vi.fn(),
  } as unknown as MapScene3D;
  const made = createPointLayer({
    handle,
    worldWidth: 1024,
    worldHeight: 1024,
    groundAt: () => 0,
  });
  const meshes = () => {
    const found: THREE.Mesh[] = [];
    handle.scene.traverse((one) => {
      if (one instanceof THREE.Mesh && one.geometry.attributes.color)
        found.push(one);
    });
    return found;
  };
  const labels = () => {
    const found: THREE.Object3D[] = [];
    handle.scene.traverse((one) => {
      if (one.name === "point-value") found.push(one);
    });
    return found;
  };
  return { handle, made, meshes, labels };
}

/** The colour of a disc, past the dark rim under it. */
function colourOf(mesh: THREE.Mesh) {
  const all = mesh.geometry.attributes.color;
  const last = all.count - 1;
  return new THREE.Color(
    all.getX(last),
    all.getY(last),
    all.getZ(last),
  ).getHexString();
}

const TWO = [overlay("oil", "#ff0000", 150), overlay("gas", "#0000ff", 7)];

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
    expect(place(-195, 0, 50).x).toBe(-180);
    expect(place(0, 0, 500).y).toBe(140);
  });
});

describe("the points layer", () => {
  it("draws every overlay in its own colour", () => {
    const { made, meshes } = layer();
    made.draw(TWO, 1);
    expect(meshes().map(colourOf)).toEqual([
      "ff0000",
      "ff0000",
      "0000ff",
      "0000ff",
    ]);
  });

  it("hands out the discs of the active overlay only, in order", () => {
    const { made, meshes } = layer();
    made.draw(TWO, 1);
    expect(made.discs()).toEqual(meshes().slice(2));
    made.draw(TWO, 0);
    expect(made.discs()).toEqual(meshes().slice(0, 2));
    made.draw(TWO);
    expect(made.discs()).toEqual([]);
  });

  it("labels the selected point alone, in its marker", () => {
    const { made, labels } = layer();
    made.draw(TWO, 0, 0);
    expect(labels().map((one) => one.userData.text)).toEqual(["150"]);
    expect(labels()[0].parent?.parent).toBe(made.discs()[0].parent);
  });

  it("draws the label after the disc and the rings", () => {
    const { handle, made, labels } = layer();
    made.draw(TWO, 0, 0, [1]);
    const [label] = labels();
    const others: number[] = [];
    handle.scene.traverse((one) => {
      if (one !== label) others.push(one.renderOrder);
    });
    expect(label.renderOrder).toBeGreaterThan(Math.max(...others));
  });

  it.each([
    ["straight above", [0, 100, 0.01], 100],
    ["the side", [0, 10, 100], 100],
    ["close up", [0, 6, 6], 8],
  ] as const)(
    "holds the label over the disc, seen from %s",
    (_, from, away) => {
      const { handle, made, labels } = layer();
      made.draw(TWO, 0, 0);
      handle.scene.updateMatrixWorld(true);
      const at = made.discs()[0].getWorldPosition(new THREE.Vector3());
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
      camera.position.fromArray(from).setLength(away).add(at);
      camera.lookAt(at);
      camera.updateMatrixWorld(true);
      const label = labels()[0] as THREE.Sprite;
      const renderer = {
        getViewport: (v: THREE.Vector4) => v.set(0, 0, 800, 800),
      } as unknown as THREE.WebGLRenderer;
      label.onBeforeRender(
        renderer,
        handle.scene,
        camera,
        label.geometry,
        label.material,
        new THREE.Group(),
      );
      // How far up the view the disc goes, seen from straight above at the most.
      const disc = 105 * handle.scale;
      const pixels = 800 / (2 * Math.tan(Math.PI / 8) * away);
      const { height } = labelPixelSize(label);
      expect(-label.center.y * height).toBeGreaterThan(disc * pixels);
      // And all of the label is in the view.
      expect((1 - label.center.y) * height).toBeLessThanOrEqual(400);
    },
  );

  it("has no label for a point with no value, or with none selected", () => {
    const { made, labels } = layer();
    made.draw(TWO, 0, 1);
    expect(labels()).toEqual([]);
    made.draw(TWO, 0, null);
    expect(labels()).toEqual([]);
  });

  describe("on a point with a model", () => {
    /** The first point has a tree on it, and the second a kind with no feature. */
    const wells: PointOverlay = {
      ...overlay("oil", "#ff0000", 150),
      kinds: [{ id: "tree", feature: "treetype11" }, { id: "bare" }],
      points: [
        { x: 100, z: 100, rot: 0, kind: "tree" },
        { x: 500, z: 500, rot: 0, kind: "bare" },
      ],
    };
    const drawn = (mesh: THREE.Object3D) =>
      ((mesh as THREE.Mesh).material as THREE.Material).visible;
    const rings = (handle: MapScene3D) => {
      const found: THREE.Object3D[] = [];
      handle.scene.traverse((one) => {
        if (one.name === "mark-modelPoint") found.push(one);
      });
      return found;
    };
    const inOverlayColour = (ring: THREE.Object3D) =>
      ring.children.some(
        (line) =>
          (
            (line as THREE.Mesh).material as THREE.MeshBasicMaterial
          ).color.getHexString() === "ff0000",
      );

    it("draws a ring in the overlay's colour and no disc", () => {
      const { handle, made } = layer();
      for (const selected of [null, 0]) {
        made.draw([wells], 0, selected);
        expect(made.discs().map(drawn)).toEqual([false, true]);
        expect(rings(handle)).toHaveLength(1);
        expect(inOverlayColour(rings(handle)[0])).toBe(true);
      }
    });

    it("moves the ring with the selected point", () => {
      const { handle, made } = layer();
      made.draw([wells], 0, 0);
      expect(rings(handle)[0].parent).toBe(made.discs()[0].parent);
    });

    it("can be picked in the middle of its ring", () => {
      const { handle, made } = layer();
      made.draw([wells], 0);
      handle.scene.updateMatrixWorld(true);
      const [disc] = made.discs();
      const above = disc.getWorldPosition(new THREE.Vector3());
      above.y += 10;
      const ray = new THREE.Raycaster(above, new THREE.Vector3(0, -1, 0));
      expect(ray.intersectObjects(made.discs(), false)[0]?.object).toBe(disc);
    });
  });

  it("frees everything it made", () => {
    const { handle, made, meshes, labels } = layer();
    made.draw(TWO, 0, 0, [1]);
    const label = labels()[0] as THREE.Sprite;
    const parts = new Set<THREE.EventDispatcher<{ dispose: object }>>([
      label.material,
      label.material.map as THREE.Texture,
      ...meshes().map((mesh) => mesh.geometry),
    ]);
    const freed = new Set<object>();
    for (const one of parts)
      one.addEventListener("dispose", () => freed.add(one));
    made.dispose();
    expect(freed).toEqual(parts);
    expect(handle.scene.children).toEqual([]);
  });
});
