/**
 * Changes to the ground materials of a map (issue #7358): the small pictures that repeat over
 * its ground. Each answers a whole document, so that each is one step for undo.
 *
 * The list has only what the map uses and what the author added or changed. One of coilbox's
 * own that is neither leaves it again.
 */

import type { GroundMaterials, MaterialKind } from "./bindings";
import type { Detail, MapDoc, Material } from "./mapDoc";
import { materialName } from "./materialText";
import { normalRot } from "./symmetry";

/** Elmos that a new material's picture covers. One of coilbox's own has a pixel for each. */
export const MATERIAL_SIZE = 512;

/** Coilbox's own, in the order they are shown, each with its kind of ground detail. */
const BUILT_IN: Record<MaterialKind, Detail> = {
  grass: "ground",
  dryGrass: "ground",
  soil: "pebbles",
  sand: "shore",
  rock: "rock",
  snow: "ground",
  seabed: "shore",
  metal: "rock",
};
export const MATERIAL_KINDS = Object.keys(BUILT_IN) as MaterialKind[];

export const isMaterialKind = (id: string): id is MaterialKind =>
  Object.hasOwn(BUILT_IN, id);

/** One of coilbox's own as it is at first. `picture` is the project's copy. */
export const builtInMaterial = (
  kind: MaterialKind,
  picture: string,
): Material => ({
  ...{ id: kind, builtIn: kind, picture },
  ...{ tileSize: MATERIAL_SIZE, angle: 0, detail: BUILT_IN[kind] },
});

export const addedMaterial = (name: string, picture: string): Material => ({
  ...{ id: crypto.randomUUID(), name, picture },
  ...{ tileSize: MATERIAL_SIZE, angle: 0, detail: "ground" },
});

export const materialsOf = (doc: MapDoc): Material[] =>
  doc.materials?.list ?? [];

/** The material that covers the author's ground. */
export const coverOf = (doc: MapDoc): Material | undefined =>
  materialsOf(doc).find(({ id }) => id === doc.materials?.cover);

/** The materials that show on the map. */
export function usedMaterials(doc: MapDoc): Material[] {
  const cover = coverOf(doc);
  return cover ? [cover] : [];
}

/** Whether it is one of coilbox's own that the author changed nothing about. */
function isAsAtFirst(material: Material): boolean {
  if (!isMaterialKind(material.id)) return false;
  const first = builtInMaterial(material.id, material.picture);
  const keys = new Set([...Object.keys(first), ...Object.keys(material)]);
  return [...keys].every((key) => first[key] === material[key]);
}

/** The document with another list and another cover. */
function withMaterials(
  doc: MapDoc,
  list: Material[],
  cover: string | undefined,
): MapDoc {
  const { materials, ...rest } = doc;
  const { cover: _, ...unknown } = materials ?? {};
  const next = {
    ...rest,
    materials: { ...unknown, list, ...(cover !== undefined && { cover }) },
  } as MapDoc;
  const used = new Set(usedMaterials(next).map(({ id }) => id));
  const kept = list.filter((one) => used.has(one.id) || !isAsAtFirst(one));
  if (kept.length === 0) return rest as MapDoc;
  return {
    ...next,
    materials: { ...unknown, list: kept, ...(coverOf(next) && { cover }) },
  } as MapDoc;
}

/** The list with a material in it once: over the one with its id, or at the end. */
const listWith = (doc: MapDoc, material: Material): Material[] => {
  const list = materialsOf(doc);
  return list.some(({ id }) => id === material.id)
    ? list.map((one) => (one.id === material.id ? material : one))
    : [...list, material];
};

/** Puts a new material in the list. */
export const addMaterial = (doc: MapDoc, material: Material): MapDoc =>
  withMaterials(doc, listWith(doc, material), doc.materials?.cover);

/** Covers the author's ground with a material, or with none. */
export const coverWith = (doc: MapDoc, material: Material | null): MapDoc =>
  withMaterials(
    doc,
    material ? listWith(doc, material) : materialsOf(doc),
    material?.id,
  );

export type MaterialChange = Partial<
  Pick<Material, "tileSize" | "angle" | "detail">
>;

/** Changes a material, which need not be in the list yet. */
export function changeMaterial(
  doc: MapDoc,
  material: Material,
  change: MaterialChange,
): MapDoc {
  const next = { ...material, ...change };
  return addMaterial(doc, { ...next, angle: normalRot(next.angle) });
}

/** Takes a material out of the list. Wherever the map uses it, `instead` takes its place. */
export function removeMaterial(
  doc: MapDoc,
  id: string,
  instead: Material | null = null,
): MapDoc {
  const list = instead ? listWith(doc, instead) : materialsOf(doc);
  const cover = doc.materials?.cover;
  return withMaterials(
    doc,
    list.filter((one) => one.id !== id),
    cover === id ? instead?.id : cover,
  );
}

/** What Compile and the tile cutter are given, or undefined for a map that none covers. */
export function groundMaterials(
  doc: MapDoc,
  folder: string,
): GroundMaterials | undefined {
  const cover = coverOf(doc);
  if (!folder || !cover) return undefined;
  return {
    folder,
    list: usedMaterials(doc).map((material) => {
      const { id, picture, tileSize, angle } = material;
      return { id, name: materialName(material), picture, tileSize, angle };
    }),
    cover: cover.id,
  };
}
