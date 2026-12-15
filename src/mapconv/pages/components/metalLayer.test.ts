/**
 * The metal layer draws the amounts on the ground and a disc and a ring for each
 * spot, and frees what it made.
 *
 * Nothing renders: there is no WebGL here, so the scene is a bag to hang
 * objects off and what is asserted is what hangs there.
 */
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { findSpots, type MetalGrid } from "../../metalSpots";
import { createMetalLayer } from "./metalLayer";

const WORLD = { worldWidth: 1024, worldHeight: 512 };
const SCALE = 100 / 1024;

function scene() {
  const geometry = new THREE.PlaneGeometry(
    WORLD.worldWidth * SCALE,
    WORLD.worldHeight * SCALE,
    4,
    4,
  );
  geometry.rotateX(-Math.PI / 2);
  const terrain = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ displacementMap: new THREE.Texture() }),
  );
  const render = vi.fn();
  const handle = {
    scene: new THREE.Scene(),
    scale: SCALE,
    planeWidth: WORLD.worldWidth * SCALE,
    planeDepth: WORLD.worldHeight * SCALE,
    renderer: { getSize: (into: THREE.Vector2) => into.set(1280, 720) },
    render,
    terrain,
  } as unknown as MapScene3D;
  return { handle, render };
}

/** A 64 by 32 grid, a cell is 16 elmos: two spots a long way apart. */
function grid(): MetalGrid {
  const bytes = new Uint8Array(64 * 32);
  bytes[5 * 64 + 10] = 200;
  bytes[5 * 64 + 11] = 100;
  bytes[20 * 64 + 50] = 255;
  return { bytes, width: 64, height: 32 };
}

const markers = (handle: MapScene3D) =>
  handle.scene.getObjectByName("map-metal-spots") as THREE.Group;

describe("the metal layer", () => {
  it("marks each spot at its centre with a disc and a ring", () => {
    const { handle } = scene();
    const layer = createMetalLayer({
      handle,
      ...WORLD,
      groundAt: () => 40,
    });
    const g = grid();
    const spots = findSpots(g);
    layer.draw(g, spots, 500);

    const groups = markers(handle).children;
    expect(groups).toHaveLength(2);
    spots.forEach((spot, i) => {
      const at = worldToScene(spot, WORLD.worldWidth, WORLD.worldHeight, SCALE);
      expect(groups[i].position.x).toBeCloseTo(at.x);
      expect(groups[i].position.z).toBeCloseTo(at.z);
      expect(groups[i].position.y).toBeCloseTo(40 * SCALE);
      expect(groups[i].scale.x).toBeCloseTo(SCALE);
      expect(groups[i].children).toHaveLength(2);
    });
  });

  it("puts every ring point the extractor radius from its spot", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    layer.draw(g, findSpots(g), 120);

    const ring = markers(handle).children[0].children.find(
      (o) => o.type === "Line2",
    ) as THREE.Mesh;
    const points = ring.geometry.getAttribute("instanceStart");
    expect(points.count).toBeGreaterThan(8);
    for (let i = 0; i < points.count; i++) {
      expect(Math.hypot(points.getX(i), points.getZ(i))).toBeCloseTo(120);
    }
  });

  it("redraws at the new radius and clears when switched off", () => {
    const { handle, render } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    const spots = findSpots(g);
    layer.draw(g, spots, 500);
    layer.draw(g, spots, 250);
    expect(markers(handle).children).toHaveLength(2);

    render.mockClear();
    layer.draw(null, [], 250);
    expect(markers(handle).children).toHaveLength(0);
    expect(render).toHaveBeenCalled();
  });

  it("marks spots with no metal map under them", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const placed = [{ x: 100, z: 200, metal: 3 }];
    layer.draw(null, placed, 250);
    expect(markers(handle).children).toHaveLength(1);
    expect(layer.discs()).toHaveLength(1);
  });

  it("draws the selected spot's disc larger and in another colour", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    layer.draw(g, findSpots(g), 500, 1);
    const [plain, picked] = layer.discs() as THREE.Mesh<
      THREE.CircleGeometry,
      THREE.MeshBasicMaterial
    >[];
    expect(picked.geometry.parameters.radius).toBeGreaterThan(
      plain.geometry.parameters.radius,
    );
    expect(picked.material.color.getHex()).not.toBe(
      plain.material.color.getHex(),
    );
  });

  it("gives one disc for each spot, in the order the spots were given", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    const spots = findSpots(g);
    layer.draw(g, spots, 500);
    const discs = layer.discs();
    expect(discs).toHaveLength(spots.length);
    expect(discs[0]).toBe(markers(handle).children[0].children[0]);
  });

  it("lays the amounts on the terrain's own geometry", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    layer.draw(g, findSpots(g), 500);
    const mesh = handle.scene.getObjectByName("map-heatmap")
      ?.children[0] as THREE.Mesh;
    expect(mesh.visible).toBe(true);
    expect(mesh.geometry).toBe(handle.terrain?.geometry);
  });

  it("takes everything off the scene when disposed", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    layer.draw(g, findSpots(g), 500);
    layer.dispose();
    expect(markers(handle)).toBeUndefined();
    expect(handle.scene.getObjectByName("map-heatmap")).toBeUndefined();
  });
});
