/**
 * The models of a map's own features. Their points and triangles are in a file of the
 * cache, because as JSON they can take over 1 GB of memory (issue #6709).
 */

import type {
  UnitModelGroup,
  UnitModelPiece,
  UnitModelResult,
} from "@/content/bindings";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import {
  type CustomFeatures,
  mcReadCustomFeatures,
  type StoredGroup,
  type StoredPiece,
} from "./bindings";
import type { RoomStyle } from "./roomGround";

/** Views of `bytes`, in the layout that `Points` in `custom_features.rs` writes. */
function groupOf(
  { texture, at, vertices, indices }: StoredGroup,
  bytes: ArrayBuffer,
): UnitModelGroup {
  const normals = at + vertices * 12;
  const uvs = normals + vertices * 12;
  const triangles = uvs + vertices * 8;
  const whole = [at / 4, vertices, indices].every(
    (n) => Number.isSafeInteger(n) && n >= 0,
  );
  if (!whole || triangles + indices * 4 > bytes.byteLength)
    throw new Error("the models in the cache are not those of the map");
  return {
    texture,
    positions: new Float32Array(bytes, at, vertices * 3),
    normals: new Float32Array(bytes, normals, vertices * 3),
    uvs: new Float32Array(bytes, uvs, vertices * 2),
    indices: new Uint32Array(bytes, triangles, indices),
  };
}

const pieceOf = (piece: StoredPiece, bytes: ArrayBuffer): UnitModelPiece => ({
  ...piece,
  groups: piece.groups.map((group) => groupOf(group, bytes)),
  children: piece.children.map((child) => pieceOf(child, bytes)),
});

/** The features that a map brings itself, with their models, and with a style in
 *  `pieces` those of indoor maps in it. Models that cannot be loaded are an error, and the
 *  features are there without them. */
export async function readCustomFeatures(
  folder: string,
  pieces?: RoomStyle,
): Promise<CustomFeatures> {
  const { points, models, ...rest } = await mcReadCustomFeatures({
    folder,
    ...(pieces && { pieces }),
  });
  if (!points) return { ...rest, models: {} };
  try {
    const response = await fetch(mapconvThumbUrl(points));
    if (!response.ok) throw new Error("the models are not in the cache");
    const bytes = await response.arrayBuffer();
    const whole = Object.entries(models).map(([object, model]) => [
      object,
      { ...model, root: pieceOf(model.root, bytes) },
    ]);
    return { ...rest, models: Object.fromEntries(whole) };
  } catch (e) {
    return { ...rest, models: {}, errors: [...rest.errors, errorText(e)] };
  }
}

/** The models of the pieces of indoor maps in it, by the names of their features. */
export const pieceModelsOf = (
  custom: CustomFeatures,
): ReadonlyMap<string, UnitModelResult> =>
  new Map(
    custom.features.flatMap(({ name, object }) => {
      const model = object ? custom.models[object] : undefined;
      return model && pieceOfFeature(name) ? [[name, model] as const] : [];
    }),
  );

/** The same of a map's folder, in a style. Fails where none of them can be read. */
export async function readPieceModels(folder: string, style: RoomStyle) {
  const custom = await readCustomFeatures(folder, style);
  const models = pieceModelsOf(custom);
  if (models.size === 0 && custom.errors.length > 0)
    throw new Error(custom.errors[0]);
  return models;
}
