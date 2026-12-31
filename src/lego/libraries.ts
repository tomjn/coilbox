/**
 * What may go into a unit when there is more than one parts library (#7490).
 *
 * A unit is built from one library, because an s3o names one texture and each
 * library draws its parts from its own. So a compound part, a pasted piece or a
 * swap from another library is kept out, with a reason. Pieces that carry their
 * own mesh and texture belong to no library, and go into a unit of any.
 *
 * A unit with no part and no shape yet is built from a library in name only, so
 * it can still change to another (`rebuiltFrom`).
 */

import { t } from "@lingui/core/macro";

import type { LegoProject } from "./model";
import {
  type LegoLibraries,
  type LoadedPack,
  libraryName,
  libraryOf,
  shippedLibraryName,
} from "./pack";

type FromLibrary = Pick<LegoProject, "packId" | "pieces">;

/** Whether a document has a piece that a library draws. */
export function drawsFromLibrary({ pieces }: FromLibrary): boolean {
  return pieces.some((piece) => piece.partId !== null || !!piece.shape);
}

/**
 * The unit with `pack` as its library. Only for one that `drawsFromLibrary` says
 * draws nothing from the library it has. Its atlas goes, as that is drawn for
 * the other library's parts.
 */
export function rebuiltFrom(pack: LoadedPack, unit: LegoProject): LegoProject {
  const { id, version } = pack.manifest;
  if (unit.packId === id || drawsFromLibrary(unit)) return unit;
  const { atlas: _other, ...rest } = unit;
  return { ...rest, packId: id, packVersion: version };
}

/** The installed library a document is made of, when it is not `pack`. */
function foreignLibrary(pack: LoadedPack, document: FromLibrary) {
  if (!drawsFromLibrary(document)) return undefined;
  return pack.library.others?.find((other) =>
    other.packs.includes(document.packId),
  );
}

/** The shipped library a document is made of, when it is not there. */
function absentLibrary(pack: LoadedPack, document: FromLibrary) {
  const { packId } = document;
  const own =
    pack.manifest.id === packId ||
    pack.library.packs.some(({ id }) => id === packId);
  return own || !drawsFromLibrary(document)
    ? undefined
    : shippedLibraryName(packId);
}

/**
 * Why a compound part or a pasted piece cannot go into a unit built from
 * `pack`, or null when it can. One made of a pack that is not installed can,
 * and its pieces are then reported as missing, unless that pack is a library
 * that ships with coilbox. Its pieces would be the missing ones for good.
 */
export function libraryRefusal(
  pack: LoadedPack,
  incoming: FromLibrary,
): string | null {
  const theirs =
    foreignLibrary(pack, incoming)?.name ?? absentLibrary(pack, incoming);
  return theirs ? oneLibrary(theirs, libraryName(pack)) : null;
}

/**
 * Why the weapon and build arm buttons add nothing to a unit built from `pack`,
 * or null when they can. They use the first library's parts only.
 */
export function builtInRefusal(pack: LoadedPack): string | null {
  const { later, others } = pack.library;
  const first = others?.[0];
  return later && first ? oneLibrary(first.name, libraryName(pack)) : null;
}

function oneLibrary(theirs: string, ours: string): string {
  return t`It is made of parts from ${theirs}, and this unit is built from ${ours}. A unit takes parts from one library.`;
}

/**
 * Why a unit built from `pack`, or one of its pieces, cannot be rerolled, or
 * null when it can. The generator knows the first library's parts only.
 */
export function rerollLibraryRefusal(pack: LoadedPack): string | null {
  if (!pack.library.later) return null;
  const ours = libraryName(pack);
  return t`Reroll does not work on a unit built from ${ours}.`;
}

/**
 * Whether a saved compound part is listed with `pack`. One made of a pack that
 * is not installed stays in the first library's list, where it always was.
 */
export function listedWith(pack: LoadedPack, module: FromLibrary): boolean {
  if (foreignLibrary(pack, module)) return false;
  return (
    !pack.library.later ||
    !drawsFromLibrary(module) ||
    pack.library.packs.some(({ id }) => id === module.packId)
  );
}

/**
 * The library a loaded compound part is listed with, when that is not the one
 * on screen, so a page can say where it went.
 */
export function listedElsewhere(
  libraries: LegoLibraries | null,
  shown: LoadedPack | null,
  module: FromLibrary,
): string | null {
  if (!libraries || !shown || listedWith(shown, module)) return null;
  const home = libraries.all.find((pack) => listedWith(pack, module));
  return home ? libraryName(home) : null;
}

/** The words for `listedElsewhere`. */
export function listedInWords(library: string): string {
  return t`It is made of parts from ${library}, so it is in the list of that library.`;
}

/**
 * Every module there is, for a check that a loaded one clashes with none.
 * `shown` is the list on screen, which leaves out the ones for units built from
 * another library.
 */
export function everyModule(
  shown: readonly LegoProject[],
  saved: readonly LegoProject[],
): LegoProject[] {
  const ids = new Set(shown.map((module) => module.id));
  return [...shown, ...saved.filter((module) => !ids.has(module.id))];
}

type PartIds = ReadonlySet<string>;

/**
 * The part ids a document can name: those of one library, or a way to look them
 * up for a document that has yet to be read, by the library it says it was made
 * of.
 */
export type KnownParts =
  | PartIds
  | ((document: Pick<LegoProject, "packId">) => PartIds);

/** `KnownParts` over what is installed. No libraries know no parts. */
export function knownPartsIn(libraries: LegoLibraries | null): KnownParts {
  return ({ packId }) =>
    new Set(libraries ? libraryOf(libraries, packId).byId.keys() : []);
}

/** The names of a document's pieces whose part is not known. */
export function piecesMissingParts(
  document: FromLibrary,
  known: KnownParts,
): string[] {
  const ids = typeof known === "function" ? known(document) : known;
  return document.pieces
    .filter((piece) => piece.partId !== null && !ids.has(piece.partId))
    .map((piece) => piece.name);
}
