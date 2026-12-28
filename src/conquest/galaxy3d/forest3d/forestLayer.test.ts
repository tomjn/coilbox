import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { PlanetId } from "../../planets";
import { bendSphere } from "../globe/bend";
import { radiiOf } from "../globe/radiusProbe";
import {
  createTerrainSurface,
  type HeightGrid,
  TERRAIN_MAX_SEGMENTS,
  VIEW_FOV_DEGREES,
} from "../terrain";
import type { TerrainExtension } from "../terrainMesh";
import { planTowns } from "../towns";
import {
  buildForestLayer,
  DISTANT_PIXELS,
  FOREST_NAME,
  type TreeLevel,
} from "./forestLayer";
import { plantForest } from "./placement";
import { plantMapForest } from "./plant";

const SIDE = 41;
const MARGIN = 4;
const WIDE = SIDE + 2 * MARGIN;
const SPEC = { width: 100, height: 100, heightScale: 10 };
const EXTENT = 20;

const flat = (side: number): HeightGrid => ({
  data: new Float32Array(side * side).fill(0.5),
  width: side,
  height: side,
});

/** A level map 20 world units a side whose every pixel is one biome slot. */
const build = (
  opts: {
    planet?: PlanetId;
    slot?: number;
    towns?: boolean;
    biomes?: boolean;
    radius?: number;
  } = {},
) => {
  const surface = createTerrainSurface(SPEC, EXTENT, flat(SIDE));
  const a = new Uint8Array(WIDE * WIDE * 4);
  const b = new Uint8Array(WIDE * WIDE * 4);
  // Slot 2 is forest on a temperate planet.
  const slot = opts.slot ?? 2;
  for (let k = 0; k < WIDE * WIDE; k++)
    (slot < 4 ? a : b)[k * 4 + (slot % 4)] = 255;
  const planet = opts.planet ?? "temperate";
  const extension: TerrainExtension = {
    image: {
      data: new Uint8Array(WIDE * WIDE * 4).fill(128),
      width: WIDE,
      height: WIDE,
    },
    heights: flat(WIDE),
    margin: MARGIN,
    biomes:
      opts.biomes === false
        ? undefined
        : { a, b, width: WIDE, height: WIDE, planet },
  };
  const towns = opts.towns
    ? planTowns([{ x: 0, z: 0, capital: true, roads: [0] }], 7)
    : undefined;
  const scene = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];
  const planted = plantMapForest({
    sheet: {
      spec: SPEC,
      extent: EXTENT,
      heights: flat(SIDE),
      maxSegments: TERRAIN_MAX_SEGMENTS,
    },
    extensionHeights: extension.heights,
    margin: MARGIN,
    biomes: extension.biomes,
    picture: extension.image,
    planet,
    seed: 3,
    towns: towns ?? [],
    // A town's street, turned a quarter, out where the forest grows.
    townGround: opts.towns
      ? [{ x: -6, z: -6, w: 3, d: 0.4, turn: Math.PI / 2 }]
      : [],
    cleared: opts.towns ? [{ x: 6, z: 6, radius: 2 }] : [],
    roads: opts.towns
      ? [
          {
            line: [
              [0, 20],
              [100, 20],
            ],
            surface: "paved",
          },
        ]
      : [],
  });
  const layer =
    planted &&
    buildForestLayer(
      scene,
      disposables,
      surface,
      extension,
      planet,
      planted,
      opts.radius === undefined ? undefined : { value: opts.radius },
    );
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => {
    if (o.name === FOREST_NAME) meshes.push(o as THREE.Mesh);
  });
  return { scene, layer, meshes, surface, towns };
};

/** Every tree's place, read back from the meshes drawn at `level`. */
const places = (meshes: THREE.Mesh[], level: TreeLevel = "near") => {
  const seen = new Set<THREE.BufferAttribute>();
  const out: [number, number][] = [];
  for (const m of meshes) {
    if (m.userData.level !== level) continue;
    const at = m.geometry.getAttribute("aAt") as THREE.BufferAttribute;
    if (seen.has(at)) continue;
    seen.add(at);
    for (let i = 0; i < at.count; i++) out.push([at.getX(i), at.getZ(i)]);
  }
  return out;
};

describe("buildForestLayer", () => {
  it("draws every tree it plants, once near, once far and once distant", () => {
    const { layer, meshes } = build();
    expect(layer).toBeDefined();
    expect(layer?.count).toBeGreaterThan(1000);
    expect(places(meshes).length).toBe(layer?.count);
    const drawn: Record<TreeLevel, number> = { near: 0, far: 0, distant: 0 };
    for (const m of meshes)
      drawn[m.userData.level as TreeLevel] += m.userData.trees;
    expect(drawn).toEqual({
      near: layer?.count,
      far: layer?.count,
      distant: layer?.count,
    });
  });

  it("draws the same trees distant as near", () => {
    const { meshes } = build();
    const key = (level: TreeLevel) =>
      places(meshes, level)
        .map(([x, z]) => `${x},${z}`)
        .sort();
    expect(key("distant")).toEqual(key("near"));
  });

  it("builds nothing without weights", () => {
    expect(build({ biomes: false }).layer).toBeUndefined();
  });

  /** How many trees each mesh's material draws as rock, and as anything else. */
  const rockAndOther = (meshes: THREE.Mesh[]) => {
    let rock = 0;
    let other = 0;
    for (const m of meshes) {
      const n: number = m.userData.trees;
      if ((m.material as THREE.ShaderMaterial).uniforms.uRock.value) rock += n;
      else other += n;
    }
    return { rock, other };
  };

  it("scatters rocks and nothing else on a dead world", () => {
    // Slot 2 is rock on a moon, and slot 0 its regolith.
    const rock = rockAndOther(build({ planet: "moon", slot: 2 }).meshes);
    expect(rock.rock).toBeGreaterThan(1000);
    expect(rock.other).toBe(0);
    const regolith = rockAndOther(build({ planet: "moon", slot: 0 }).meshes);
    expect(regolith.rock).toBeGreaterThan(1000);
    expect(regolith.other).toBe(0);
  });

  it("grows a desert's scrub without a forest palette", () => {
    // Slot 3 is scrub on a desert.
    const { rock, other } = rockAndOther(
      build({ planet: "desert", slot: 3 }).meshes,
    );
    expect(other).toBeGreaterThan(1000);
    expect(rock).toBe(0);
  });

  it("stands back from a town, its streets, a landmark's site and a road", () => {
    const { meshes, towns, surface } = build({ towns: true });
    const town = towns?.[0];
    if (!town) throw new Error("no town");
    const [, roadZ] = surface.mapToWorldXZ(0, 20);
    const all = places(meshes);
    expect(all.length).toBeGreaterThan(100);
    for (const [x, z] of all) {
      expect(Math.hypot(x - town.x, z - town.z)).toBeGreaterThan(
        town.radius * 0.7,
      );
      expect(Math.hypot(x - 6, z - 6)).toBeGreaterThanOrEqual(2);
      // The street, turned, runs 3 along z and 0.4 along x.
      expect(Math.abs(x + 6) < 0.2 && Math.abs(z + 6) < 1.5).toBe(false);
      // The road ends at the map's edge, and trees grow on past it.
      if (Math.abs(x) < 10) expect(Math.abs(z - roadZ)).toBeGreaterThan(0.08);
    }
  });

  it("marks the canopy in the cover picture", () => {
    const { layer } = build();
    const data = layer?.cover.image.data as Uint8Array;
    let covered = 0;
    for (let k = 0; k < data.length; k += 2) if (data[k] > 128) covered++;
    expect(covered / (data.length / 2)).toBeGreaterThan(0.2);
  });

  it("bends every material it makes on a globe, and none on a flat map", () => {
    const globe = build({ radius: 13 });
    for (const r of radiiOf(globe.scene)) expect(r).toBe(13);
    const flat = build();
    for (const r of radiiOf(flat.scene)) expect(r).toBe(0);
  });

  it("culls each tile by the bent shape of its flat bounds", () => {
    const flat = build().meshes;
    build({ radius: 13 }).meshes.forEach((mesh, i) => {
      const bounds = flat[i].geometry.boundingSphere as THREE.Sphere;
      expect(mesh.geometry.boundingSphere).toEqual(bendSphere(bounds, 13));
      expect(mesh.frustumCulled).toBe(true);
    });
  });

  /** The trees drawn, and their triangles and draw calls, from `y` up. */
  const drawnFrom = (
    layer: NonNullable<ReturnType<typeof build>["layer"]>,
    meshes: THREE.Mesh[],
    y: number,
  ) => {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2500);
    camera.position.set(0, y, 0);
    layer.update(camera, 900);
    const out = { trees: 0, triangles: 0, calls: 0, levels: new Set() };
    for (const m of meshes) {
      if (!m.visible) continue;
      out.trees += m.userData.trees;
      out.triangles += m.userData.shapeTriangles * m.userData.trees;
      out.calls++;
      out.levels.add(m.userData.level);
    }
    return out;
  };

  it("draws each tree once, whatever the distance", () => {
    const { layer, meshes } = build();
    if (!layer) throw new Error("no forest");
    for (const y of [3, 30, 150, 400, 2000]) {
      expect(drawnFrom(layer, meshes, y).trees, `from ${y}`).toBe(layer.count);
    }
    // Close in, every tile is near, and from far off every block is distant.
    expect([...drawnFrom(layer, meshes, 3).levels]).toContain("near");
    expect([...drawnFrom(layer, meshes, 2000).levels]).toEqual(["distant"]);
  });

  it("draws a forest a pixel or two high in few triangles and few calls", () => {
    const { layer, meshes } = build();
    if (!layer) throw new Error("no forest");
    // From 60 up a tree is a few pixels high, so every tile is far.
    const far = drawnFrom(layer, meshes, 60);
    expect([...far.levels]).toEqual(["far"]);
    const distant = drawnFrom(layer, meshes, 2000);
    // At most a spruce's 16 triangles a tree, under half the far shapes'.
    expect(distant.triangles / layer.count).toBeLessThanOrEqual(16);
    expect(distant.triangles).toBeLessThan(far.triangles / 2);
    // Each block of 4 by 4 tiles draws each kind in one call.
    expect(distant.calls * 4).toBeLessThan(far.calls);
  });

  it("swaps a tree to its distant shape below DISTANT_PIXELS high", () => {
    const { layer, meshes } = build();
    if (!layer) throw new Error("no forest");
    // A tree 0.25 high, DISTANT_PIXELS high on a view 900 pixels tall.
    const half = Math.tan((VIEW_FOV_DEGREES * Math.PI) / 360);
    const at = (0.25 * 900) / (2 * DISTANT_PIXELS * half);
    expect(drawnFrom(layer, meshes, at * 0.8).levels.has("distant")).toBe(
      false,
    );
    expect([...drawnFrom(layer, meshes, at * 1.5).levels]).toEqual(["distant"]);
  });

  // The low edge of a real map of 40 locations and of 24, with a seed that
  // plants a tree which rounds to just outside it.
  it.each([
    [-113.91840120204407, 7279],
    [-113.91840120204407, 1130],
    [-96.37569072773988, 364],
  ])("draws a tree that rounds to outside the low edge %d", (low, seed) => {
    const bounds = { minX: low, maxX: low + 6, minZ: low, maxZ: low + 0.35 };
    const forest = plantForest(
      {
        ...bounds,
        height: () => 1,
        seaLevel: 0.1,
        maxHeight: 10,
        cover: (_x, _z, out) => {
          out.fill(0);
          out[0] = 1;
        },
      },
      seed,
      [-0.5, 0.7, -0.5],
    );
    expect(forest.z.some((z) => z < low)).toBe(true);
    const scene = new THREE.Scene();
    buildForestLayer(
      scene,
      [],
      createTerrainSurface(SPEC, EXTENT, flat(SIDE)),
      {
        image: {
          data: new Uint8Array(WIDE * WIDE * 4),
          width: WIDE,
          height: WIDE,
        },
        heights: flat(WIDE),
        margin: MARGIN,
      },
      "acid",
      {
        forest,
        bounds,
        haze: 0.1,
        cover: { data: new Uint8Array(8), width: 2, height: 2 },
      },
    );
    const drawn = scene.children
      .filter((m) => m.name === FOREST_NAME && m.userData.level === "near")
      .reduce((sum, m) => sum + m.userData.trees, 0);
    expect(drawn).toBe(forest.count);
  });
});
