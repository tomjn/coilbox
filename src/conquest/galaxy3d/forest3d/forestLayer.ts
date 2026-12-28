/**
 * The trees of a terrain map, as real shapes standing on the ground. The map
 * is cut into square tiles, and each tile draws each kind of tree it holds in
 * one call, every tree a copy of that kind's shape. A tile seen from far off
 * draws the same trees in fewer triangles.
 *
 * The layer also gives the terrain picture what the trees do to the ground:
 * where the canopy stands over it and where their shadows fall, as
 * {@link ForestLayer.cover}. The picture draws the forest floor from that, so
 * the ground and the trees always agree.
 */
import * as THREE from "three";
import { type PlanetId, planetOf } from "../../planets";
import { bendSphere, FLAT_RADIUS } from "../globe/bend";
import { type TerrainSurface, VIEW_FOV_DEGREES } from "../terrain";
import { outerRingColor, type TerrainExtension } from "../terrainMesh";
import {
  CACTUS_STEM,
  DEAD_WOOD,
  type ForestFrame,
  treeMaterial,
} from "./material";
import { type Forest, SPECIES } from "./placement";
import type { PlantedForest } from "./plant";
import { distantTreeGeometry, treeGeometry, trianglesOf } from "./trees";

export interface ForestLayer {
  /** Canopy in red and tree shadow in green, over the extension's picture. */
  cover: THREE.DataTexture;
  /** How many trees stand on the map. */
  count: number;
  /** Call before each draw, with the height of the view in pixels. */
  update(camera: THREE.PerspectiveCamera, viewHeight: number): void;
}

/** The name of every tree mesh, so a probe can find them. */
export const FOREST_NAME = "forest-trees";
/** Which shape a tree mesh draws, in its `userData.level`. */
export type TreeLevel = "near" | "far" | "distant";
/** The side of a tile, in world units. */
const TILE = 8;
/** A tree this tall, drawn fewer pixels high than `NEAR_PIXELS`, takes its far shape. */
const TYPICAL_TREE = 0.25;
const NEAR_PIXELS = 12;
/**
 * Drawn fewer pixels high than this, a tree takes its distant shape, and the
 * trees of a block of tiles a side `BLOCK` long are drawn together.
 */
export const DISTANT_PIXELS = 2;
const BLOCK = 4;

/**
 * Build a planted forest's trees into `scene`. See `plant.ts` for the
 * planting, which the land worker does.
 */
export function buildForestLayer(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  extension: TerrainExtension,
  planetId: PlanetId,
  planted: PlantedForest,
  /** The planet's radius on a globe. See globe/bend.ts. */
  radius: THREE.IUniform<number> = FLAT_RADIUS,
): ForestLayer {
  const planet = planetOf(planetId);
  const { forest } = planted;
  const [fr, fg, fb] = outerRingColor(extension.image);
  const frame: ForestFrame = {
    halfX: surface.worldWidth / 2,
    halfZ: surface.worldDepth / 2,
    width: surface.worldWidth,
    depth: surface.worldDepth,
    haze: planted.haze,
    far: new THREE.Color().setRGB(
      fr / 255,
      fg / 255,
      fb / 255,
      THREE.SRGBColorSpace,
    ),
  };

  const cover = new THREE.DataTexture(
    planted.cover.data,
    planted.cover.width,
    planted.cover.height,
    THREE.RGFormat,
  );
  cover.flipY = false;
  cover.unpackAlignment = 1;
  cover.magFilter = THREE.LinearFilter;
  cover.minFilter = THREE.LinearFilter;
  cover.needsUpdate = true;
  disposables.push(cover);

  const blocks = buildTiles(
    scene,
    disposables,
    forest,
    planet,
    frame,
    planted.bounds,
    radius,
  );
  const half = Math.tan((VIEW_FOV_DEGREES * Math.PI) / 360);
  /** How many pixels high a typical tree is at the nearest point of `part`. */
  const pixels = (
    camera: THREE.PerspectiveCamera,
    viewHeight: number,
    part: { centre: THREE.Vector3; radius: number },
  ) => {
    const d = Math.max(
      0.1,
      camera.position.distanceTo(part.centre) - part.radius,
    );
    return (TYPICAL_TREE * viewHeight) / (2 * d * half);
  };
  return {
    cover,
    count: forest.count,
    update(camera, viewHeight) {
      for (const block of blocks) {
        const distant = pixels(camera, viewHeight, block) < DISTANT_PIXELS;
        for (const m of block.distant) m.visible = distant;
        for (const tile of block.tiles) {
          const near =
            !distant && pixels(camera, viewHeight, tile) >= NEAR_PIXELS;
          for (const m of tile.near) m.visible = near;
          for (const m of tile.far) m.visible = !distant && !near;
        }
      }
    },
  };
}

/** One tree to draw: where it stands, its size and turn, and its own shade 0 to 1. */
export interface TreeInstance {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  turn: number;
  pick: number;
}

/**
 * One mesh that draws `trees` as copies of `shape`, for a few trees outside
 * the forest such as a town's street trees. The caller disposes the geometry.
 */
export function instancedTrees(
  shape: THREE.BufferGeometry,
  material: THREE.Material,
  trees: readonly TreeInstance[],
  /** The planet's radius on a globe, so the bounds hold the bent trees. */
  radius = 0,
): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry();
  for (const name of ["position", "normal", "up", "foliage"])
    g.setAttribute(name, shape.getAttribute(name));
  const at = new Float32Array(trees.length * 3);
  const size = new Float32Array(trees.length * 3);
  const tree = new Float32Array(trees.length * 4);
  const box = new THREE.Box3();
  trees.forEach((t, k) => {
    at.set([t.x, t.y, t.z], k * 3);
    size.set([t.width, t.height, t.turn], k * 3);
    tree.set([t.pick, 0, 0, (t.pick * 7.31 + t.turn) % 1], k * 4);
    box.expandByPoint(new THREE.Vector3(t.x - t.width, t.y, t.z - t.width));
    box.expandByPoint(
      new THREE.Vector3(t.x + t.width, t.y + t.height * 1.2, t.z + t.width),
    );
  });
  g.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 3));
  g.setAttribute("aSize", new THREE.InstancedBufferAttribute(size, 3));
  g.setAttribute("aTree", new THREE.InstancedBufferAttribute(tree, 4));
  g.instanceCount = trees.length;
  g.boundingSphere = bendSphere(
    box.getBoundingSphere(new THREE.Sphere()),
    radius,
  );
  const mesh = new THREE.Mesh(g, material);
  mesh.raycast = () => {};
  return mesh;
}

interface Tile {
  centre: THREE.Vector3;
  radius: number;
  near: THREE.Mesh[];
  far: THREE.Mesh[];
}

/** A square of tiles, drawn as one mesh a kind when its trees are a pixel or two high. */
interface Block extends Tile {
  tiles: Tile[];
  distant: THREE.Mesh[];
}

/** The box that holds every tree in `list`. */
function treeBox(forest: Forest, list: number[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const t of list) {
    const r = forest.width[t];
    box.expandByPoint(
      new THREE.Vector3(forest.x[t] - r, forest.y[t], forest.z[t] - r),
    );
    box.expandByPoint(
      new THREE.Vector3(
        forest.x[t] + r,
        forest.y[t] + forest.height[t] * 1.2,
        forest.z[t] + r,
      ),
    );
  }
  return box;
}

/** A tree's seed, which no two neighbours share. */
const seedOf = (forest: Forest, t: number) =>
  (forest.pick[t] * 7.31 + forest.turn[t]) % 1;

/** The per-tree attributes of the trees in `list`, and the box that holds them. */
function treeAttributes(forest: Forest, list: number[]) {
  const n = list.length;
  const at = new Float32Array(n * 3);
  const size = new Float32Array(n * 3);
  const tree = new Float32Array(n * 4);
  list.forEach((t, k) => {
    at.set([forest.x[t], forest.y[t], forest.z[t]], k * 3);
    size.set([forest.width[t], forest.height[t], forest.turn[t]], k * 3);
    tree.set(
      [forest.pick[t], forest.turning[t], forest.shade[t], seedOf(forest, t)],
      k * 4,
    );
  });
  return {
    count: n,
    box: treeBox(forest, list),
    attrs: {
      aAt: new THREE.InstancedBufferAttribute(at, 3),
      aSize: new THREE.InstancedBufferAttribute(size, 3),
      aTree: new THREE.InstancedBufferAttribute(tree, 4),
    },
  };
}

function buildTiles(
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  forest: Forest,
  planet: ReturnType<typeof planetOf>,
  frame: ForestFrame,
  ground: PlantedForest["bounds"],
  radius: THREE.IUniform<number>,
): Block[] {
  const shapes = SPECIES.map((s) => {
    const near = treeGeometry(s, false);
    const far = treeGeometry(s, true);
    const distant = distantTreeGeometry(s);
    const kind = {
      conifer: s.conifer,
      pale: s.id === "birch",
      rock: s.look === "rock",
      stem:
        s.look === "cactus"
          ? CACTUS_STEM
          : s.look === "wood"
            ? DEAD_WOOD
            : undefined,
    };
    const material = treeMaterial(planet, kind, frame, radius);
    // A distant tree is lit at its corners, as it is a pixel or two high.
    const distantMaterial = treeMaterial(planet, kind, frame, radius, true);
    disposables.push(near, far, distant, material, distantMaterial);
    return { near, far, distant, material, distantMaterial };
  });

  /** One mesh drawing `trees` as copies of `base`, the shape for `level`. */
  const mesh = (
    level: TreeLevel,
    base: THREE.BufferGeometry,
    material: THREE.Material,
    trees: ReturnType<typeof treeAttributes>,
  ) => {
    const g = new THREE.InstancedBufferGeometry();
    for (const name of ["position", "normal", "up", "foliage"])
      g.setAttribute(name, base.getAttribute(name));
    if (base.index) g.setIndex(base.index);
    for (const [name, a] of Object.entries(trees.attrs))
      g.setAttribute(name, a);
    g.instanceCount = trees.count;
    disposables.push(g);
    const m = new THREE.Mesh(g, material);
    m.name = FOREST_NAME;
    m.userData.level = level;
    m.userData.trees = trees.count;
    m.userData.shapeTriangles = trianglesOf(base);
    // Decoration: picking goes to the map and what stands on it.
    m.raycast = () => {};
    scene.add(m);
    return m;
  };
  const part = (): Tile => ({
    centre: new THREE.Vector3(),
    radius: 0,
    near: [],
    far: [],
  });

  const cols = Math.max(1, Math.ceil((ground.maxX - ground.minX) / TILE));
  const rows = Math.max(1, Math.ceil((ground.maxZ - ground.minZ) / TILE));
  const blockCols = Math.ceil(cols / BLOCK);
  // The trees of each tile, and of each block, by kind.
  const lists = new Map<number, number[]>();
  const blockLists = new Map<number, number[]>();
  const add = (into: Map<number, number[]>, key: number, t: number) => {
    const list = into.get(key);
    if (list) list.push(t);
    else into.set(key, [t]);
  };
  for (let t = 0; t < forest.count; t++) {
    // A tree on the edge can round to just outside it, as its place is held in
    // 32 bits and the edge in 64.
    const i = THREE.MathUtils.clamp(
      Math.floor((forest.x[t] - ground.minX) / TILE),
      0,
      cols - 1,
    );
    const j = THREE.MathUtils.clamp(
      Math.floor((forest.z[t] - ground.minZ) / TILE),
      0,
      rows - 1,
    );
    const kind = forest.species[t];
    add(lists, (j * cols + i) * SPECIES.length + kind, t);
    const block = Math.floor(j / BLOCK) * blockCols + Math.floor(i / BLOCK);
    add(blockLists, block * SPECIES.length + kind, t);
  }

  const tiles = new Map<number, Tile>();
  const blocks = new Map<number, Block>();
  const bounds = new Map<Tile, THREE.Box3>();
  const grow = (into: Tile, box: THREE.Box3) => {
    const all = bounds.get(into);
    if (all) all.union(box);
    else bounds.set(into, box.clone());
  };
  const blockOf = (key: number): Block => {
    let block = blocks.get(key);
    if (!block) {
      block = { ...part(), tiles: [], distant: [] };
      blocks.set(key, block);
    }
    return block;
  };
  for (const [key, list] of lists) {
    const kind = key % SPECIES.length;
    const tileKey = (key - kind) / SPECIES.length;
    const trees = treeAttributes(forest, list);
    let tile = tiles.get(tileKey);
    if (!tile) {
      tile = part();
      tiles.set(tileKey, tile);
      const i = tileKey % cols;
      const j = (tileKey - i) / cols;
      blockOf(
        Math.floor(j / BLOCK) * blockCols + Math.floor(i / BLOCK),
      ).tiles.push(tile);
    }
    grow(tile, trees.box);
    const shape = shapes[kind];
    tile.near.push(mesh("near", shape.near, shape.material, trees));
    tile.far.push(mesh("far", shape.far, shape.material, trees));
  }
  for (const [key, list] of blockLists) {
    const kind = key % SPECIES.length;
    const block = blockOf((key - kind) / SPECIES.length);
    const trees = treeAttributes(forest, list);
    grow(block, trees.box);
    const shape = shapes[kind];
    block.distant.push(
      mesh("distant", shape.distant, shape.distantMaterial, trees),
    );
  }
  // Each mesh is culled by its tile's or block's own bounds, which hold every
  // tree in it, bent on a globe. The level of detail stays flat, as the camera
  // it reads is.
  for (const [into, box] of bounds) {
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    into.centre.copy(sphere.center);
    into.radius = sphere.radius;
    const culled = bendSphere(sphere, radius.value);
    const meshes = [
      ...into.near,
      ...into.far,
      ...("distant" in into ? (into as Block).distant : []),
    ];
    for (const m of meshes) m.geometry.boundingSphere = culled;
  }
  return [...blocks.values()];
}
