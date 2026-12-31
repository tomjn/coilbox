/**
 * The walls, deck edges, doors and roof parts of the rooms on the 3D view of the Compile page
 * (issue #7504), with the floors and the solid tops that they stand on.
 *
 * A map can have thousands of pieces of some 60 kinds, and each change of a room gives another
 * list. So each kind is built once and kept, and a change writes only where its copies are.
 *
 * They stand at the height of the floors, on the ground of `roomGroundLayer.ts`.
 */

import * as THREE from "three";
import type { UnitModelResult } from "@/content/bindings";
import { type BuiltModel, buildModel, MIRRORS } from "@/content/unitModel";
import { featureName, indoorPiece, placedPiece } from "@/lego/indoorPieces";
import type { FeatureLight } from "@/lib/mapFeatures/gameLight";
import type { MapScene3D } from "@/lib/mapScene";
import { UNOWNED_COLOR } from "@/placement/placements";
import type { SpotPiece } from "../../indoorSpots";
import type { MapPoint } from "../../mapDoc";
import { OVER, SOLID_TOP } from "../../roomHeights";
import type { RoomPieces } from "../../roomPieces";
import {
  createRoomGroundLayer,
  type GroundView,
  type RoomPictures,
  roomCut,
} from "./roomGroundLayer";

export interface PieceView
  extends GroundView,
    Pick<RoomPieces, "pieces" | "noBays"> {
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
  /** Draws the ground from these, or plain. The caller frees the last ones after that. */
  setPictures: (pictures: RoomPictures | null) => void;
  /** Hides some shapes, as while one is dragged. `without` is the ground that is there then. */
  hide: (
    shapes: ReadonlySet<string> | null,
    without?: GroundView | null,
  ) => void;
  dispose: () => void;
}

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
  groundAt,
  shines,
}: {
  handle: MapScene3D;
  worldWidth: number;
  worldHeight: number;
  /** The height of the author's own ground. Without it no side goes from the rooms to the land. */
  groundAt?: (at: MapPoint) => number;
  /** Whether the ground reflects the sun, which it does unless this is false. */
  shines?: boolean;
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
  /** The ground without those. */
  let bare: GroundView | null = null;
  const kinds = new Map<string, Kind>();
  let stopMirrors: (() => void) | undefined;

  const ground = createRoomGroundLayer({
    ...{ worldWidth, worldHeight, landAt: groundAt, shines },
    light: handle.groundLight,
  });
  root.add(ground.mesh);
  let putLandBack: (() => void) | undefined;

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

  const drawGround = () => {
    const shown = hidden ? (bare ?? view) : view;
    ground.draw(shown, view);
    const cut = shown && roomCut(shown);
    const release = cut && handle.cutLand?.(cut);
    // The next one first, or all of the land would be there in between.
    putLandBack?.();
    putLandBack = () => {
      release?.();
      cut?.mask.dispose();
    };
  };

  let waiting = 0;
  const drawAll = () => {
    cancelAnimationFrame(waiting);
    waiting = 0;
    drawPieces();
    drawGround();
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
    setPictures: (pictures) => {
      ground.setPictures(pictures);
      handle.render();
    },
    hide: (shapes, without = null) => {
      if (shapes === hidden) return;
      hidden = shapes;
      bare = without;
      if (shapes) drawAll();
      // A drop gives another list right after this, and the old one must not show before it.
      else waiting = requestAnimationFrame(drawAll);
    },
    dispose: () => {
      cancelAnimationFrame(waiting);
      stopMirrors?.();
      for (const name of [...kinds.keys()]) drop(name);
      ground.dispose();
      putLandBack?.();
      root.removeFromParent();
    },
  };
}
