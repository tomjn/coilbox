/**
 * The walls, deck edges, doors and roof parts of the rooms on the 3D view of the Compile page
 * (issue #7504), with the floors and the solid tops that they stand on.
 *
 * A map can have thousands of pieces of some 60 kinds, and each change of a room gives another
 * list. So each kind is built once and kept, and a change writes only where its copies are.
 *
 * They stand at the height of the floors and not on the ground that is drawn, because that is the
 * ground without the rooms. The floors here are plain. Compile lays those of the map.
 */

import * as THREE from "three";
import type { UnitModelResult } from "@/content/bindings";
import { type BuiltModel, buildModel, MIRRORS } from "@/content/unitModel";
import { featureName, indoorPiece, placedPiece } from "@/lego/indoorPieces";
import type { FeatureLight } from "@/lib/mapFeatures/gameLight";
import type { MapScene3D } from "@/lib/mapScene";
import { UNOWNED_COLOR } from "@/placement/placements";
import type { SpotPiece } from "../../indoorSpots";
import { baysIn } from "../../roomBayPick";
import { FLOOR, type RoomGrid, SOLID } from "../../roomGrid";
import type { RoomStyle } from "../../roomGround";
import type { RoomPieces } from "../../roomPieces";
import { SQUARE } from "../../roomShapes";

/** How much higher than the floors solid is, in elmos: `RIDGE` in `heights.rs`. */
export const SOLID_TOP = 48;
/** How far the floors are over their height, so that flat ground under them does not show. */
export const OVER = 1;

export interface PieceView extends Pick<RoomPieces, "pieces" | "noBays"> {
  grid: RoomGrid;
  /** The ids of the shapes, in the order that `grid.shape` counts them. */
  shapes: readonly string[];
  /** The height of the floors, in elmos. */
  height: number;
  style: RoomStyle;
  /** What stands round the metal spots and the vents. */
  spots?: readonly SpotPiece[];
}

/** By the names of their features. */
export type PieceModels = ReadonlyMap<string, UnitModelResult>;

export interface RoomPiecesLayer {
  /** All of it, in elmos from the north west corner of the map. */
  root: THREE.Group;
  /** Draws these in place of the last ones. */
  draw: (view: PieceView | null) => void;
  /** The models, and how the game lights them. Those that are built stay, unless either is another
   *  now. */
  setModels: (models: PieceModels, light?: FeatureLight) => void;
  /** Hides what stands on some shapes, as while one is dragged. */
  hide: (shapes: ReadonlySet<string> | null) => void;
  dispose: () => void;
}

/** The light floor, the dark one and the solid of each style, from `styles.rs`. */
const GROUND: Record<RoomStyle, readonly [string, string, string]> = {
  military: ["#a3a299", "#596067", "#454b51"],
  flagship: ["#b8955c", "#54402b", "#534330"],
  research: ["#b4bec6", "#2c394b", "#3f4a56"],
  dim: ["#2d3236", "#15191d", "#202428"],
};

/** The copies that a kind has room for at first. It doubles from there. */
const FIRST_ROOM = 16;

interface Kind {
  model: UnitModelResult;
  built: BuiltModel;
  meshes: { mesh: THREE.InstancedMesh; local: THREE.Matrix4 }[];
}

export function createRoomPiecesLayer({
  handle,
  worldWidth,
  worldHeight,
}: {
  handle: MapScene3D;
  worldWidth: number;
  worldHeight: number;
}): RoomPiecesLayer {
  const root = new THREE.Group();
  root.name = "map-room-pieces";
  // Built in elmos from the north west corner, so it takes the scene's scale and place.
  root.scale.setScalar(handle.scale);
  root.position.set(
    (-worldWidth / 2) * handle.scale,
    0,
    (-worldHeight / 2) * handle.scale,
  );
  handle.scene.add(root);

  let models: PieceModels = new Map();
  let light: FeatureLight | undefined;
  let view: PieceView | null = null;
  let hidden: ReadonlySet<string> | null = null;
  const kinds = new Map<string, Kind>();
  let stopMirrors: (() => void) | undefined;

  const floor = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshStandardMaterial({
      ...{ vertexColors: true, roughness: 0.6, metalness: 0.15 },
      ...{ polygonOffset: true, polygonOffsetFactor: -2 },
      ...{ polygonOffsetUnits: -2, side: THREE.DoubleSide },
    }),
  );
  floor.name = "map-room-floors";
  floor.frustumCulled = false;
  root.add(floor);

  const drop = (name: string) => {
    const kind = kinds.get(name);
    if (!kind) return;
    for (const { mesh } of kind.meshes) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    kind.built.dispose();
    kinds.delete(name);
  };

  /** The meshes of a kind, with room for `count` copies. Null for one without a model. */
  const kindOf = (name: string, count: number): Kind | null => {
    const model = models.get(name);
    if (!model?.root) return null;
    let kind = kinds.get(name);
    if (!kind) {
      const colour = new THREE.Color().setRGB(
        ...(UNOWNED_COLOR as [number, number, number]),
        THREE.SRGBColorSpace,
      );
      kind = {
        ...{ model, meshes: [] },
        built: buildModel(model, colour, { merge: true, light }),
      };
      kinds.set(name, kind);
    }
    const room = kind.meshes[0]?.mesh.instanceMatrix.count ?? 0;
    if (room >= count) return kind;
    for (const { mesh } of kind.meshes) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    kind.meshes = [];
    let size = Math.max(FIRST_ROOM, room);
    while (size < count) size *= 2;
    kind.built.object.updateMatrixWorld(true);
    kind.built.object.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mesh = new THREE.InstancedMesh(node.geometry, node.material, size);
      // They are all over the map, and the box round them would be worked out for each change.
      mesh.frustumCulled = false;
      root.add(mesh);
      kind.meshes.push({ mesh, local: node.matrixWorld.clone() });
    });
    return kind;
  };

  const drawPieces = () => {
    const lists = new Map<string, THREE.Matrix4[]>();
    for (const one of [...(view?.pieces ?? []), ...(view?.spots ?? [])]) {
      if (one.shape !== undefined && hidden?.has(one.shape)) continue;
      const [{ x, z, rot }] = placedPiece(one.piece, one, one.rot);
      const at = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180);
      const isTop = indoorPiece(one.piece).category === "Roof";
      at.setPosition(x, (view?.height ?? 0) + (isTop ? SOLID_TOP : OVER), z);
      const name = featureName(one.piece);
      const list = lists.get(name);
      if (list) list.push(at);
      else lists.set(name, [at]);
    }
    const before = kinds.size;
    const each = new THREE.Matrix4();
    for (const [name, list] of lists)
      for (const { mesh, local } of kindOf(name, list.length)?.meshes ?? []) {
        for (const [n, at] of list.entries())
          each
            .multiplyMatrices(at, local)
            .toArray(mesh.instanceMatrix.array, n * 16);
        mesh.count = list.length;
        mesh.instanceMatrix.needsUpdate = true;
      }
    for (const [name, { meshes }] of kinds)
      if (!lists.has(name)) for (const { mesh } of meshes) mesh.count = 0;
    if (kinds.size !== before) mirrorAll();
  };

  /** Metal without surroundings to mirror is black. */
  const mirrorAll = () => {
    stopMirrors?.();
    const mirrors = new Set<THREE.MeshStandardMaterial>();
    for (const { meshes } of kinds.values())
      for (const { mesh } of meshes)
        if (
          mesh.material instanceof THREE.MeshStandardMaterial &&
          mesh.material.userData[MIRRORS]
        )
          mirrors.add(mesh.material);
    stopMirrors = handle.reflections?.add([...mirrors]);
  };

  const drawFloor = () => {
    floor.geometry.dispose();
    floor.geometry = new THREE.BufferGeometry();
    if (!view) return;
    const { across, state, shape, dark } = view.grid;
    const colours = GROUND[view.style].map((hex) => new THREE.Color(hex));
    const [places, tints, corners]: number[][] = [[], [], []];
    const isHidden = view.shapes.map((id) => hidden?.has(id));
    /** Of a quarter: 0 for none, or 1 more than its colour. */
    const kindAt = (n: number) => {
      if (isHidden[shape[n]]) return 0;
      if (state[n] === SOLID) return 3;
      if (state[n] !== FLOOR) return 0;
      return dark[n] ? 2 : 1;
    };
    const lay = (kind: number, ...outline: [number, number][]) => {
      const first = places.length / 3;
      const { r, g, b } = colours[kind - 1];
      const height = (view?.height ?? 0) + (kind === 3 ? SOLID_TOP : OVER);
      for (const [x, z] of outline) {
        places.push(x, height, z);
        tints.push(r, g, b);
      }
      for (let k = 2; k < outline.length; k++)
        corners.push(first, first + k, first + k - 1);
    };
    for (let square = 0; square * 4 < state.length; square++) {
      const n = square * 4;
      const all = [0, 1, 2, 3].map((q) => kindAt(n + q));
      if (!all[0] && !all[1] && !all[2] && !all[3]) continue;
      const west = (square % across) * SQUARE;
      const north = Math.floor(square / across) * SQUARE;
      const at: [number, number][] = [
        [west, north],
        [west + SQUARE, north],
        [west + SQUARE, north + SQUARE],
        [west, north + SQUARE],
      ];
      if (all.every((kind) => kind === all[0])) {
        lay(all[0], ...at);
        continue;
      }
      const middle: [number, number] = [west + SQUARE / 2, north + SQUARE / 2];
      for (const [q, kind] of all.entries())
        if (kind) lay(kind, middle, at[q], at[(q + 1) % 4]);
    }
    // The side of the solid, which shows where the author took a bay away.
    const { r: red, g: green, b: blue } = colours[2];
    const foot = view.height + OVER;
    const top = view.height + SOLID_TOP;
    for (const { from, to, piece, side } of baysIn(view)) {
      if (piece !== null || hidden?.has(side.shape)) continue;
      const first = places.length / 3;
      places.push(from.x, foot, from.z, to.x, foot, to.z);
      places.push(to.x, top, to.z, from.x, top, from.z);
      for (let k = 0; k < 4; k++) tints.push(red, green, blue);
      corners.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    const { geometry } = floor;
    const set = (name: string, values: number[]) =>
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, 3));
    set("position", places);
    set("color", tints);
    set(
      "normal",
      places.map((_, n) => (n % 3 === 1 ? 1 : 0)),
    );
    geometry.setIndex(corners);
  };

  let waiting = 0;
  const drawAll = () => {
    cancelAnimationFrame(waiting);
    waiting = 0;
    drawPieces();
    drawFloor();
    handle.render();
  };

  return {
    root,
    draw: (next) => {
      if (next === view) return;
      view = next;
      drawAll();
    },
    setModels: (next, nextLight) => {
      if (next === models && nextLight === light) return;
      const isLitAnew = nextLight !== light;
      models = next;
      light = nextLight;
      for (const [name, { model }] of [...kinds])
        if (isLitAnew || models.get(name) !== model) drop(name);
      drawPieces();
      handle.render();
    },
    hide: (shapes) => {
      if (shapes === hidden) return;
      hidden = shapes;
      if (shapes) drawAll();
      // A drop gives another list right after this, and the old one must not show before it.
      else waiting = requestAnimationFrame(drawAll);
    },
    dispose: () => {
      cancelAnimationFrame(waiting);
      stopMirrors?.();
      for (const name of [...kinds.keys()]) drop(name);
      floor.geometry.dispose();
      floor.material.dispose();
      root.removeFromParent();
    },
  };
}
