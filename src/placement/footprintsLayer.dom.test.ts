// @vitest-environment happy-dom
/** How a square leaves the map, which needs frames to draw in. */
import * as THREE from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FootprintMark } from "@/blueprint/footprint";
import type { MapScene3D } from "@/lib/mapScene";
import { createFootprintsLayer } from "./footprintsLayer";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

const mark = {
  key: "a",
  def: "armsolar",
  pos: { x: 256, z: 256 },
  rect: { minX: 224, minZ: 224, maxX: 288, maxZ: 288 },
} as FootprintMark;

it("fades a deleted building's thick border with the rest of its square", () => {
  const layer = createFootprintsLayer({
    handle: {
      scene: new THREE.Scene(),
      scale: 1,
      render: () => {},
    } as unknown as MapScene3D,
    worldWidth: 512,
    worldHeight: 512,
    groundAt: () => 0,
    arriving: true,
  });
  layer.draw([mark], "standing", "a");
  vi.advanceTimersByTime(1000);
  const band = layer.root.children[0].children.find(
    (one) => one instanceof THREE.Mesh && one.renderOrder === 1,
  ) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  const before = band.material.opacity;
  expect(before).toBeGreaterThan(0);

  layer.draw([], "standing", null);
  // Half of the time a square takes to go.
  vi.advanceTimersByTime(80);
  expect(layer.root.children).toHaveLength(1);
  expect(band.material.opacity).toBeLessThan(before * 0.5);
  vi.advanceTimersByTime(200);
  expect(layer.root.children).toHaveLength(0);
  layer.dispose();
});
