/**
 * A map's minimap drawn from the 3D view (issue #6092): the preview's own
 * ground, water and sun seen from straight above with no perspective, on an
 * offscreen target so the view on screen does not change.
 */

import * as THREE from "three";

import { flipRows } from "@/hub/assets/renderTop";
import { readyToCapture } from "@/lego/thumbnail";
import {
  createFeaturesLayer,
  type MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import type { MapScene3D } from "@/lib/mapScene";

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
 * and `features` when given. Everything else in the scene, which is what layers
 * and tools put there, is left out. The scene is put back as it was.
 */
export function renderMinimap(
  handle: MapScene3D,
  features?: THREE.Object3D,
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
  try {
    for (const child of scene.children) {
      if (child === terrain || child === features) child.visible = true;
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

/**
 * The minimap as a PNG, with `features` stood on the ground when given. Null
 * when `current` says the scene went while the feature models were building.
 */
export async function makeMinimap(
  handle: MapScene3D,
  features: MapFeatureSet | null,
  current: () => boolean,
): Promise<Uint8Array | null> {
  // Its own layer, so the features are in the picture whether or not the view
  // shows them. It asks for no frames and stays hidden on screen.
  const layer =
    features && handle.ground
      ? createFeaturesLayer({ ...handle, render: () => {} }, handle.ground)
      : null;
  if (layer) layer.root.visible = false;
  try {
    if (layer && features) {
      await layer.draw(features);
      const until = performance.now() + TEXTURE_WAIT_MS;
      while (
        layer.root.children.length > 0 &&
        !readyToCapture(layer.root) &&
        performance.now() < until
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    if (!current()) return null;
    const { rgba, width, height } = renderMinimap(handle, layer?.root);
    return await pngBytes(rgba, width, height);
  } finally {
    layer?.dispose();
  }
}
