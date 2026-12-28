// @vitest-environment happy-dom
/** The lines and the numbers of a symmetry in a ring on the 3D view (issue #7371). */
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { createSymmetryLayer, showsNumber } from "./symmetryLayer";

const SCALE = 100 / 1024;

function draw() {
  const handle = {
    scene: new THREE.Scene(),
    scale: SCALE,
    renderer: { getSize: (into: THREE.Vector2) => into.set(1280, 720) },
    render: vi.fn(),
  } as unknown as MapScene3D;
  const size = { worldWidth: 1024, worldHeight: 1024 };
  const layer = createSymmetryLayer({ handle, ...size, groundAt: () => 50 });
  const root = handle.scene.getObjectByName("map-symmetry-axis");
  const numbers = () => {
    const found: THREE.Sprite[] = [];
    root?.traverse((one) => {
      if (one.name === "slice-number") found.push(one as THREE.Sprite);
    });
    return found;
  };
  return { layer, root, numbers };
}

describe("a ring on the 3D view", () => {
  it("has a line on each side of every slice, and their numbers", () => {
    const { layer, root, numbers } = draw();
    layer.draw("ring5");
    expect(numbers().map((one) => one.userData.text)).toEqual([
      ...["1", "2", "3", "4", "5"],
    ]);
    expect(root?.children).toHaveLength(10);
    root?.updateMatrixWorld(true);
    // The first slice is the one clockwise from north, on the ground.
    const at = numbers()[0].getWorldPosition(new THREE.Vector3());
    expect(at.x).toBeGreaterThan(0);
    expect(at.z).toBeLessThan(0);
    expect(at.y).toBeCloseTo(56 * SCALE);
    layer.draw("quarterTurn");
    expect(numbers()).toEqual([]);
  });

  it("hides the numbers that have no room", () => {
    const { layer, root, numbers } = draw();
    layer.draw("ring60");
    root?.updateMatrixWorld(true);
    const shown = (distance: number) => {
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
      camera.position.set(0, distance, 0);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      const renderer = {
        getViewport: (into: THREE.Vector4) => into.set(0, 0, 800, 800),
      };
      return numbers().filter((one) => {
        const scene = new THREE.Scene();
        const drawn = [renderer, scene, camera, one.geometry, one.material];
        one.onBeforeRender(
          ...([...drawn, null] as unknown as Parameters<
            typeof one.onBeforeRender
          >),
        );
        return one.scale.x > 0;
      }).length;
    };
    const far = shown(300);
    expect(far).toBeGreaterThan(1);
    expect(far).toBeLessThan(60);
    // Nearer, there is room again.
    expect(shown(20)).toBe(60);
  });

  it("draws every number that has room, and the last clear of the first", () => {
    const shown = (sides: number, spacing: number) =>
      Array.from({ length: sides }, (_, n) => n).filter((n) =>
        showsNumber(n, sides, spacing, 20),
      );
    expect(shown(5, 30)).toEqual([0, 1, 2, 3, 4]);
    expect(shown(7, 13)).toEqual([0, 2, 4]);
    expect(shown(5, 0)).toEqual([0]);
  });
});
