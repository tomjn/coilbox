import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { createVentMarkLayer, VENT_MARK_ROOT_NAME } from "./ventMarkLayer";

/** A 1024 elmo square map drawn one scene unit to the elmo, on 8 by 8 cells. */
function scene() {
  const geometry = new THREE.PlaneGeometry(1024, 1024, 8, 8);
  geometry.rotateX(-Math.PI / 2);
  const handle = {
    scene: new THREE.Scene(),
    render: () => {},
    scale: 1,
    planeWidth: 1024,
    planeDepth: 1024,
    terrain: new THREE.Mesh(geometry, new THREE.MeshStandardMaterial()),
  } as unknown as MapScene3D;
  return { handle, geometry };
}

const picture = {
  width: 100,
  height: 60,
  columns: 100,
  rows: 60,
  rgba: new Uint8Array(100 * 60 * 4),
};

const patches = (handle: MapScene3D) =>
  handle.scene.getObjectByName(VENT_MARK_ROOT_NAME)?.children as THREE.Mesh[];

/** Each triangle as its three corners, with each corner's place and uv. */
function triangles(geometry: THREE.BufferGeometry): string[] {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  const index = geometry.getIndex() as THREE.BufferAttribute;
  const corner = (i: number) =>
    [position.getX(i), position.getZ(i), uv.getX(i), uv.getY(i)]
      .map((n) => n.toFixed(3))
      .join(",");
  const out: string[] = [];
  for (let i = 0; i < index.count; i += 3) {
    out.push([0, 1, 2].map((k) => corner(index.getX(i + k))).join(" / "));
  }
  return out;
}

describe("the vent mark patches", () => {
  it("are cut from the terrain's own triangles under the picture", () => {
    const { handle, geometry } = scene();
    const layer = createVentMarkLayer({
      handle,
      worldWidth: 1024,
      worldHeight: 1024,
    });
    layer.draw(picture, [{ x: 300, z: 700 }]);
    const [patch] = patches(handle);
    const cut = triangles(patch.geometry);
    const terrain = new Set(triangles(geometry));
    // Columns 250 to 350 cross cells 1 and 2, rows 670 to 730 cell 5.
    expect(cut).toHaveLength(4);
    for (const triangle of cut) expect(terrain.has(triangle)).toBe(true);
  });

  it("put the picture's top left corner north west of the vent", () => {
    const { handle } = scene();
    const layer = createVentMarkLayer({
      handle,
      worldWidth: 1024,
      worldHeight: 1024,
    });
    layer.draw(picture, [{ x: 300, z: 700 }]);
    const { geometry } = patches(handle)[0];
    const markUv = geometry.getAttribute("markUv");
    // The patch's first corner is at 128, 640 and the picture's at 250, 670.
    expect(markUv.getX(0)).toBeCloseTo((128 - 250) / 100);
    expect(markUv.getY(0)).toBeCloseTo((640 - 670) / 60);
  });

  it("leave out a vent off the map and go when there is no picture", () => {
    const { handle } = scene();
    const layer = createVentMarkLayer({
      handle,
      worldWidth: 1024,
      worldHeight: 1024,
    });
    layer.draw(picture, [
      { x: 0, z: 0 },
      { x: 5000, z: 20 },
    ]);
    expect(patches(handle)).toHaveLength(1);
    layer.draw(null, [{ x: 0, z: 0 }]);
    expect(patches(handle)).toHaveLength(0);
    layer.dispose();
    expect(handle.scene.getObjectByName(VENT_MARK_ROOT_NAME)).toBeUndefined();
  });
});
