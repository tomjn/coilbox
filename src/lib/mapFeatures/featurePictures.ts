/**
 * A small picture of each feature type's model, for the scenario editor's
 * feature picker (issue #5842).
 *
 * A game can define hundreds of features, so the picker asks only for the rows
 * on screen, and the asks that arrive together are read in one go, because each
 * read mounts the game's archive. A picture is drawn once a session through one
 * kept renderer and handed back as a PNG data URL, so scrolling back up costs
 * nothing, and no row holds a 3D view of its own.
 */

import * as THREE from "three";
import type { UnitModelResult } from "@/content/bindings";
import { buildModel, prepareTextureAtlas } from "@/content/unitModel";
import { addStandardLights } from "@/lego/geometry";
import { thumbnailCamera } from "@/lego/thumbnail";
import { borrowRenderer, returnRenderer } from "@/lib/keptRenderer";
import { springTextureFailed, teamColourPending } from "@/lib/springTexture";
import { onTextureArrived } from "@/lib/textureArrival";
import { UNOWNED_COLOR } from "@/placement/placements";
import { readModels } from "./useMapFeatureSet";

/** The kept renderers these pictures are drawn on. */
const PICTURES = "feature-pictures";

/** The picture's side in pixels: twice the 36 pixel square it is shown in, for
 *  a high density screen. */
export const FEATURE_PICTURE_PIXELS = 72;

/** Where the models are read from. */
export interface FeatureModelSource {
  enginePath: string;
  dataDir: string;
  gameArchive: string;
  /** The map's archive file, for a model only the map ships. */
  mapArchive?: string;
}

/** Pictures asked for, by source and model, whether drawn or still coming.
 *  Null is a model the archives do not hold or that would not draw. A read that
 *  failed is not kept. */
const pictures = new Map<string, Promise<string | null>>();

/** Asks waiting for the batch they will be read in, by source. */
const waiting = new Map<
  string,
  {
    source: FeatureModelSource;
    asks: Map<string, (url: string | null) => void>;
  }
>();

function sourceKey(source: FeatureModelSource): string {
  return [
    source.enginePath,
    source.dataDir,
    source.gameArchive,
    source.mapArchive ?? "",
  ].join("\u0000");
}

/** Whether every texture the object draws with has arrived or given up. */
function texturesSettled(object: THREE.Object3D): boolean {
  let settled = true;
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const materials = Array.isArray(node.material)
      ? node.material
      : [node.material];
    for (const material of materials) {
      if (teamColourPending(material)) settled = false;
      const map = (material as THREE.MeshStandardMaterial).map;
      if (!map || springTextureFailed(map)) continue;
      if (!(map.image as { width?: number } | undefined)?.width)
        settled = false;
    }
  });
  return settled;
}

/** Resolves once the object's textures have settled, so a picture is not of a
 *  black model. Every texture either arrives or gives up, and both say so. */
function whenTexturesSettled(object: THREE.Object3D): Promise<void> {
  if (texturesSettled(object)) return Promise.resolve();
  return new Promise((done) => {
    const stop = onTextureArrived(() => {
      if (!texturesSettled(object)) return;
      stop();
      done();
    });
  });
}

/** A camera a little above the front of a model, which fills a picture twice as wide as high. */
function frontCamera(object: THREE.Object3D): THREE.PerspectiveCamera {
  const camera = thumbnailCamera(object, [0.15, 0.35, 1]);
  camera.aspect = 2;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const { min, max } = new THREE.Box3().setFromObject(object);
  let reach = 0;
  for (const x of [min.x, max.x])
    for (const y of [min.y, max.y])
      for (const z of [min.z, max.z]) {
        const at = new THREE.Vector3(x, y, z).project(camera);
        reach = Math.max(reach, Math.abs(at.x), Math.abs(at.y));
      }
  if (reach > 0) camera.zoom = 1 / reach;
  camera.updateProjectionMatrix();
  return camera;
}

/** Draw one model to a data URL. */
async function drawPicture(
  model: UnitModelResult,
  /** From the front, and as wide as a bay of a wall. */
  isFront = false,
): Promise<string | null> {
  if (!model.root) return null;
  const atlas = await prepareTextureAtlas(model);
  const colour = new THREE.Color().setRGB(
    UNOWNED_COLOR[0],
    UNOWNED_COLOR[1],
    UNOWNED_COLOR[2],
    THREE.SRGBColorSpace,
  );
  const built = buildModel(model, colour, { merge: true, atlas });
  try {
    await whenTexturesSettled(built.object);
    const renderer = borrowRenderer(
      PICTURES,
      () => new THREE.WebGLRenderer({ antialias: true, alpha: true }),
    );
    try {
      renderer.setPixelRatio(1);
      const width = FEATURE_PICTURE_PIXELS * (isFront ? 2 : 1);
      renderer.setSize(width, FEATURE_PICTURE_PIXELS, false);
      renderer.setClearColor(0x000000, 0);
      const scene = new THREE.Scene();
      addStandardLights(scene);
      scene.add(built.object);
      const camera = isFront
        ? frontCamera(built.object)
        : thumbnailCamera(built.object);
      renderer.render(scene, camera);
      // Read in the same task as the draw, before the buffer is discarded.
      return renderer.domElement.toDataURL("image/png");
    } finally {
      returnRenderer(PICTURES, renderer);
    }
  } finally {
    built.dispose();
  }
}

const drawnModels = new WeakMap<UnitModelResult, Promise<string | null>>();

/** The picture of a model already read, such as one a map project carries. */
export function modelPicture(model: UnitModelResult): Promise<string | null> {
  let picture = drawnModels.get(model);
  if (!picture) {
    picture = drawPicture(model).catch(() => null);
    drawnModels.set(model, picture);
  }
  return picture;
}

const drawnFronts = new WeakMap<UnitModelResult, Promise<string | null>>();

/** The same from the front and a little above, for a piece of a wall, whose back is in solid. */
export function frontPicture(model: UnitModelResult): Promise<string | null> {
  let picture = drawnFronts.get(model);
  if (!picture) {
    picture = drawPicture(model, true).catch(() => null);
    drawnFronts.set(model, picture);
  }
  return picture;
}

/** Read every waiting model of one source in one go, then draw each. */
async function flush(key: string): Promise<void> {
  const batch = waiting.get(key);
  waiting.delete(key);
  if (!batch) return;
  const { source, asks } = batch;
  const objects = [...asks.keys()];
  let models: Map<string, UnitModelResult | null>;
  try {
    models = await readModels(
      source.enginePath,
      source.dataDir,
      source.gameArchive,
      source.mapArchive,
      objects,
    );
  } catch {
    // Forgotten, so the next ask for one of them reads again.
    for (const object of objects) pictures.delete(`${key}\u0000${object}`);
    models = new Map();
  }
  for (const object of objects) {
    const model = models.get(object);
    const answer = asks.get(object);
    if (!answer) continue;
    try {
      answer(model ? await drawPicture(model) : null);
    } catch {
      answer(null);
    }
  }
}

/**
 * The picture of the model `object` names, read from `source`. Asks made in the
 * same task are read together.
 */
export function featurePicture(
  source: FeatureModelSource,
  object: string,
): Promise<string | null> {
  const key = sourceKey(source);
  const known = pictures.get(`${key}\u0000${object}`);
  if (known) return known;
  const picture = new Promise<string | null>((answer) => {
    let batch = waiting.get(key);
    if (!batch) {
      batch = { source, asks: new Map() };
      waiting.set(key, batch);
      queueMicrotask(() => void flush(key));
    }
    batch.asks.set(object, answer);
  });
  pictures.set(`${key}\u0000${object}`, picture);
  return picture;
}
