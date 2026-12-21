import type { ResolvedManifest } from "../handmade/manifest";
import {
  type ModelRef,
  type PlacedModel,
  parsePlacedModels,
} from "../placedModels";
import { clampPoint, type Point } from "./locations";

/**
 * The rules for placing, moving and deleting placed models, as pure functions
 * from one manifest to the next. The page passes each result to its change
 * function, which checks it with `parseManifest`. That check cannot catch a bad
 * model, because `parsePlacedModels` drops an entry it cannot read without
 * saying so, so every function here writes only entries it has checked itself.
 */

/** The numbers a placed model has besides its position. */
export type ModelField = "height" | "rotation" | "scale";

/** A key that is the same for two references to the same model. */
export const modelKey = (model: ModelRef): string =>
  "file" in model ? `file:${model.file}` : `game:${model.game}`;

/** What a model is called in the list and on its marker: a file's name without
 * its folder, or a game model's name. */
export function modelLabel(model: ModelRef): string {
  if ("game" in model) return model.game;
  return model.file.split("/").at(-1) ?? model.file;
}

/**
 * Each different model the map uses, in the order they first appear, followed
 * by the models added during this visit that the map does not use yet.
 */
export function modelList(
  manifest: ResolvedManifest,
  added: ModelRef[],
): ModelRef[] {
  const seen = new Set<string>();
  const list: ModelRef[] = [];
  for (const model of [...manifest.models.map((m) => m.model), ...added]) {
    const key = modelKey(model);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(model);
  }
  return list;
}

/**
 * The turn of a marker's tick, in degrees clockwise on the screen. The tick
 * points to the bottom of the map at a rotation of 0, and a positive rotation
 * turns the model anticlockwise seen from above, so at 90 it points right.
 */
export const tickAngle = (rotation = 0): number => -rotation || 0;

/**
 * Stand `model` at `at`, held inside the map. Answers the new entry's index,
 * or undefined when the model is not one a map can name.
 */
export function placeModel(
  manifest: ResolvedManifest,
  model: ModelRef,
  at: Point,
): { manifest: ResolvedManifest; index: number } | undefined {
  const entry: PlacedModel = { model, pos: clampPoint(manifest, at) };
  const checked = parsePlacedModels([entry]);
  if (!checked) return undefined;
  return {
    index: manifest.models.length,
    manifest: { ...manifest, models: [...manifest.models, checked[0]] },
  };
}

const edit = (
  manifest: ResolvedManifest,
  index: number,
  change: (placed: PlacedModel) => PlacedModel,
): ResolvedManifest => {
  if (!manifest.models[index]) return manifest;
  return {
    ...manifest,
    models: manifest.models.map((m, i) => (i === index ? change(m) : m)),
  };
};

/** Move a placed model, keeping it inside the map. */
export function moveModel(
  manifest: ResolvedManifest,
  index: number,
  at: Point,
): ResolvedManifest {
  const pos = clampPoint(manifest, at);
  return edit(manifest, index, (m) => ({ ...m, pos }));
}

/** The value that leaves the key out, so the model takes its default. */
const DEFAULT: Record<ModelField, number | undefined> = {
  height: undefined,
  rotation: 0,
  scale: 1,
};

/**
 * Set one of a placed model's numbers. An undefined value, and a rotation of 0
 * or a scale of 1, leave the key out. A scale of 0 or less, and a value that is
 * not a number, are refused: the manifest comes back as it was.
 */
export function setModelField(
  manifest: ResolvedManifest,
  index: number,
  field: ModelField,
  value: number | undefined,
): ResolvedManifest {
  if (value !== undefined && !Number.isFinite(value)) return manifest;
  if (field === "scale" && value !== undefined && value <= 0) return manifest;
  return edit(manifest, index, (m) => {
    const { [field]: _old, ...rest } = m;
    return value === undefined || value === DEFAULT[field]
      ? rest
      : { ...rest, [field]: value };
  });
}

/** Remove the placed model at `index`. */
export function deleteModel(
  manifest: ResolvedManifest,
  index: number,
): ResolvedManifest {
  if (!manifest.models[index]) return manifest;
  return {
    ...manifest,
    models: manifest.models.filter((_, i) => i !== index),
  };
}
