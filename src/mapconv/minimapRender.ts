/**
 * A map's minimap drawn from the 3D view (issue #6092): the preview's own
 * ground, water, rooms and sun seen from straight above with no perspective, on an
 * offscreen target so the view on screen does not change.
 */

import * as THREE from "three";

import { flipRows, waitForTextures } from "@/hub/assets/renderTop";
import styles from "@/lego/indoor/styles.json";
import { DOOR_WIDTHS, doorPieces, indoorPiece } from "@/lego/indoorPieces";
import {
  createFeaturesLayer,
  type FeatureGround,
  type FeatureHeights,
  type MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { groundHeight } from "@/placement/terrain";
import { type RoomPictures, roomCut } from "./pages/components/roomGroundLayer";
import {
  createRoomPiecesLayer,
  type PieceModels,
  type PieceView,
} from "./pages/components/roomPiecesLayer";
import { groundWithRooms, OVER } from "./roomHeights";

/** The side of every Spring minimap. */
export const MINIMAP_SIDE = 1024;

/** The name the preview gives its water, which the minimap keeps. */
export const WATER_NAME = "map-water";
/** The copies of the map that Map size draws before they are made. */
export const COPIES_NAME = "map-copies";

/** How long a feature model's textures are waited for, as a unit render waits
 *  for its own (`renderTop.ts`). */
const TEXTURE_WAIT_MS = 10_000;

/**
 * A camera straight above the map, framed to its edges, with north at the top.
 * The picture is square whatever the map's shape, so a map that is not square
 * is stretched, as the engine stretches its minimap.
 */
export function minimapCamera(
  planeWidth: number,
  planeDepth: number,
): THREE.OrthographicCamera {
  // Well above any ground: heights are on the same scale as the sides.
  const above = Math.max(planeWidth, planeDepth) * 10;
  const camera = new THREE.OrthographicCamera(
    -planeWidth / 2,
    planeWidth / 2,
    planeDepth / 2,
    -planeDepth / 2,
    0,
    above * 2,
  );
  camera.up.set(0, 0, -1);
  camera.position.set(0, above, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

/**
 * Draw the minimap: the ground, the water where the map has any, the lights,
 * and what is `added`. Everything else in the scene, which is what layers and
 * tools put there, is left out. The scene is put back as it was.
 */
export function renderMinimap(
  handle: MapScene3D,
  added: readonly THREE.Object3D[] = [],
): { width: number; height: number; rgba: Uint8Array } {
  const { scene, renderer, terrain } = handle;
  const target = new THREE.WebGLRenderTarget(MINIMAP_SIDE, MINIMAP_SIDE, {
    samples: 4,
  });
  // three draws into a target in linear colour, which blends the water over the
  // ground differently from the canvas. Marked as an XR target it shades and
  // blends exactly as it does on screen. The format is named because three
  // otherwise gives the multisample buffer an sRGB one, which encodes twice.
  Object.assign(target, { isXRRenderTarget: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;
  target.texture.internalFormat = "RGBA8";

  const shown = scene.children.map((child) => [child, child.visible] as const);
  const { background, fog } = scene;
  const wireframe = terrain?.material.wireframe;
  const previous = renderer.getRenderTarget();
  const mirrorAgain = handle.reflections?.forMinimap();
  try {
    for (const child of scene.children) {
      if (child === terrain || added.includes(child)) child.visible = true;
      else if (child.name === WATER_NAME) {
        child.visible = child.userData.onMap === true;
      } else if (!(child as THREE.Light).isLight) child.visible = false;
    }
    scene.background = new THREE.Color(0x000000);
    scene.fog = null;
    if (terrain) terrain.material.wireframe = false;
    renderer.setRenderTarget(target);
    renderer.render(scene, minimapCamera(handle.planeWidth, handle.planeDepth));
    const rgba = new Uint8Array(MINIMAP_SIDE * MINIMAP_SIDE * 4);
    renderer.readRenderTargetPixels(
      target,
      0,
      0,
      MINIMAP_SIDE,
      MINIMAP_SIDE,
      rgba,
    );
    flipRows(rgba, MINIMAP_SIDE, MINIMAP_SIDE);
    // The picture is opaque. Water leaves its own alpha behind.
    for (let at = 3; at < rgba.length; at += 4) rgba[at] = 255;
    return { width: MINIMAP_SIDE, height: MINIMAP_SIDE, rgba };
  } finally {
    renderer.setRenderTarget(previous);
    mirrorAgain?.();
    for (const [child, visible] of shown) child.visible = visible;
    scene.background = background;
    scene.fog = fog;
    if (terrain && wireframe !== undefined) {
      terrain.material.wireframe = wireframe;
    }
    target.dispose();
  }
}

async function pngBytes(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("the minimap could not be encoded");
  context.putImageData(
    new ImageData(new Uint8ClampedArray(rgba), width, height),
    0,
    0,
  );
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("the minimap could not be encoded");
  return new Uint8Array(await blob.arrayBuffer());
}

/** The rooms of a map with the models of their pieces. */
export interface MinimapRooms {
  view: PieceView;
  models: PieceModels;
  /** Those of the ground, or null for plain floors. They are not freed here. */
  pictures: RoomPictures | null;
  /** Whether what stands on the solid and round metal spots and vents is on it too. */
  withFeatures: boolean;
}

/** The walls, the deck edges and the doors, which show where one can go. */
const withoutProps = (view: PieceView): PieceView => ({
  ...view,
  pieces: view.pieces.filter((one) => one.as !== "roof"),
  spots: [],
});

/** How many pixels a side the smallest minimap has that a player still finds the
 *  doors on. */
const SMALL_SIDE = 256;

/** How far the dark ground of a door goes beyond its stripes, in pixels of that
 *  minimap, and its colour. `room_ground/small.rs` has the same. */
const DOOR_EDGE = 0.75;
const DOOR_GROUND = "#101010";

/** The colour of the stripes. Those of the dim style are too dark on a minimap,
 *  so `styles.rs` and this have a lighter one. */
const stripeColour = (style: PieceView["style"]) =>
  style === "dim" ? "#e8b320" : styles[style].materials.hazard.colour;

/** How far the outer stripes of a door's frame are from its middle, in elmos. */
const stripeOf = (width: number) =>
  Math.max(
    ...indoorPiece(doorPieces(width, "open")[0])
      .parts.filter(({ part }) => part.startsWith("hazard-strip"))
      .map(({ at }) => at[2]),
  );

/**
 * The stripes across the floor before and behind each door, made wide enough for
 * a small minimap. A frame has them in the same colour. The ground under them is
 * dark, or painted arrows in a hall would pass for a door. The state of the door
 * shows between them. The group is in elmos from the north west corner.
 */
function doorStripes(
  { grid, height, style }: PieceView,
  side: number,
): { root: THREE.Group; dispose: () => void } {
  const root = new THREE.Group();
  root.name = "minimap-doors";
  const deep = side / SMALL_SIDE;
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const stripe = new THREE.MeshBasicMaterial({ color: stripeColour(style) });
  const ground = new THREE.MeshBasicMaterial({ color: DOOR_GROUND });
  for (const { from, to, middle, clear, trouble } of grid.doors) {
    if (trouble === "nowhere" || !DOOR_WIDTHS.includes(clear)) continue;
    const long = Math.hypot(to.x - from.x, to.z - from.z);
    const along = { x: (to.x - from.x) / long, z: (to.z - from.z) / long };
    const strip = stripeOf(clear);
    /** Over the floor and under the models. */
    const lay = (
      material: THREE.Material,
      ...[front, wide, over]: [front: number, wide: number, over: number]
    ) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        middle.x - along.z * front,
        height + OVER + over,
        middle.z + along.x * front,
      );
      mesh.rotation.y = Math.atan2(-along.z, along.x);
      mesh.scale.set(clear, 1, wide);
      root.add(mesh);
    };
    lay(ground, 0, 2 * (strip + (1 + DOOR_EDGE) * deep), 0.25);
    const away = strip + deep / 2;
    for (const front of [-away, away]) lay(stripe, front, deep, 0.5);
  }
  return {
    root,
    dispose: () => {
      geometry.dispose();
      stripe.dispose();
      ground.dispose();
      root.removeFromParent();
    },
  };
}

/** The ground that features stand on, with the rooms `lift` over their height. */
function heightsWithRooms(
  { field, minHeight, maxHeight, worldWidth, worldHeight }: FeatureGround,
  view: PieceView,
  lift: number,
): FeatureHeights {
  const landAt = ({ x, z }: { x: number; z: number }) =>
    groundHeight(
      ...([field, x, z, worldWidth, worldHeight] as const),
      ...([minHeight, maxHeight] as const),
    );
  return {
    ...{ worldWidth, worldHeight },
    groundAt: groundWithRooms(view, landAt, lift),
  };
}

/**
 * The minimap as a PNG, with the rooms of the map, and with `features` stood on
 * the ground when given. Null when `current` says the scene went while the
 * models were building.
 */
export async function makeMinimap(
  handle: MapScene3D,
  rooms: MinimapRooms | null,
  features: MapFeatureSet | null,
  current: () => boolean,
): Promise<Uint8Array | null> {
  // Layers of its own, so the rooms and the features are in the picture whether
  // or not the view shows them. They ask for no frames and stay hidden on screen,
  // and the land they take away is gone only while the picture is drawn.
  const quiet: MapScene3D = {
    ...handle,
    render: () => {},
    cutLand: undefined,
  };
  const layers: { root: THREE.Group; dispose: () => void }[] = [];
  const own = <L extends { root: THREE.Group; dispose: () => void }>(
    layer: L,
  ) => {
    layer.root.visible = false;
    layers.push(layer);
    return layer;
  };
  const side = Math.max(handle.planeWidth, handle.planeDepth) / handle.scale;
  // Over all of the land, no hill beside a room covers its walls, and from above
  // their height does not show.
  const lift = side;
  try {
    if (rooms) {
      const layer = own(
        createRoomPiecesLayer({
          handle: quiet,
          worldWidth: handle.planeWidth / handle.scale,
          worldHeight: handle.planeDepth / handle.scale,
          // It would hang on where the camera is.
          shines: false,
        }),
      );
      layer.setPictures(rooms.pictures);
      layer.root.position.y = lift * handle.scale;
      layer.setModels(rooms.models);
      layer.draw(rooms.withFeatures ? rooms.view : withoutProps(rooms.view));
      const doors = own(doorStripes(rooms.view, side));
      doors.root.position.copy(layer.root.position);
      doors.root.scale.copy(layer.root.scale);
      handle.scene.add(doors.root);
    }
    if (features && handle.ground) {
      const ground = rooms
        ? heightsWithRooms(handle.ground, rooms.view, lift)
        : handle.ground;
      await own(createFeaturesLayer(quiet, ground)).draw(features);
    }
    // A layer with no meshes never reads as ready.
    await Promise.all(
      layers
        .filter(({ root }) => root.children.length > 0)
        .map(({ root }) => waitForTextures(root, TEXTURE_WAIT_MS)),
    );
    if (!current()) return null;
    const cut = rooms && roomCut(rooms.view);
    const putLandBack = cut && handle.cutLand?.(cut);
    let made: ReturnType<typeof renderMinimap>;
    try {
      made = renderMinimap(
        handle,
        layers.map(({ root }) => root),
      );
    } finally {
      putLandBack?.();
      cut?.mask.dispose();
    }
    return await pngBytes(made.rgba, made.width, made.height);
  } finally {
    for (const layer of layers) layer.dispose();
  }
}
