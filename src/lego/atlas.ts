/**
 * Which atlas a unit samples, and where that atlas's texture lives.
 *
 * An s3o names a single texture and every piece in the model uses it, so a unit
 * is bound to exactly one atlas. Choosing one is a per-unit decision and never a
 * per-piece one, and this is the whole of that decision: pure, so it can be
 * tested without a renderer, a pack on disk or a Tauri command.
 *
 * The atlases available are those of the unit's parts library: the base parts
 * pack's own, plus one for every atlas pack installed for it (see `pack.ts`). An atlas pack redraws the sheet the parts are
 * already mapped into and brings no parts of its own, so every part is available
 * in every atlas and switching a unit between them can never leave a piece with
 * nowhere to sample from.
 */

import {
  legoExtraPackUrl,
  legoPackUrl,
  legoShippedPackUrl,
} from "../lib/assetUrl";
import type { AtlasRef } from "./bindings";
import type { LegoProject } from "./model";
import type { LoadedPack } from "./pack";

/** Where a pack is: the first library, a player's pack or a shipped one. */
export type PackPlace =
  /** A null folder is the first library, and any other is a player's pack. */
  | { folder: string | null; shipped?: undefined }
  /** The pack is one of those that ship with coilbox. */
  | { folder: string; shipped: true };

/** A file of a pack, and where that pack is. */
export type PackFile = PackPlace & { name: string };

/** Where a file of a pack is served from. */
export function packFileUrl(file: PackFile): string {
  if (file.folder === null) return legoPackUrl(file.name);
  return file.shipped
    ? legoShippedPackUrl(file.folder, file.name)
    : legoExtraPackUrl(file.folder, file.name);
}

/** The same file as a command takes it, to be written as `writeAs`. */
export function packFileRef(file: PackFile, writeAs: string): AtlasRef {
  return file.shipped
    ? { name: file.name, pack: file.folder, shipped: true, writeAs }
    : { name: file.name, pack: file.folder, writeAs };
}

/**
 * An atlas a unit can sample.
 *
 * Identified by its texture's file name, because an export derives from that
 * both what the s3o names and what lands in `unittextures/` (see
 * `exportTextureName`), and therefore what a unit is really bound to. A pack id
 * would not do: two atlases with the same file name could not coexist in one
 * game folder whatever their packs are called.
 */
export interface LegoAtlas {
  /** The texture file name, as the s3o names it. */
  tex1: string;
  /** Which pack ships it, for the picker to name it by. */
  packId: string;
  /** The texture itself, and which pack's folder holds it. */
  file: PackFile;
  /** The second texture: red is glow, green is metal, blue is roughness. */
  tex2?: PackFile;
  /** The normal map, which is that of the library for every atlas in it. */
  normal?: PackFile;
}

/**
 * The prefix on every texture an export writes.
 *
 * A pack's file name is only unique among packs: the base pack calls its atlas
 * `atlas.png`, which is a name a game could plausibly already have in
 * `unittextures/`. The prefix is what keeps an export off a file the game owns,
 * and it says who put the file there.
 */
const EXPORT_TEXTURE_PREFIX = "coilbox_";

/**
 * The file name an atlas is written as, which is also what the s3o names.
 *
 * Taken from the atlas's own name and nothing else, so units sharing an atlas
 * still share the one copy, and a unit whose atlas is not installed still names
 * the file that atlas would be written as.
 */
export function exportTextureName(texture: string): string {
  return `${EXPORT_TEXTURE_PREFIX}${texture}`;
}

/** What an export of a unit that samples an atlas names, and what it copies. */
export interface AtlasTextures {
  texture1: string;
  /** Absent when the atlas has none, and the model then names none. */
  texture2?: string;
  /** The normal map, which only the unit's definition can name. */
  normal?: string;
  atlas: AtlasRef | null;
  /** The files beside the atlas. Absent when there are none. */
  also?: AtlasRef[];
}

/**
 * The textures of a unit's own atlas as an export writes them. One that is not
 * installed is only named, and whether it has more files is not known.
 *
 * `takes` leaves out the files beside the atlas that it answers false for.
 */
export function atlasTextures(
  { texture, installed }: Pick<UnitAtlas, "texture" | "installed">,
  takes: (file: PackFile) => boolean = () => true,
): AtlasTextures {
  const texture1 = exportTextureName(texture);
  if (!installed) return { texture1, atlas: null };
  const beside = (file: PackFile | undefined) =>
    file && takes(file)
      ? packFileRef(file, exportTextureName(file.name))
      : undefined;
  const tex2 = beside(installed.tex2);
  const normal = beside(installed.normal);
  const also = [tex2, normal].filter((ref) => ref !== undefined);
  return {
    texture1,
    ...(tex2 ? { texture2: tex2.writeAs } : {}),
    ...(normal ? { normal: normal.writeAs } : {}),
    atlas: packFileRef(installed.file, texture1),
    ...(also.length > 0 ? { also } : {}),
  };
}

/** Where an atlas's texture is served from. */
export function atlasUrl(atlas: LegoAtlas): string {
  return packFileUrl(atlas.file);
}

/** The base pack's atlas, which is what a parts browser draws with. */
export function baseAtlas(pack: LoadedPack): LegoAtlas {
  return pack.library.atlases[0];
}

/** What a unit samples, and what to draw it with when that is not installed. */
export interface UnitAtlas {
  /** What the s3o names: the unit's own atlas, installed or not. */
  texture: string;
  /** The installed atlas holding that file, or null when there is none. */
  installed: LegoAtlas | null;
  /** What to draw with, which is the base atlas when the unit's is missing. */
  drawWith: LegoAtlas;
}

/**
 * The atlas a unit samples. `atlases` is the library's, base pack first.
 *
 * A unit with no atlas of its own is a unit built before atlas packs existed,
 * and samples the base pack's. A unit naming one that is not installed keeps
 * naming it, so installing the pack later puts the unit right on its own.
 */
export function unitAtlas(
  project: LegoProject,
  atlases: LegoAtlas[],
): UnitAtlas {
  const base = atlases[0];
  if (!project.atlas) {
    return { texture: base.tex1, installed: base, drawWith: base };
  }
  const found = atlases.find((atlas) => atlas.tex1 === project.atlas) ?? null;
  return { texture: project.atlas, installed: found, drawWith: found ?? base };
}
