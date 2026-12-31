/**
 * Loads the unit builder's parts packs and hands out three.js geometry for
 * individual parts.
 *
 * A library is one base pack with any number of extension packs, merged into
 * one `LoadedPack`. Every parts pack in it samples the base pack's atlas,
 * because an s3o names one texture and every piece in the model uses it, so
 * parts from different packs of a library mix freely inside one unit. An
 * extension pack that brings its own atlas is not loaded, and says so.
 *
 * There can be several libraries, each with an atlas of its own (#7490). A unit
 * is built from one, which `packId` in its document names. The first is the one
 * units were built from before there was a second.
 *
 * An atlas pack is the other axis: it brings a texture and no parts, redrawing
 * the same sheet the base pack's UVs already point into. That is what makes
 * several atlases possible without ever letting one unit need two of them: the
 * parts library stays one library, and a unit picks which of the installed
 * atlases it samples.
 *
 * Packs are fetched once and cached for the session. `pack.json` is the
 * searchable index, so filtering never touches the geometry blob, and the
 * picker can render as soon as the manifests arrive.
 *
 * Format: docs/reference/lego-parts-pack.md.
 */

import { plural, t } from "@lingui/core/macro";
import { gunzipSync } from "fflate";
import * as THREE from "three";
import { describeError } from "@/i18n/uiError";

import {
  type LegoAtlas,
  type PackFile,
  type PackPlace,
  packFileUrl,
  unitAtlas,
} from "./atlas";
import { legoPacks } from "./bindings";
import {
  type LegoConnector,
  readPartConnectors,
  resolveConnections,
} from "./connectors";
import type { LegoProject } from "./model";
import { type Problem, problem } from "./problems";
import {
  isKnownShapeKind,
  type ShapeRoundPanel,
  type ShapeSwatch,
  setShapeRoundPanels,
  setShapeSwatches,
} from "./shapes";

const BLOB_MAGIC = "CBLEGO\0\0";
const SUPPORTED_SCHEMA = 1;
const SUPPORTED_BLOB_VERSION = 1;
/** x, y, z, nx, ny, nz, u, v as float32. Deliberately the s3o vertex record. */
const FLOATS_PER_VERTEX = 8;

export interface LegoPartInfo {
  id: string;
  /**
   * Which pack the part came from. Filled in when a pack is loaded rather than
   * written in `pack.json`, since a pack cannot name itself per part.
   */
  packId: string;
  /**
   * Shared by parts that use the same geometry, which is often but not always
   * a colourway family: some parts share a shapeId incidentally, through the
   * mesh rather than through any relationship worth browsing by. A shape's
   * colourways are found by `shapeGroups` in `partOrder.ts`, which starts from
   * it.
   */
  shapeId: string;
  name: string;
  category: string;
  colourway: string;
  shape: string;
  material: string;
  tags: string[];
  vFirst: number;
  vCount: number;
  iFirst: number;
  iCount: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  uvBox: { min: [number, number]; max: [number, number] };
  pivot: [number, number, number];
  sourceNames: string[];
  aliasCount: number;
  /** Faces the original model never unwrapped, absent when there are none. */
  uvIncomplete?: number;
  /**
   * Where this part can be joined, when the pack states it. Absent means the
   * connectors are derived from `bbox`. Present means exactly this list, so an
   * empty one is a part nothing joins to. Checked when packs are merged.
   */
  connectors?: LegoConnector[];
}

export interface LegoPackManifest {
  schemaVersion: number;
  id: string;
  /** What the library is called on screen. Without one it is called by its id. */
  name?: string;
  version: string;
  licence: string;
  atlas: { width: number; height: number };
  /** `normal` is for a base pack only. Its atlas packs use the same one. */
  textures: { tex1: string; tex2?: string; normal?: string };
  /**
   * The base pack this one adds parts to, by id. Only extension packs have it.
   * An extension pack uses its base pack's atlas rather than bringing one of
   * its own, which is what lets its parts sit in the same unit as the base
   * pack's.
   */
  extends?: string;
  /**
   * The pack's step size: the spacing its parts are built on, in the same
   * units as `bbox`. Optional, and a positive number when present. See
   * `partUnit` for what a pack without one gets.
   */
  unit?: number;
  /**
   * How big a new generated shape is, in the same units as `bbox`: the side of
   * the cube that a new cylinder fills. Optional, and 1 without one. See
   * `packShapes`.
   */
  shapeSize?: number;
  /**
   * The plain rectangles of the atlas a generated shape tiles, one per
   * colourway (#3326). Optional. Only the base pack's count, because an
   * extension pack and an atlas pack use its atlas, and a base pack with none
   * offers no shapes. See `readSwatches`.
   */
  swatches?: ShapeSwatch[];
  /**
   * The round panels of the atlas a shape with round ends can show on them,
   * one per colourway, matched to a swatch by id (#4398). Optional, and only
   * the base pack's count, as with `swatches`. See `readRoundPanels`.
   */
  roundPanels?: ShapeRoundPanel[];
  geometry: {
    file: string;
    encoding: string;
    bytes: number;
    vertexStride: number;
  };
  categories: { id: string; label: string }[];
  /**
   * The colourways, for a pack whose categories say what a part is rather than
   * what colour it has. Without it the categories are the colourways. See
   * `packColourways`.
   */
  colourways?: { id: string; label: string }[];
  parts: LegoPartInfo[];
}

/**
 * A manifest as `pack.json` holds it. An extension pack leaves out the atlas
 * and the textures, because it uses its base pack's, so those two are only
 * present once inheritance has been applied.
 */
export type RawPackManifest = Omit<LegoPackManifest, "atlas" | "textures"> &
  Partial<Pick<LegoPackManifest, "atlas" | "textures">>;

/**
 * An atlas pack's manifest as `pack.json` holds it: `reskins`, an atlas and a
 * texture, and nothing else. `parts` and `geometry` are typed here only so a
 * pack that brings them can be told it cannot.
 */
export interface RawAtlasManifest {
  schemaVersion: number;
  id: string;
  version: string;
  licence?: string;
  /** The parts pack whose atlas this one replaces, by id. */
  reskins: string;
  atlas?: { width: number; height: number };
  textures?: { tex1: string; tex2?: string };
  parts?: unknown[];
  geometry?: unknown;
}

/** One pack's manifest and geometry, before packs are merged into a library. */
export interface PackSource {
  manifest: LegoPackManifest;
  vertices: Float32Array;
  indices: Uint16Array;
}

/** What one library says of another: what to call it, and its packs' ids. */
export interface OtherLibrary {
  name: string;
  packs: string[];
}

/** Which packs are in play, and anything that stopped one from loading. */
export interface PackLibrary {
  /**
   * Set on every library but the first. The compound parts that ship with
   * coilbox, the generator, the Weapon and Build arm buttons and a reroll all
   * know the first library's parts and no other's.
   */
  later?: true;
  /**
   * The other libraries installed, absent when there are none. A unit cannot
   * take parts from them.
   */
  others?: readonly OtherLibrary[];
  /** Every pack that loaded, base pack first, then extensions by folder name. */
  packs: LegoPackManifest[];
  /**
   * Every atlas a unit can be built against, the base pack's first. Separate
   * from `packs` because an atlas pack has no parts, so it must never appear as
   * something to filter the parts grid by.
   */
  atlases: LegoAtlas[];
  /** Where extension packs are installed, so the UI can say where to put one. */
  dir: string;
  /**
   * What could not be loaded, as sentences meant to be shown. A pack that
   * cannot join a library is skipped rather than fatal: the base pack still
   * works, and a silent skip would leave a pack author with nothing to go on.
   * The same list in every library, because a pack that joined none has no
   * library to be reported in.
   */
  problems: string[];
}

export interface LoadedPack {
  /**
   * The base pack's manifest, carrying every loaded pack's parts and
   * categories. Singular because every parts pack shares one UV layout, so
   * there is one parts library however many packs are installed. Its
   * `textures.tex1` is the base atlas, which is what a unit samples unless it
   * names one of the alternatives in `library.atlases`.
   */
  manifest: LegoPackManifest;
  parts: LegoPartInfo[];
  byId: Map<string, LegoPartInfo>;
  /** Every part's vertices, back to back. Shared by every geometry. */
  vertices: Float32Array;
  indices: Uint16Array;
  library: PackLibrary;
}

/** Every library installed, the first one first. */
export interface LegoLibraries {
  all: readonly [LoadedPack, ...LoadedPack[]];
  /**
   * An empty stand in for each library that ships with coilbox and is not
   * there. A unit built from it opens with this rather than with the first
   * library, so it cannot take parts that would be the missing ones once its
   * own library is back. Nothing offers these as a choice.
   */
  absent?: readonly LoadedPack[];
}

/**
 * The libraries that ship with coilbox beside the first, by pack id. Listed
 * here because a unit's document holds only the id, and one whose library did
 * not load has to be told from one whose pack a player took away.
 */
const SHIPPED_LIBRARIES: ReadonlyMap<string, string> = new Map([
  ["coilbox-indoor", "Indoor"],
]);

/** What a library that ships with coilbox is called, whether it loaded or not. */
export function shippedLibraryName(packId: string): string | undefined {
  return SHIPPED_LIBRARIES.get(packId);
}

/** Every pack's parts as one library, plus what merging had to leave out. */
export interface MergedPacks extends Omit<LoadedPack, "library"> {
  problems: string[];
}

/**
 * The part unit of a pack that states none. 0.25 is the step the most of the
 * bundled pack's parts sit on: 295 of its 373 have all three sides on it, where
 * 207 do on 0.5 (counted from `pack.json`, to within 0.002).
 */
export const DEFAULT_PART_UNIT = 0.25;

/**
 * The step size a unit built from this library moves and slides in. One value
 * for the whole library, the base pack's, because parts from every pack mix in
 * one unit and a piece cannot be on two grids. Always a positive number.
 */
export function partUnit(pack: Pick<LoadedPack, "manifest">): number {
  return pack.manifest.unit ?? DEFAULT_PART_UNIT;
}

/**
 * The swatches a pack lists that a shape can use, and what was wrong with the
 * rest, as the end of a sentence about the pack. A swatch needs an id no other
 * swatch has, a rectangle inside the atlas with its minimum below its maximum,
 * and a positive `tile`.
 */
export function readSwatches(value: unknown): {
  usable: ShapeSwatch[];
  problem: string | null;
} {
  if (value === undefined) return { usable: [], problem: null };
  if (!Array.isArray(value)) {
    return {
      usable: [],
      problem: t`states "swatches" that are not a list, so it offers no shapes.`,
    };
  }
  const usable: ShapeSwatch[] = [];
  let refused = 0;
  for (const item of value as unknown[]) {
    const swatch = item as Partial<ShapeSwatch> | null;
    const corner = (c: unknown) =>
      Array.isArray(c) &&
      c.length === 2 &&
      c.every((x) => typeof x === "number" && x >= 0 && x <= 1);
    const min = swatch?.uv?.min;
    const max = swatch?.uv?.max;
    if (
      typeof swatch?.id === "string" &&
      swatch.id !== "" &&
      !usable.some((s) => s.id === swatch.id) &&
      corner(min) &&
      corner(max) &&
      min &&
      max &&
      min[0] < max[0] &&
      min[1] < max[1] &&
      isUnit(swatch.tile)
    ) {
      usable.push({
        id: swatch.id,
        uv: { min: [min[0], min[1]], max: [max[0], max[1]] },
        tile: swatch.tile,
      });
    } else {
      refused++;
    }
  }
  return {
    usable,
    problem:
      refused === 0
        ? null
        : plural(refused, {
            one: "states # swatch that cannot be used, so shapes cannot take it.",
            other:
              "states # swatches that cannot be used, so shapes cannot take them.",
          }),
  };
}

/**
 * The round panels a pack lists that a shape can show, and what was wrong with
 * the rest, as the end of a sentence about the pack. A panel needs an id no
 * other panel has, a centre and a positive radius, with the whole circle
 * inside the atlas.
 */
export function readRoundPanels(value: unknown): {
  usable: ShapeRoundPanel[];
  problem: string | null;
} {
  if (value === undefined) return { usable: [], problem: null };
  if (!Array.isArray(value)) {
    return {
      usable: [],
      problem: t`states "roundPanels" that are not a list, so shapes cannot show them.`,
    };
  }
  const usable: ShapeRoundPanel[] = [];
  let refused = 0;
  for (const item of value as unknown[]) {
    const panel = item as Partial<ShapeRoundPanel> | null;
    const centre = panel?.centre;
    const radius = panel?.radius;
    if (
      typeof panel?.id === "string" &&
      panel.id !== "" &&
      !usable.some((p) => p.id === panel.id) &&
      Array.isArray(centre) &&
      centre.length === 2 &&
      isUnit(radius) &&
      centre.every(
        (x) => typeof x === "number" && x - radius >= 0 && x + radius <= 1,
      )
    ) {
      usable.push({ id: panel.id, centre: [centre[0], centre[1]], radius });
    } else {
      refused++;
    }
  }
  return {
    usable,
    problem:
      refused === 0
        ? null
        : plural(refused, {
            one: "states # round panel that cannot be used, so shapes cannot show it.",
            other:
              "states # round panels that cannot be used, so shapes cannot show them.",
          }),
  };
}

function isUnit(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

let pending: Promise<LegoLibraries> | null = null;

/** Load every installed pack, or return the libraries already loaded. */
export function loadLibraries(): Promise<LegoLibraries> {
  pending ??= fetchLibraries().catch((error) => {
    // A failed load must not be cached, or a transient miss would persist for
    // the whole session with no way back.
    pending = null;
    throw error;
  });
  return pending;
}

/** The first library, for what has no unit to say which. */
export async function loadPack(): Promise<LoadedPack> {
  return (await loadLibraries()).all[0];
}

/** The library a unit or a compound part was built from. See `libraryOf`. */
export async function loadPackFor(document: {
  packId: string;
}): Promise<LoadedPack> {
  return libraryOf(await loadLibraries(), document.packId);
}

/**
 * The library that holds the pack `packId`. That can be an extension pack,
 * because the Weapon and Build arm buttons save the pack of the part they use.
 * A library that ships with coilbox and is not there gives its empty stand in.
 * Any other pack that is not installed gives the first library. For both
 * `projectPackProblems` says which pack is missing.
 */
export function libraryOf(
  libraries: LegoLibraries,
  packId: string,
): LoadedPack {
  return (
    libraries.all.find((pack) =>
      pack.library.packs.some((manifest) => manifest.id === packId),
    ) ??
    libraries.absent?.find((pack) => pack.manifest.id === packId) ??
    libraries.all[0]
  );
}

/** What to call a library on screen. */
export function libraryName(pack: {
  manifest: Pick<LegoPackManifest, "id" | "name">;
}): string {
  return pack.manifest.name || pack.manifest.id;
}

/**
 * Whether an extension pack can join `base`, and why not when it cannot.
 *
 * The atlas check is the one that matters: an s3o names a single texture, so
 * mixing parts from two atlases in one unit is not something the format can
 * express. Rejecting a parts pack that brings its own atlas here is what keeps
 * that unreachable, rather than letting it fail at export. A pack whose atlas
 * is a reskin of the base pack's, and which therefore brings no parts of its
 * own, never reaches here: that is `readAtlasPack`.
 *
 * `libraries` is the id of every base pack installed. No pack can take one of
 * those, and they are what the reason names when the base pack is not `base`.
 */
export function extensionProblem(
  base: LegoPackManifest,
  raw: RawPackManifest,
  folder: string,
  libraries: readonly string[] = [base.id],
): string | null {
  if (raw.schemaVersion !== SUPPORTED_SCHEMA) {
    const schema = raw.schemaVersion;
    const supported = SUPPORTED_SCHEMA;
    return t`"${folder}" uses pack schema ${schema}, and this build understands ${supported}.`;
  }
  if (!raw.id) {
    return t`"${folder}" has no pack id.`;
  }
  if (libraries.includes(raw.id)) {
    const id = raw.id;
    return t`"${folder}" calls itself "${id}", which is the base pack's own id.`;
  }
  if (!raw.extends) {
    return t`"${folder}" names no base pack, so it cannot be added to one. An extension pack sets "extends" to the id of the pack whose atlas it uses, and an atlas pack sets "reskins" to the id of the pack whose atlas it replaces.`;
  }
  if (raw.extends !== base.id) {
    const extended = raw.extends;
    if (libraries.length > 1) {
      const installed = quotedList(libraries);
      return t`"${folder}" extends "${extended}", and the installed base packs are ${installed}.`;
    }
    const baseId = base.id;
    return t`"${folder}" extends "${extended}", and the installed base pack is "${baseId}".`;
  }
  if (raw.textures && raw.textures.tex1 !== base.textures.tex1) {
    const own = raw.textures.tex1;
    const baseTexture = base.textures.tex1;
    return t`"${folder}" names its own texture, "${own}", rather than the base pack's "${baseTexture}". A unit samples one texture, so a pack with its own atlas cannot be mixed into another.`;
  }
  return null;
}

/** Pack ids as a sentence lists them. */
function quotedList(ids: readonly string[]): string {
  return ids.map((id) => `"${id}"`).join(", ");
}

/** An atlas pack's atlas, or the reason it cannot be installed. */
export type AtlasPackResult = { problem: string } | { atlas: LegoAtlas };

/**
 * Read an atlas pack: a pack that redraws the base pack's atlas and brings no
 * parts of its own.
 *
 * The parts stay the base pack's, so a unit's atlas is a choice of texture and
 * never a choice of inventory. That is what keeps the format's one rule met
 * without a migration: whichever atlas a unit samples, every part it can use is
 * mapped into it, so switching cannot leave a piece with nowhere to sample from.
 * A pack that brings parts as well as an atlas would be a second parts library,
 * which is a different thing and is refused here.
 *
 * `installed` is every atlas accepted so far, those of every library. Two
 * atlases cannot share a file name: they would land on top of each other in a
 * game's `unittextures/`, and a unit naming that file would draw whichever won.
 * `libraries` is as in `extensionProblem`.
 */
export function readAtlasPack(
  base: LegoPackManifest,
  raw: RawAtlasManifest,
  place: InstalledPlace,
  installed: readonly LegoAtlas[],
  libraries: readonly string[] = [base.id],
): AtlasPackResult {
  const { folder } = place;
  if (raw.schemaVersion !== SUPPORTED_SCHEMA) {
    const schema = raw.schemaVersion;
    const supported = SUPPORTED_SCHEMA;
    return {
      problem: t`"${folder}" uses pack schema ${schema}, and this build understands ${supported}.`,
    };
  }
  if (!raw.id) {
    return { problem: t`"${folder}" has no pack id.` };
  }
  if (raw.reskins !== base.id) {
    const reskinned = raw.reskins;
    if (libraries.length > 1) {
      const ids = quotedList(libraries);
      return {
        problem: t`"${folder}" reskins "${reskinned}", and the installed base packs are ${ids}.`,
      };
    }
    const baseId = base.id;
    return {
      problem: t`"${folder}" reskins "${reskinned}", and the installed base pack is "${baseId}".`,
    };
  }
  if (raw.parts !== undefined || raw.geometry !== undefined) {
    return {
      problem: t`"${folder}" brings parts as well as an atlas. An atlas pack reskins the parts that are already there, so it has no "parts" and no "geometry" of its own.`,
    };
  }
  const tex1 = raw.textures?.tex1;
  if (!tex1) {
    return {
      problem: t`"${folder}" names no texture, so there is no atlas to use. An atlas pack sets "textures.tex1" to the name of the PNG it ships.`,
    };
  }
  const clash = atlasNameProblem(tex1, folder, installed);
  if (clash) return { problem: clash };
  return {
    atlas: { tex1, packId: raw.id, file: { name: tex1, ...place } },
  };
}

/** Why a pack cannot call its atlas `tex1`, or null when no other pack does. */
function atlasNameProblem(
  tex1: string,
  folder: string,
  installed: readonly LegoAtlas[],
): string | null {
  const clash = atlasHolding(tex1, installed);
  if (!clash) return null;
  const owner = clash.packId;
  return t`"${folder}" ships its atlas as "${tex1}", which is what "${owner}" already calls its own. Two atlases in one game folder need different file names.`;
}

/** The atlas that has a file of this name, as any of its textures. */
function atlasHolding(
  name: string,
  atlases: readonly LegoAtlas[],
): LegoAtlas | undefined {
  return atlases.find((atlas) =>
    [atlas.tex1, atlas.tex2?.name, atlas.normal?.name].includes(name),
  );
}

/**
 * An atlas with the second texture and the normal map its pack names, and why
 * one of them was left out. Both can be done without, so a bad name costs the
 * pack no more than that file.
 *
 * `library` is the base pack's atlas when this one is an atlas pack's. Its
 * normal map is then the one to use, because the parts are the same.
 */
function withOtherTextures(
  atlas: LegoAtlas,
  textures: { tex2?: unknown; normal?: unknown } | undefined,
  installed: readonly LegoAtlas[],
  library?: LegoAtlas,
): { atlas: LegoAtlas; problems: string[] } {
  const made = { ...atlas };
  const problems: string[] = [];
  const read = (key: string, name: unknown): PackFile | undefined => {
    if (name === undefined) return undefined;
    const pack = atlas.file.folder ?? atlas.packId;
    if (typeof name !== "string" || !/^[^/\\]*[^/\\.][^/\\]*$/.test(name)) {
      problems.push(
        t`"${pack}" states a "textures.${key}" that is not a file name, so it is left out.`,
      );
      return undefined;
    }
    const clash = atlasHolding(name, [made, ...installed]);
    if (clash) {
      const owner = clash.packId;
      problems.push(
        t`"${pack}" states "${name}" as its "textures.${key}", which "${owner}" already uses for a texture, so it is left out.`,
      );
      return undefined;
    }
    return { ...atlas.file, name };
  };
  const tex2 = read("tex2", textures?.tex2);
  if (tex2) made.tex2 = tex2;
  const normal = library ? library.normal : read("normal", textures?.normal);
  if (normal) made.normal = normal;
  return { atlas: made, problems };
}

/** Where a pack beside the first library is. */
export type InstalledPlace =
  | { folder: string; shipped?: undefined }
  | { folder: string; shipped: true };

/** A pack beside the first library, of which only the manifest has been read. */
export interface FoundPack {
  place: InstalledPlace;
  raw: RawPackManifest | RawAtlasManifest;
}

/** The packs that make up one library, before any geometry is read. */
export interface LibraryPacks {
  base: { place: PackPlace; manifest: LegoPackManifest };
  extensions: { place: InstalledPlace; manifest: LegoPackManifest }[];
  /** The base pack's atlas first. */
  atlases: LegoAtlas[];
}

/** A manifest that has everything a base pack needs, or why it has not. */
function readBasePack(
  raw: RawPackManifest,
  folder: string,
  libraries: readonly LibraryPacks[],
): { manifest: LegoPackManifest } | { problem: string } {
  if (raw.schemaVersion !== SUPPORTED_SCHEMA) {
    const schema = raw.schemaVersion;
    const supported = SUPPORTED_SCHEMA;
    return {
      problem: t`"${folder}" uses pack schema ${schema}, and this build understands ${supported}.`,
    };
  }
  if (!raw.id) return { problem: t`"${folder}" has no pack id.` };
  if (libraries.some((library) => library.base.manifest.id === raw.id)) {
    const id = raw.id;
    return {
      problem: t`"${folder}" calls itself "${id}", which is the base pack's own id.`,
    };
  }
  const { atlas, textures } = raw;
  if (!atlas || !textures?.tex1) {
    return {
      problem: t`"${folder}" names no texture, so its parts have nothing to draw with.`,
    };
  }
  const clash = atlasNameProblem(
    textures.tex1,
    folder,
    libraries.flatMap((library) => library.atlases),
  );
  return clash ? { problem: clash } : { manifest: { ...raw, atlas, textures } };
}

/**
 * Which library each pack found beside the first one belongs to, and why the
 * rest belong to none.
 *
 * A pack in a folder is one of three things: `extends` makes it an extension
 * pack, `reskins` makes it an atlas pack, and with neither it is a library of
 * its own. Only a pack that ships with coilbox can be the third. The libraries
 * are settled first, so the order of the folders does not decide whether a pack
 * finds the one it names.
 */
export function groupPacks(
  first: LegoPackManifest,
  found: readonly FoundPack[],
): { libraries: LibraryPacks[]; problems: string[] } {
  const problems: string[] = [];
  const library = (
    place: PackPlace,
    manifest: LegoPackManifest,
    installed: readonly LegoAtlas[],
  ): LibraryPacks => {
    const { textures } = manifest;
    const { tex1 } = textures;
    const own = { tex1, packId: manifest.id, file: { name: tex1, ...place } };
    const read = withOtherTextures(own, textures, installed);
    problems.push(...read.problems);
    return {
      base: { place, manifest },
      extensions: [],
      atlases: [read.atlas],
    };
  };
  const libraries = [library({ folder: null }, first, [])];
  const installed = () => libraries.flatMap(({ atlases }) => atlases);
  const isLibrary = ({ place, raw }: FoundPack) =>
    place.shipped === true && !("reskins" in raw) && !raw.extends;

  for (const pack of found) {
    if (!isLibrary(pack) || "reskins" in pack.raw) continue;
    const read = readBasePack(pack.raw, pack.place.folder, libraries);
    if ("problem" in read) problems.push(read.problem);
    else libraries.push(library(pack.place, read.manifest, installed()));
  }

  const ids = libraries.map(({ base }) => base.manifest.id);
  // A document names one pack, and its library is found by that id alone.
  const takenIdProblem = (id: string, folder: string, home: LibraryPacks) =>
    libraries.some(
      ({ extensions }) =>
        extensions !== home.extensions &&
        extensions.some(({ manifest }) => manifest.id === id),
    )
      ? t`"${folder}" calls itself "${id}", which is the id of a pack for another library.`
      : null;
  const named = (id: string | undefined) =>
    libraries.find(({ base }) => base.manifest.id === id) ?? libraries[0];
  for (const pack of found) {
    if (isLibrary(pack)) continue;
    const { place, raw } = pack;
    if ("reskins" in raw) {
      const home = named(raw.reskins);
      const result = readAtlasPack(
        home.base.manifest,
        raw,
        place,
        installed(),
        ids,
      );
      if ("problem" in result) {
        problems.push(result.problem);
        continue;
      }
      const read = withOtherTextures(
        result.atlas,
        raw.textures,
        installed(),
        home.atlases[0],
      );
      problems.push(...read.problems);
      home.atlases.push(read.atlas);
      continue;
    }
    const home = named(raw.extends);
    const base = home.base.manifest;
    const problem =
      extensionProblem(base, raw, place.folder, ids) ??
      takenIdProblem(raw.id, place.folder, home);
    if (problem) {
      problems.push(problem);
      continue;
    }
    const { atlas, textures } = base;
    home.extensions.push({ place, manifest: { ...raw, atlas, textures } });
  }
  return { libraries, problems };
}

/**
 * Merge every loaded pack's parts into one library, `sources[0]` being the base.
 *
 * Part ids stay flat and global, and the first pack to claim an id keeps it. A
 * later pack's part with a taken id is skipped and reported. That is the only
 * rule that stops two packs quietly meaning different geometry by the same id,
 * which would swap what a saved unit draws. It also leaves saved documents
 * alone: they store a bare part id, and after a merge that id still resolves to
 * exactly the part it always did.
 *
 * Part ids in the bundled pack are content hashes, so an id two packs share is
 * the same geometry twice and keeping the first is the right answer anyway.
 */
export function mergePacks(sources: PackSource[]): MergedPacks {
  const base = sources[0];
  const problems: string[] = [];
  // The base pack's unit, or the default when it states none or a bad one. An
  // extension pack cannot move it, so it is settled before the packs are read.
  const baseUnit = base.manifest.unit;
  if (baseUnit !== undefined && !isUnit(baseUnit)) {
    const baseId = base.manifest.id;
    const fallback = DEFAULT_PART_UNIT;
    problems.push(
      t`"${baseId}" states a unit of ${baseUnit}, which is not a positive number. The unit is ${fallback} instead.`,
    );
  }
  const unit = isUnit(baseUnit) ? baseUnit : DEFAULT_PART_UNIT;
  const swatches = readSwatches(base.manifest.swatches);
  if (swatches.problem) {
    problems.push(`"${base.manifest.id}" ${swatches.problem}`);
  }
  const roundPanels = readRoundPanels(base.manifest.roundPanels);
  if (roundPanels.problem) {
    problems.push(`"${base.manifest.id}" ${roundPanels.problem}`);
  }
  const parts: LegoPartInfo[] = [];
  const byId = new Map<string, LegoPartInfo>();
  const vertexBlocks: Float32Array[] = [];
  const indexBlocks: Uint16Array[] = [];
  // Where this pack's geometry starts once the blocks are back to back, in
  // vertices and in indices. A part's own offsets are relative to its pack.
  let vertexBase = 0;
  let indexBase = 0;

  for (const source of sources) {
    let taken = 0;
    const unusable: { name: string; problem: string }[] = [];
    if (
      source !== base &&
      source.manifest.unit !== undefined &&
      source.manifest.unit !== unit
    ) {
      const packId = source.manifest.id;
      const stated = source.manifest.unit;
      problems.push(
        t`"${packId}" states a unit of ${stated}, and the library's is ${unit}, the base pack's. A unit built from several packs has one step size, so this one is ignored.`,
      );
    }
    for (const part of source.manifest.parts) {
      if (byId.has(part.id)) {
        taken++;
        continue;
      }
      const { connectors: stated, ...rest } = part;
      const moved: LegoPartInfo = {
        ...rest,
        packId: source.manifest.id,
        vFirst: part.vFirst + vertexBase,
        iFirst: part.iFirst + indexBase,
      };
      if (stated !== undefined) {
        const read = readPartConnectors(stated);
        if ("connectors" in read) moved.connectors = read.connectors;
        else unusable.push({ name: part.name, problem: read.problem });
      }
      parts.push(moved);
      byId.set(moved.id, moved);
    }
    if (taken > 0) {
      const packId = source.manifest.id;
      problems.push(
        plural(taken, {
          one: `"${packId}" reuses # part id an earlier pack already uses. Those parts were skipped, so a part id always means the same geometry.`,
          other: `"${packId}" reuses # part ids an earlier pack already uses. Those parts were skipped, so a part id always means the same geometry.`,
        }),
      );
    }
    if (unusable.length > 0) {
      const [first] = unusable;
      const packId = source.manifest.id;
      const firstName = first.name;
      const firstProblem = first.problem;
      const unusableCount = unusable.length;
      problems.push(
        plural(unusableCount, {
          one: `"${packId}" states connectors that cannot be used for # part, which get the connectors their bounding boxes give them. The first is "${firstName}": ${firstProblem}.`,
          other: `"${packId}" states connectors that cannot be used for # parts, which get the connectors their bounding boxes give them. The first is "${firstName}": ${firstProblem}.`,
        }),
      );
    }
    vertexBlocks.push(source.vertices);
    indexBlocks.push(source.indices);
    vertexBase += source.vertices.length / FLOATS_PER_VERTEX;
    indexBase += source.indices.length;
  }

  // Categories are the picker's own cut of the parts, so a category id an
  // extension pack shares with the base pack is the same shelf, not a second
  // one. First label wins, in the same order the packs loaded. A category no
  // surviving part is in does not appear at all, because a button that filters
  // down to nothing is a dead end.
  const used = new Set(parts.map((part) => part.category));
  const categories: LegoPackManifest["categories"] = [];
  const known = new Set<string>();
  for (const source of sources) {
    for (const category of source.manifest.categories) {
      if (known.has(category.id) || !used.has(category.id)) continue;
      known.add(category.id);
      categories.push(category);
    }
  }

  // A pack with no colourways of its own has them as its categories, so a
  // library lists them apart as soon as one of its packs does.
  const colourways: LegoPackManifest["categories"] = [];
  if (sources.some((source) => source.manifest.colourways)) {
    for (const source of sources) {
      for (const colourway of packColourways(source)) {
        if (colourways.some((c) => c.id === colourway.id)) continue;
        colourways.push(colourway);
      }
    }
  }

  return {
    manifest: {
      ...base.manifest,
      unit,
      categories,
      ...(colourways.length > 0 ? { colourways } : {}),
      parts,
      ...(base.manifest.swatches === undefined
        ? {}
        : { swatches: swatches.usable }),
      ...(base.manifest.roundPanels === undefined
        ? {}
        : { roundPanels: roundPanels.usable }),
    },
    parts,
    byId,
    vertices: concatFloat32(vertexBlocks),
    indices: concatUint16(indexBlocks),
    problems,
  };
}

/**
 * What is wrong between a saved unit and the packs installed, as sentences
 * meant to be shown.
 *
 * No case refuses to open the unit. A piece whose part is missing keeps its
 * name, its place in the hierarchy and its transform, all of which is real
 * work, and an unresolved `partId` is already how the viewport draws a piece
 * with no geometry. This is the same call paste makes for a piece from another
 * pack: report it, do not drop it. A missing atlas is the same again: the unit
 * keeps naming it, so installing the atlas pack later puts the unit right.
 */
export function projectPackProblems(
  project: LegoProject,
  pack: LoadedPack,
): Problem[] {
  const problems: Problem[] = [];
  const installed = pack.library.packs.map((manifest) => manifest.id);
  if (project.packId && !installed.includes(project.packId)) {
    const builtAgainst = project.packId;
    problems.push(
      problem(
        "pack",
        "warning",
        t`This unit was built against the "${builtAgainst}" pack, and that pack is not installed.`,
      ),
    );
  }

  const atlas = unitAtlas(project, pack.library.atlases);
  if (!atlas.installed) {
    const texture = atlas.texture;
    const drawnWith = atlas.drawWith.tex1;
    problems.push(
      problem(
        "pack",
        "warning",
        t`This unit's atlas, "${texture}", is not installed, so it is drawn with "${drawnWith}" instead. An export still names its own.`,
      ),
    );
  }

  const lost = project.pieces.filter(
    (piece) => piece.partId !== null && !pack.byId.has(piece.partId),
  );
  const missing = lost.length;
  if (missing > 0) {
    problems.push(
      problem(
        "pack",
        "warning",
        plural(missing, {
          one: "# piece names a part no installed pack has, so it shows no geometry.",
          other:
            "# pieces name parts no installed pack has, so they show no geometry.",
        }),
        lost.map((piece) => piece.id),
      ),
    );
  }

  // A shape kind from a newer build is kept, so saving does not lose it, but
  // this build cannot make it.
  const unknown = project.pieces.filter(
    (piece) => piece.shape && !isKnownShapeKind(piece.shape.kind),
  );
  const unknownShapes = unknown.length;
  if (unknownShapes > 0) {
    problems.push(
      problem(
        "pack",
        "warning",
        plural(unknownShapes, {
          one: "# piece is a shape this version of coilbox cannot make, so it shows no geometry.",
          other:
            "# pieces are shapes this version of coilbox cannot make, so they show no geometry.",
        }),
        unknown.map((piece) => piece.id),
      ),
    );
  }

  // A join on a piece with no parent is the document's own problem, and
  // `projectProblems` says so. This is the join a part swap left behind.
  const { broken } = resolveConnections(project, pack);
  for (const id of broken) {
    const piece = project.pieces.find((p) => p.id === id);
    if (piece?.parentId === null) continue;
    const pieceName = piece?.name ?? id;
    problems.push(
      problem(
        "pack",
        "warning",
        t`"${pieceName}" is joined by a connector that its part or its parent's part does not have, so it stays where it was.`,
        [id],
      ),
    );
  }
  return problems;
}

function concatFloat32(blocks: Float32Array[]): Float32Array {
  if (blocks.length === 1) return blocks[0];
  const total = blocks.reduce((sum, block) => sum + block.length, 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const block of blocks) {
    out.set(block, at);
    at += block.length;
  }
  return out;
}

function concatUint16(blocks: Uint16Array[]): Uint16Array {
  if (blocks.length === 1) return blocks[0];
  const total = blocks.reduce((sum, block) => sum + block.length, 0);
  const out = new Uint16Array(total);
  let at = 0;
  for (const block of blocks) {
    out.set(block, at);
    at += block.length;
  }
  return out;
}

/** One library's packs merged, before it knows of the others. */
export interface MergedLibrary {
  merged: MergedPacks;
  packs: LegoPackManifest[];
  atlases: LegoAtlas[];
}

/** Merge the packs of one library, the base pack first. */
export function mergeLibrary(
  sources: PackSource[],
  atlases: LegoAtlas[],
): MergedLibrary {
  return {
    merged: mergePacks(sources),
    packs: sources.map((source) => source.manifest),
    atlases,
  };
}

/**
 * Tell each library about the others, and give each the whole report.
 *
 * Shapes find their swatch by its id in one list for the whole app, so an id
 * belongs to the first library that has it. A later library's swatch with a
 * taken id is dropped and reported, as a part with a taken id is in
 * `mergePacks`.
 */
export function assembleLibraries(
  loaded: readonly [MergedLibrary, ...MergedLibrary[]],
  found: Pick<PackLibrary, "dir" | "problems">,
): LegoLibraries {
  const problems = [...found.problems];
  const taken = new Set<string>();
  const libraries = loaded.map(({ merged, packs, atlases }) => {
    const { problems: own, ...rest } = merged;
    problems.push(...own);
    const manifest = { ...rest.manifest };
    // Said outright once there are several, so that `shapeIn` does not take the
    // swatch of another library for one that lists none.
    if (loaded.length > 1) manifest.swatches ??= [];
    const free = ({ id }: { id: string }) => !taken.has(id);
    const swatches = manifest.swatches?.filter(free);
    const dropped = (manifest.swatches ?? []).filter((s) => !free(s));
    if (swatches && dropped.length > 0) {
      const packId = manifest.id;
      const ids = quotedList(dropped.map((swatch) => swatch.id));
      problems.push(
        plural(dropped.length, {
          one: `"${packId}" states # swatch with an id another library already uses, so shapes cannot take it: ${ids}.`,
          other: `"${packId}" states # swatches with ids another library already uses, so shapes cannot take them: ${ids}.`,
        }),
      );
      manifest.swatches = swatches;
    }
    if (manifest.roundPanels) {
      manifest.roundPanels = manifest.roundPanels.filter(free);
    }
    for (const { id } of [...(swatches ?? []), ...(manifest.roundPanels ?? [])])
      taken.add(id);
    return {
      ...rest,
      manifest,
      atlases,
      packs,
    };
  });
  const [first, ...later] = libraries.map(
    ({ atlases, packs, ...pack }, index): LoadedPack => {
      const others = libraries
        .filter((_, other) => other !== index)
        .map((other) => ({
          name: libraryName(other),
          packs: other.packs.map(({ id }) => id),
        }));
      return {
        ...pack,
        library: {
          ...(index > 0 ? { later: true } : {}),
          ...(others.length > 0 ? { others } : {}),
          packs,
          atlases,
          dir: found.dir,
          problems,
        },
      };
    },
  );
  const all = [first, ...later] as const;
  const installed = new Set(
    libraries.flatMap(({ packs }) => packs.map(({ id }) => id)),
  );
  return {
    all,
    absent: [...SHIPPED_LIBRARIES]
      .filter(([id]) => !installed.has(id))
      .map(([id, name]) => absentLibrary(id, name, all)),
  };
}

/** The stand in for a library that is not there. See `LegoLibraries.absent`. */
function absentLibrary(
  id: string,
  name: string,
  all: LegoLibraries["all"],
): LoadedPack {
  const [first] = all;
  return {
    manifest: {
      ...first.manifest,
      id,
      name,
      version: "",
      categories: [],
      colourways: undefined,
      swatches: [],
      roundPanels: [],
      parts: [],
    },
    parts: [],
    byId: new Map(),
    vertices: new Float32Array(),
    indices: new Uint16Array(),
    library: {
      later: true,
      others: all.map((pack) => ({
        name: libraryName(pack),
        packs: pack.library.packs.map((manifest) => manifest.id),
      })),
      packs: [],
      // Something to draw with, for what the unit has beside its parts.
      atlases: first.library.atlases.slice(0, 1),
      dir: first.library.dir,
      problems: first.library.problems,
    },
  };
}

/** Give shapes the swatches and round panels of every library. */
export function setShapeLists({ all }: LegoLibraries): void {
  setShapeSwatches(all.flatMap((pack) => pack.manifest.swatches ?? []));
  setShapeRoundPanels(all.flatMap((pack) => pack.manifest.roundPanels ?? []));
}

/**
 * Read the first library, then every pack beside it, and merge each library.
 *
 * Only a missing or broken first library is fatal. Any other pack that will not
 * load is skipped with a reason, because the rest still works and there would
 * otherwise be no way to fix the one at fault.
 */
async function fetchLibraries(): Promise<LegoLibraries> {
  const urlIn = (place: PackPlace) => (name: string) =>
    packFileUrl({ name, ...place });
  const first = await fetchPack(urlIn({ folder: null }));
  const problems: string[] = [];
  const reasonOf = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  let dir = "";
  let places: InstalledPlace[] = [];
  try {
    const installed = await legoPacks({});
    dir = installed.dir;
    places = [
      ...(installed.shipped ?? []).map((folder) => ({
        folder,
        shipped: true as const,
      })),
      ...installed.names.map((folder) => ({ folder })),
    ];
  } catch (error) {
    const reason = describeError(error);
    problems.push(t`Could not look for extension packs: ${reason}`);
  }

  const found: FoundPack[] = [];
  for (const place of places) {
    const { folder } = place;
    try {
      const raw = await fetchJson<FoundPack["raw"] | null>(
        urlIn(place)("pack.json"),
      );
      if (typeof raw !== "object" || raw === null) {
        throw new Error(t`"${folder}" has a pack.json that holds no pack.`);
      }
      found.push({ place, raw });
    } catch (error) {
      problems.push(reasonOf(error));
    }
  }
  const grouped = groupPacks(first.manifest, found);
  problems.push(...grouped.problems);

  /** A library's extension packs, without those that will not load. */
  const readExtensions = async ({ extensions }: LibraryPacks) => {
    const sources: PackSource[] = [];
    for (const { place, manifest } of extensions) {
      try {
        sources.push(await fetchPack(urlIn(place), manifest));
      } catch (error) {
        problems.push(reasonOf(error));
      }
    }
    return sources;
  };
  const [firstPacks, ...laterPacks] = grouped.libraries;
  const later: MergedLibrary[] = [];
  const loadedFirst = mergeLibrary(
    [first, ...(await readExtensions(firstPacks))],
    firstPacks.atlases,
  );
  for (const packs of laterPacks) {
    const { place, manifest } = packs.base;
    try {
      const base = await fetchPack(urlIn(place), manifest);
      const extensions = await readExtensions(packs);
      later.push(mergeLibrary([base, ...extensions], packs.atlases));
    } catch (error) {
      const name = libraryName({ manifest });
      const reason = reasonOf(error);
      problems.push(t`The ${name} library could not be loaded: ${reason}`);
    }
  }

  const libraries = assembleLibraries([loadedFirst, ...later], {
    dir,
    problems,
  });
  setShapeLists(libraries);
  return libraries;
}

async function fetchPack(
  url: (file: string) => string,
  known?: LegoPackManifest,
): Promise<PackSource> {
  const manifest =
    known ?? (await fetchJson<LegoPackManifest>(url("pack.json")));
  if (manifest.schemaVersion !== SUPPORTED_SCHEMA) {
    const schema = manifest.schemaVersion;
    const supported = SUPPORTED_SCHEMA;
    throw new Error(
      t`parts pack uses schema ${schema}, this build understands ${supported}`,
    );
  }

  const response = await fetch(url(manifest.geometry.file));
  if (!response.ok) {
    const file = manifest.geometry.file;
    const status = response.status;
    throw new Error(t`could not read ${file}: ${status}`);
  }
  const raw = new Uint8Array(await response.arrayBuffer());
  const blob = manifest.geometry.encoding === "gzip" ? gunzipSync(raw) : raw;

  // The manifest holds every part's offset into the blob, so a manifest paired
  // with the wrong blob indexes the wrong bytes and draws nonsense rather than
  // failing. That happens whenever a pack is replaced under a running app.
  if (blob.length !== manifest.geometry.bytes) {
    const packId = manifest.id;
    const described = manifest.geometry.bytes;
    const file = manifest.geometry.file;
    const held = blob.length;
    throw new Error(
      t`parts pack "${packId}" is inconsistent: the manifest describes ${described} bytes of geometry but ${file} holds ${held}. Reload, and rebuild the pack if it persists.`,
    );
  }

  return { ...readBlob(blob), manifest };
}

function readBlob(blob: Uint8Array) {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const magic = String.fromCharCode(...blob.subarray(0, 8));
  if (magic !== BLOB_MAGIC) {
    throw new Error(t`parts blob does not start with the expected magic`);
  }
  const version = view.getUint32(8, true);
  if (version !== SUPPORTED_BLOB_VERSION) {
    const supported = SUPPORTED_BLOB_VERSION;
    throw new Error(
      t`parts blob is version ${version}, this build understands ${supported}`,
    );
  }

  // Copy rather than view: the blob comes out of gunzip at an arbitrary byte
  // offset, and a Float32Array needs 4-byte alignment.
  const vertexOffset = view.getUint32(16, true);
  const vertexBytes = view.getUint32(20, true);
  const indexOffset = view.getUint32(24, true);
  const indexBytes = view.getUint32(28, true);

  const vertices = new Float32Array(
    blob.slice(vertexOffset, vertexOffset + vertexBytes).buffer,
  );
  const indices = new Uint16Array(
    blob.slice(indexOffset, indexOffset + indexBytes).buffer,
  );

  return { vertices, indices };
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    const status = response.status;
    throw new Error(t`could not read the parts pack: ${status}`);
  }
  return (await response.json()) as T;
}

/**
 * Geometry for one part, cached so repeating a part across a unit, or scrolling
 * it back into the picker, costs nothing.
 *
 * Every part shares one interleaved buffer holding the whole vertex block, so
 * the GPU gets a single upload however many parts are on screen. Three's
 * interleaved attributes cannot carry a base offset past the stride, so the
 * part's own offset goes into the indices instead, which is the small array.
 *
 * The bounding volumes come from the manifest. Computing them would run over
 * the entire shared buffer and give every part the bounds of the whole pack,
 * breaking culling and raycasting.
 */
const geometryCache = new WeakMap<
  LoadedPack,
  Map<string, THREE.BufferGeometry>
>();
const bufferCache = new WeakMap<LoadedPack, THREE.InterleavedBuffer>();

export function getPartGeometry(
  pack: LoadedPack,
  partId: string,
): THREE.BufferGeometry | null {
  const part = pack.byId.get(partId);
  if (!part) return null;

  let cache = geometryCache.get(pack);
  if (!cache) {
    cache = new Map();
    geometryCache.set(pack, cache);
  }
  const cached = cache.get(partId);
  if (cached) return cached;

  let buffer = bufferCache.get(pack);
  if (!buffer) {
    buffer = new THREE.InterleavedBuffer(pack.vertices, FLOATS_PER_VERTEX);
    bufferCache.set(pack, buffer);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.InterleavedBufferAttribute(buffer, 3, 0),
  );
  geometry.setAttribute(
    "normal",
    new THREE.InterleavedBufferAttribute(buffer, 3, 3),
  );
  geometry.setAttribute(
    "uv",
    new THREE.InterleavedBufferAttribute(buffer, 2, 6),
  );

  const indices = new Uint32Array(part.iCount);
  for (let i = 0; i < part.iCount; i++) {
    indices[i] = pack.indices[part.iFirst + i] + part.vFirst;
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(...part.bbox.min),
    new THREE.Vector3(...part.bbox.max),
  );
  geometry.boundingSphere = new THREE.Sphere();
  geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);

  cache.set(partId, geometry);
  return geometry;
}

/** Longest side of a part's bounding box, for framing it in a viewport. */
export function partSize(part: LegoPartInfo): number {
  return Math.max(...part.bbox.max.map((max, i) => max - part.bbox.min[i]));
}

/** A part's three dimensions, longest first, which is how its name reads. */
export function partDimensions(part: LegoPartInfo): number[] {
  return part.bbox.max
    .map((max, i) => max - part.bbox.min[i])
    .sort((a, b) => b - a);
}

/** The colourways a pack's parts and swatches come in, with their labels. */
export function packColourways(
  pack: Pick<LoadedPack, "manifest">,
): { id: string; label: string }[] {
  return pack.manifest.colourways ?? pack.manifest.categories;
}

/**
 * What to call a colourway on screen: the label the pack gives it, or the id
 * itself when it gives none. The bundled pack's red column has
 * the id "green" and the label "Team colour" (#4466).
 */
export function colourwayLabel(
  pack: Pick<LoadedPack, "manifest">,
  colourway: string,
): string {
  return (
    packColourways(pack).find((c) => c.id === colourway)?.label ?? colourway
  );
}

/** Free every geometry built from a pack. Call when tearing down the last view. */
export function disposePackGeometry(pack: LoadedPack): void {
  const cache = geometryCache.get(pack);
  if (!cache) return;
  for (const geometry of cache.values()) geometry.dispose();
  cache.clear();
}
