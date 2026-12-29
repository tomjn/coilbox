// @vitest-environment happy-dom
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

/** The points of every ring with this look, in elmos from the map's centre. */
function rings(handle: MapScene3D, mark: "spot" | "copy") {
  const line = markers(handle).getObjectByName(`mark-${mark}`)?.children[0];
  const at = (line as THREE.Mesh | undefined)?.geometry.attributes
    .instanceStart;
  return Array.from({ length: at?.count ?? 0 }, (_, i) => ({
    x: (at?.getX(i) ?? 0) / SCALE,
    z: (at?.getZ(i) ?? 0) / SCALE,
  }));
}
const width = (disc: THREE.Object3D) => {
  const box = new THREE.Box3().setFromObject(disc);
  return box.max.x - box.min.x;
};

/** The amount beside each spot of `layer` that has one, by the spot's index. */
const amounts = (layer: ReturnType<typeof createMetalLayer>) =>
  Object.fromEntries(
    layer.discs().flatMap((disc, i) => {
      const label = disc.parent?.getObjectByName("spot-amount");
      return label ? [[i, label.userData.text]] : [];
    }),
  );

describe("the amounts beside the spots", () => {
  const spots = [2, 2.5, 3.1378, 0.0025].map((metal, i) => ({
    x: 100 + 200 * i,
    z: 100,
    metal,
  }));
  const setup = () => {
    const { handle, render } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    return { layer, render };
  };

  it("are those of the selected spot and its copies", () => {
    const { layer } = setup();
    layer.draw(null, spots, 100);
    expect(amounts(layer)).toEqual({});
    layer.draw(null, spots, 100, 0, [1, 2]);
    expect(amounts(layer)).toEqual({ 0: "2", 1: "2.5", 2: "3.14" });
  });

  it("are that of the spot pointed at too, drawing no marker again", () => {
    const { layer, render } = setup();
    layer.draw(null, spots, 100, 0);
    const discs = layer.discs();
    render.mockClear();
    layer.point(3);
    expect(amounts(layer)).toEqual({ 0: "2", 3: "0.0025" });
    expect(layer.discs()).toBe(discs);
    layer.point(3);
    expect(render).toHaveBeenCalledTimes(1);
    layer.point(0);
    expect(amounts(layer)).toEqual({ 0: "2" });
    layer.point(null);
    expect(amounts(layer)).toEqual({ 0: "2" });
  });
});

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

    const groups = layer.discs().map(({ parent }) => parent as THREE.Group);
    expect(groups).toHaveLength(2);
    expect(rings(handle, "spot")).toHaveLength(2 * 64);
    spots.forEach((spot, i) => {
      const at = worldToScene(spot, WORLD.worldWidth, WORLD.worldHeight, SCALE);
      expect(groups[i].position.x).toBeCloseTo(at.x);
      expect(groups[i].position.z).toBeCloseTo(at.z);
      expect(groups[i].position.y).toBeCloseTo(40 * SCALE);
      expect(groups[i].scale.x).toBeCloseTo(SCALE);
    });
  });

  it("puts every ring point the extractor radius from its spot", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    const spots = findSpots(g);
    layer.draw(g, spots, 120);

    const points = rings(handle, "spot");
    expect(points).toHaveLength(2 * 64);
    for (const { x, z } of points) {
      const away = spots.map((spot) =>
        Math.hypot(
          x - (spot.x - WORLD.worldWidth / 2),
          z - (spot.z - WORLD.worldHeight / 2),
        ),
      );
      expect(Math.min(...away.map((d) => Math.abs(d - 120)))).toBeLessThan(0.1);
    }
  });

  it("redraws at the new radius and clears when switched off", () => {
    const { handle, render } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    const spots = findSpots(g);
    layer.draw(g, spots, 500);
    layer.draw(g, spots, 250);
    expect(layer.discs()).toHaveLength(2);
    expect(rings(handle, "spot")).toHaveLength(2 * 64);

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
    expect(layer.discs()).toHaveLength(1);
  });

  it("marks the selected spot and its copies unlike the others", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    const spots = [...findSpots(g), { x: 500, z: 100, metal: 1 }];
    layer.draw(g, spots, 100, 1, [2]);
    const [plain, picked] = layer.discs();
    expect(width(picked)).toBeGreaterThan(width(plain));
    // In its own group, so that it goes along in a drag.
    expect(picked.parent?.getObjectByName("mark-selected")).toBeDefined();
    expect(rings(handle, "spot")).toHaveLength(64);
    expect(rings(handle, "copy")).toHaveLength(64);
    layer.draw(g, spots, 100, 1);
    expect(rings(handle, "spot")).toHaveLength(2 * 64);
    expect(rings(handle, "copy")).toEqual([]);
  });

  it("draws a plain disc yellow and the selected one white", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const g = grid();
    layer.draw(g, findSpots(g), 100, 1);
    // The rim is merged in first, so the last corner has the disc's colour.
    const colours = layer.discs().map((disc) => {
      const at = (disc as THREE.Mesh).geometry.attributes.color;
      const last = at.count - 1;
      return new THREE.Color(
        at.getX(last),
        at.getY(last),
        at.getZ(last),
      ).getHex();
    });
    expect(colours).toEqual([0xfef08a, 0xffffff]);
  });

  it("puts a cross on a spot nothing can be built on, selected or not", () => {
    const { handle } = scene();
    const layer = createMetalLayer({ handle, ...WORLD, groundAt: () => 0 });
    const spots = [100, 300, 500, 700].map((x) => ({ x, z: 100, metal: 1 }));
    layer.draw(null, spots, 100, 1, [2], [0, 1]);
    const discs = layer.discs() as THREE.Mesh[];
    const corners = discs.map((d) => d.geometry.attributes.position.count);
    // Two bars of four corners.
    expect(corners).toEqual([
      corners[2] + 8,
      corners[2] + 8,
      corners[2],
      corners[2],
    ]);
    const colourAt = (disc: THREE.Mesh, corner: number) => {
      const { color } = disc.geometry.attributes;
      return new THREE.Color().fromBufferAttribute(color, corner).getHex();
    };
    const [wrong, selected, , plain] = discs;
    const last = corners[2] - 1;
    expect(colourAt(wrong, last)).toBe(0xf87171);
    expect(colourAt(selected, last)).toBe(0xffffff);
    expect(colourAt(plain, last)).toBe(0xfef08a);
    // The cross is dark on each, and stays on the disc, so clear of its label.
    for (const disc of [wrong, selected])
      expect(colourAt(disc, last + 1)).toBe(0x111111);
    expect(width(wrong)).toBeCloseTo(width(plain), 6);
    expect(amounts(layer)).toEqual({ 1: "1", 2: "1" });

    layer.draw(null, spots, 100, 1, [2]);
    for (const disc of layer.discs() as THREE.Mesh[])
      expect(disc.geometry.attributes.position.count).toBe(corners[2]);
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
