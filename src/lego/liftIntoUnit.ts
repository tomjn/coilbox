/**
 * Putting a piece lifted from a game into a unit of parts (#3259).
 *
 * The module's meshes are copied into the unit's own geometry sidecar under
 * keys of their own (`moduleForUnit`), before the pieces go in. So the unit
 * owns its geometry the way an imported unit does: removing the module from
 * the inventory takes nothing from it, and the startup sweep keeps the file
 * because the unit's document names it.
 */

import { t } from "@lingui/core/macro";
import { gzipSync } from "fflate";
import { describeError } from "@/i18n/uiError";

import { legoGeometrySave, legoList } from "./bindings";
import { moduleForUnit, withMeshBoxes } from "./liftPiece";
import type { NewMesh } from "./meshGroups";
import { type LegoProject, parseLegoProjectJson } from "./model";
import {
  encodeRawGeometry,
  loadRawGeometry,
  loadRawGeometryIfAny,
  mergeRawGeometry,
  type RawGeometry,
  rawGeometryOf,
  rawMeshFits,
} from "./rawGeometry";

/** The last change to a unit's geometry file, whether it worked or not. */
let lastAdd: Promise<unknown> = Promise.resolve();

/** How many changes to each unit's geometry file have been asked for. */
const changes = new Map<string, number>();

/** How many changes to the unit's geometry file have been asked for so far,
 *  for `clearUnusedMeshes`. */
export function geometryChanges(unitId: string): number {
  return changes.get(unitId) ?? 0;
}

function queued<T>(work: () => Promise<T>): Promise<T> {
  const next = lastAdd.then(work);
  lastAdd = next.catch(() => {});
  return next;
}

/**
 * Run changes to a unit's geometry file one at a time. Each reads the file, adds
 * to it and writes it whole, so two at once would lose the meshes of the first.
 */
function inTurn<T>(unitId: string, add: () => Promise<T>): Promise<T> {
  changes.set(unitId, geometryChanges(unitId) + 1);
  return queued(add);
}

/** The keys of the meshes that the pieces of `projects` name. */
function namedMeshes(projects: LegoProject[]): Set<string> {
  return new Set(
    projects.flatMap((project) =>
      project.pieces.flatMap((piece) => (piece.meshId ? [piece.meshId] : [])),
    ),
  );
}

/**
 * The module as it goes into the unit `unitId`, and the unit's geometry with
 * its meshes in. The geometry is null for a module of parts, which needs none.
 * Throws, saying why, when either sidecar cannot be read or written, and then
 * nothing has changed.
 */
export async function liftIntoUnit(
  unitId: string,
  module: LegoProject,
): Promise<{ module: LegoProject; raw: RawGeometry | null }> {
  const placed = moduleForUnit(module);
  if (placed.keys.size === 0) return { module: placed.module, raw: null };

  const raw = await copyMeshes(unitId, module.id, module.name, placed.keys);
  // The pieces take their boxes from the unit's meshes, which hold the keys
  // they now name. A module lifted before boxes were recorded gets them here.
  return {
    module: raw ? withMeshBoxes(placed.module, raw) : placed.module,
    raw,
  };
}

/**
 * Copy the meshes `keys` names out of the geometry file of `fromId` into the
 * unit `unitId`'s, and return the unit's geometry. Writes nothing when the unit
 * already holds them. A mesh that neither file holds is left out, or with
 * `whole` it is an error and nothing is written.
 */
function copyMeshes(
  unitId: string,
  fromId: string,
  name: string,
  keys: ReadonlyMap<string, string>,
  whole = false,
): Promise<RawGeometry | null> {
  return inTurn(unitId, () => copyMeshesNow(unitId, fromId, name, keys, whole));
}

async function copyMeshesNow(
  unitId: string,
  fromId: string,
  name: string,
  keys: ReadonlyMap<string, string>,
  whole: boolean,
): Promise<RawGeometry | null> {
  // Read off the disk rather than taken from the view, so meshes that only
  // undone pieces still name are kept.
  const [own, from] = await Promise.all([
    loadRawGeometryIfAny(unitId),
    loadRawGeometry(fromId).catch((error: unknown) => {
      const reason = describeError(error);
      throw new Error(t`The meshes of ${name} could not be read: ${reason}`);
    }),
  ]);
  const merged = mergeRawGeometry(own, from, keys);
  if (whole) requireMeshes(merged, keys.values());
  if (own && merged.byId.size === own.byId.size) return own;
  await legoGeometrySave({
    id: unitId,
    bytes: Array.from(gzipSync(encodeRawGeometry(merged))),
  });
  return merged;
}

/**
 * Add new meshes to the geometry file of the unit `unitId`, and return the
 * unit's geometry (#7280). The meshes already in the file stay, so undo has
 * something to go back to, until the unit is next opened
 * (`clearUnusedMeshes`). Throws, saying why, when the file cannot be read or
 * written, and then nothing has changed.
 */
export function addMeshes(
  unitId: string,
  meshes: NewMesh[],
): Promise<RawGeometry> {
  return inTurn(unitId, async () => {
    const raw = meshes.reduce(
      (into, { id, vertices, indices }) =>
        mergeRawGeometry(
          into,
          rawGeometryOf(id, vertices, indices),
          new Map([[id, id]]),
        ),
      await loadRawGeometry(unitId),
    );
    await legoGeometrySave({
      id: unitId,
      bytes: Array.from(gzipSync(encodeRawGeometry(raw))),
    });
    return raw;
  });
}

/**
 * Write the geometry file `toId` holding exactly the meshes `module`'s pieces
 * name, copied out of the geometry file of `fromId` under the keys they already
 * have, so the pieces need no rewriting. `toId` may be `fromId`, which trims a
 * file down in place. A module of parts needs none: null. Throws, saying why,
 * when either file cannot be read or written, or `fromId` lacks a named mesh.
 * Nothing is written then.
 */
async function writeNamedMeshes(
  fromId: string,
  toId: string,
  module: LegoProject,
  where: "unit" | "lifted",
): Promise<RawGeometry | null> {
  const keys = new Map<string, string>();
  for (const piece of module.pieces) {
    if (piece.meshId) keys.set(piece.meshId, piece.meshId);
  }
  if (keys.size === 0) return null;

  const from = await loadRawGeometry(fromId).catch((error: unknown) => {
    const moduleName = module.name;
    const reason = describeError(error);
    throw new Error(
      t`The meshes of ${moduleName} could not be read: ${reason}`,
    );
  });
  const raw = mergeRawGeometry(null, from, keys);
  if (raw.byId.size < keys.size) {
    const moduleName = module.name;
    throw new Error(
      where === "unit"
        ? t`${moduleName} names meshes this unit's geometry file does not hold.`
        : t`${moduleName} names meshes the lifted model's geometry file does not hold.`,
    );
  }
  await legoGeometrySave({
    id: toId,
    bytes: Array.from(gzipSync(encodeRawGeometry(raw))),
  });
  return raw;
}

/**
 * Write the geometry file of a module saved out of the unit `unitId` (#4344).
 * The file is named after the module and holds exactly the meshes its pieces
 * name.
 */
export function saveModuleMeshes(
  unitId: string,
  module: LegoProject,
): Promise<RawGeometry | null> {
  return writeNamedMeshes(unitId, module.id, module, "unit");
}

/**
 * Cut a freshly lifted module's geometry file down to the meshes its pieces
 * name (#4337). The import that lifts a piece writes every mesh of the model
 * under the module's id. Returns what is left, or null for a module with no
 * meshes, which leaves the file as it is.
 */
export function trimLiftedMeshes(
  module: LegoProject,
): Promise<RawGeometry | null> {
  return writeNamedMeshes(module.id, module.id, module, "lifted");
}

/**
 * Give the unit `unitId` the meshes of pieces pasted into it (#4343).
 *
 * The pieces keep the mesh keys they had in the unit `sourceId` they were
 * copied from, so those meshes are copied across under the same keys. Null when
 * there is nothing to copy: the pieces draw no mesh, or they were copied from
 * this unit (or by a build that did not say). The unit's file is still read
 * then, because the builder can show shapes that a clearing has since taken out
 * of it. Throws, saying why, when a file cannot be read or written, or a mesh
 * was cleared out since the pieces were copied. Nothing has changed then.
 */
export async function pasteIntoUnit(
  unitId: string,
  sourceId: string | undefined,
  pasted: LegoProject,
): Promise<RawGeometry | null> {
  const names = namedMeshes([pasted]);
  if (names.size === 0) return null;
  if (!sourceId || sourceId === unitId) {
    // In turn, so it waits for a clearing that is under way.
    return inTurn(unitId, async () => {
      requireMeshes(await loadRawGeometryIfAny(unitId), names);
      return null;
    });
  }
  const keys = new Map([...names].map((name) => [name, name]));
  return copyMeshes(unitId, sourceId, pasted.name, keys, true);
}

/** Throw when `raw` lacks one of the meshes that pasted pieces name. */
function requireMeshes(raw: RawGeometry | null, names: Iterable<string>) {
  for (const name of names) {
    if (raw?.byId.has(name)) continue;
    throw new Error(
      t`The shapes of the copied pieces are not there any more. Copy the pieces again from a unit that has them.`,
    );
  }
}

/**
 * Take the meshes that nothing names any more out of the geometry file of the
 * unit `unitId`, which the builder has just opened (#7302). A split or a merge
 * leaves the old ones behind for undo.
 *
 * The file is the only copy of an imported model, so it is written only when
 * the unit's document on disk can be read whole and the file holds every mesh
 * the unit names. Anything that fails leaves the file as it was, and it is
 * tried again the next time the unit is opened, so nobody is told.
 */
export function clearUnusedMeshes(
  unitId: string,
  {
    since,
    documents,
    held,
    adopt,
  }: {
    /** `geometryChanges` when the unit was opened. A module's meshes are in the
     *  file before its pieces are in the document, so a change asked for since
     *  then means the file is left alone. */
    since: number;
    /** The document in the builder, every step of its history, and the
     *  versions of it still being saved. */
    documents: () => LegoProject[];
    /** The shapes the builder shows. */
    held: () => RawGeometry | null;
    /** Takes the smaller geometry as the unit's own. */
    adopt: (raw: RawGeometry) => void;
  },
): Promise<void> {
  return queued(async () => {
    if (geometryChanges(unitId) !== since) return;
    const names = namedMeshes(documents());
    const shown = held();
    if (!shown || names.size === 0) return;
    if ([...shown.byId.keys()].every((id) => names.has(id))) return;

    const file = await loadRawGeometry(unitId);
    const saved = await savedNames(unitId);
    if (!saved) return;
    for (const name of saved.meshes) names.add(name);
    if (![...names].every((name) => file.byId.has(name))) return;

    const kept = [...file.byId.values()].filter(
      ({ id }) => names.has(id) || saved.strings.has(id),
    );
    if (!kept.every((mesh) => rawMeshFits(file, mesh))) return;
    if (kept.length === file.byId.size) {
      // The builder read the file before an earlier clearing had finished.
      if (shown.byId.size !== file.byId.size) adopt(file);
      return;
    }
    const raw = mergeRawGeometry(
      null,
      file,
      new Map(kept.map(({ id }) => [id, id])),
    );
    await legoGeometrySave({
      id: unitId,
      bytes: Array.from(gzipSync(encodeRawGeometry(raw))),
    });
    adopt(raw);
  }).catch((error: unknown) => {
    console.warn("could not clear out a unit's unused shapes", unitId, error);
  });
}

/**
 * What the unit's document on disk names: the meshes of its pieces, and every
 * string in it, which covers a field a newer coilbox wrote. Null when the
 * document is not there or cannot be read.
 */
async function savedNames(
  unitId: string,
): Promise<{ meshes: Set<string>; strings: Set<string> } | null> {
  const { projects } = await legoList({});
  const json = projects.find((item) => item.id === unitId)?.json;
  const project = json === undefined ? null : parseLegoProjectJson(json);
  if (json === undefined || !project) return null;
  const strings = new Set<string>();
  JSON.parse(json, (key, value: unknown) => {
    strings.add(key);
    if (typeof value === "string") strings.add(value);
    return value;
  });
  return { meshes: namedMeshes([project]), strings };
}
