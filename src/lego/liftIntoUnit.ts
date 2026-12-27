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

import { legoGeometrySave } from "./bindings";
import { moduleForUnit, withMeshBoxes } from "./liftPiece";
import type { NewMesh } from "./meshGroups";
import type { LegoProject } from "./model";
import {
  encodeRawGeometry,
  loadRawGeometry,
  loadRawGeometryIfAny,
  mergeRawGeometry,
  type RawGeometry,
  rawGeometryOf,
} from "./rawGeometry";

/** The last change to a unit's geometry file, whether it worked or not. */
let lastAdd: Promise<unknown> = Promise.resolve();

/**
 * Run changes to a unit's geometry file one at a time. Each reads the file, adds
 * to it and writes it whole, so two at once would lose the meshes of the first.
 */
function inTurn<T>(add: () => Promise<T>): Promise<T> {
  const next = lastAdd.then(add);
  lastAdd = next.catch(() => {});
  return next;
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
 * already holds them.
 */
function copyMeshes(
  unitId: string,
  fromId: string,
  name: string,
  keys: ReadonlyMap<string, string>,
): Promise<RawGeometry | null> {
  return inTurn(() => copyMeshesNow(unitId, fromId, name, keys));
}

async function copyMeshesNow(
  unitId: string,
  fromId: string,
  name: string,
  keys: ReadonlyMap<string, string>,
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
 * something to go back to. Throws, saying why, when the file cannot be read or
 * written, and then nothing has changed.
 */
export function addMeshes(
  unitId: string,
  meshes: NewMesh[],
): Promise<RawGeometry> {
  return inTurn(async () => {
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
 * this unit (or by a build that did not say), where the keys already resolve.
 * Throws, saying why, when a file cannot be read or written, and then nothing
 * has changed.
 */
export async function pasteIntoUnit(
  unitId: string,
  sourceId: string | undefined,
  pasted: LegoProject,
): Promise<RawGeometry | null> {
  if (!sourceId || sourceId === unitId) return null;
  const keys = new Map<string, string>();
  for (const piece of pasted.pieces) {
    if (piece.meshId) keys.set(piece.meshId, piece.meshId);
  }
  if (keys.size === 0) return null;
  return copyMeshes(unitId, sourceId, pasted.name, keys);
}
