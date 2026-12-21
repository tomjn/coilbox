import { gltfSiblings } from "./gltf";
import type { ResolvedManifest } from "./manifest";

/** The text of a file in a map folder, or undefined when it cannot be read. */
export type ReadMapFile = (file: string) => Promise<string | undefined>;

/** A `.gltf` model `map.json` places, and the files it names beside itself. */
export interface GltfModel {
  /** Where it is in `models`. */
  index: number;
  file: string;
  siblings: { path: string; outside: boolean }[];
}

/**
 * Each `.gltf` model `map.json` places from a file, with the files it names.
 * A model that cannot be read is left out, so each caller decides what a
 * missing model means.
 */
export async function gltfModels(
  manifest: ResolvedManifest,
  read: ReadMapFile,
): Promise<GltfModel[]> {
  const out: GltfModel[] = [];
  for (const [index, placed] of manifest.models.entries()) {
    if (!("file" in placed.model)) continue;
    const { file } = placed.model;
    if (!/\.gltf$/i.test(file)) continue;
    const text = await read(file);
    if (text === undefined) continue;
    out.push({ index, file, siblings: gltfSiblings(text, file) });
  }
  return out;
}

/**
 * The files an export of a map carries besides `map.json`: the ones the
 * manifest names, and the files each `.gltf` model names beside itself. A
 * name the folder does not hold is left out, because the reader reports it
 * and one missing texture should not stop an export. A file the map no longer
 * uses is left out too.
 */
export async function mapExportNames(
  manifest: ResolvedManifest,
  files: readonly string[],
  read: ReadMapFile,
): Promise<string[]> {
  const { picture, provinces, heightmap, surround } = manifest.files;
  const named = [picture, provinces, heightmap];
  if (surround) named.push(surround.picture, surround.heightmap);
  for (const location of [...manifest.provinces, ...manifest.locations]) {
    named.push(location.scenario);
  }
  for (const placed of manifest.models) {
    if ("file" in placed.model) named.push(placed.model.file);
  }
  for (const model of await gltfModels(manifest, read)) {
    for (const { path, outside } of model.siblings) {
      if (!outside) named.push(path);
    }
  }
  const held = new Set(files);
  return [
    ...new Set(
      named.filter((f): f is string => f !== undefined && held.has(f)),
    ),
  ];
}
