import { t } from "@lingui/core/macro";
import { describeError } from "@/i18n/uiError";
import {
  assetUrl,
  conquestMapStagingUrl,
  conquestMapUrl,
} from "../../lib/assetUrl";
import { discardOperationPictures } from "../../operations/pictures";
import {
  conquestMapCommit,
  conquestMapDiscard,
  conquestMapExport,
  conquestMapFilesRead,
  conquestMapList,
  conquestMapRemove,
  conquestMapStage,
  conquestMapStageFiles,
  type HandmadeMapItem,
  type StagedHandmadeMap,
} from "../bindings";
import type { GalaxyDoc } from "../model";
import {
  type ArchiveGame,
  type ArchiveMapItem,
  type ArchiveReader,
  type ArchiveTarget,
  createArchiveReader,
} from "./archive";
import { saveListings } from "./archiveCache";
import {
  latestTraceCache,
  memoryTraceCache,
  type TraceCache,
  traceCached,
} from "./cache";
import { decodeRgba, imageSize } from "./decode";
import type { HandmadeMapError } from "./errors";
import { gltfModels, mapExportNames } from "./exportNames";
import {
  landFiles,
  MANIFEST_FILE,
  type MapKind,
  type MapManifest,
  parseManifest,
  type ResolvedManifest,
  unpaintedRegionsMessage,
} from "./manifest";
import {
  type HandmadeMapInput,
  type HandmadeMapParts,
  type HandmadeMapResult,
  missingFileMessage,
  readHandmadeMap,
  readHandmadeMapParts,
  traceInputOf,
} from "./read";

/**
 * The hand-made maps coilbox holds: the ones bundled with a distribution in
 * `.coilbox/galaxies/`, the ones an installed game carries in its archive (see
 * `./archive`), and the ones a player imported from a zip. The plugin finds
 * the folders and unpacks zips. This module turns a folder into a galaxy
 * through the reader.
 *
 * When two sources have a map with the same id, the player sees one of them:
 * a bundled map first, then a map a game carries, then an imported one. The
 * first two cannot be replaced, so an import never hides them. Between two
 * games, the newer version wins.
 */

export type HandmadeMapSource = "imported" | "bundled" | "game";

/** Which source a player sees when two have a map with the same id. */
const RANK: Record<HandmadeMapSource, number> = {
  imported: 0,
  game: 1,
  bundled: 2,
};

/** Enough of a map to list it. The picture is absent when its file is. */
export interface HandmadeMapSummary {
  id: string;
  title: string;
  description?: string;
  game: MapManifest["game"];
  source: HandmadeMapSource;
  /** The game whose archive carries the map, by name. Only for `game`. */
  carriedBy?: string;
  /** `space` for a starmap, which has no picture. */
  kind: MapKind;
  pictureUrl?: string;
  /** Whether the author marked a Warpath start and goal. Without them the map
   * is for Conquest only. */
  warpath: boolean;
  /** Whether a faction other than the player's has a capital on the map. A
   * conquest on a map without one can never be won. */
  conquest: boolean;
}

/**
 * Whether a faction other than the player's has a capital on the map. The
 * player's faction is the one the map names, else the first the player can pick,
 * as the reader chooses it.
 */
function hasEnemyCapital(manifest: ResolvedManifest): boolean {
  const player =
    manifest.playerFaction ??
    manifest.factions.find((f) => f.playable !== false)?.id;
  return [...manifest.provinces, ...manifest.locations].some(
    (l) => l.capital === true && l.owner !== player,
  );
}

/** A map folder whose manifest cannot be listed, with the reader's reasons. */
export interface UnreadableHandmadeMap {
  folder: string;
  source: HandmadeMapSource;
  /** The game whose archive holds the folder. Only for `game`. */
  carriedBy?: string;
  errors: HandmadeMapError[];
}

export interface HandmadeMapList {
  maps: HandmadeMapSummary[];
  unreadable: UnreadableHandmadeMap[];
  /**
   * The games that ask for their own maps only, by name. The generated styles
   * are not offered for them while they carry a map that can be listed.
   */
  onlyOwnMaps: string[];
  /** Why the game archives could not be searched, when they could not. */
  archiveError?: string;
}

/**
 * Where game archives are read from. Undefined until the app has resolved its
 * engine, null when there is none. Set by `useHandmadeMaps`.
 */
let archiveTarget: ArchiveTarget | null | undefined;
let archiveReader: ArchiveReader | null = null;

/**
 * Point the library at the engine and content root the game archives are read
 * with, and drop everything read from them before. Null means there is no
 * engine, so no game carries a map.
 */
export function setArchiveTarget(target: ArchiveTarget | null): void {
  archiveReader?.dispose();
  archiveTarget = target;
  archiveReader = target ? createArchiveReader(target) : null;
}

/** Whether the archive target has been set yet. */
export function archiveTargetKnown(): boolean {
  return archiveTarget !== undefined;
}

/** Bundled map folders sit beside the bundled galaxy files. */
const BUNDLED_DIR = "galaxies";

/** Traces kept for the session, so importing and then opening a map traces once. */
const traces = memoryTraceCache();

type UrlFor = (fileName: string) => string | undefined;

/** A `urlFor` that answers only for files the folder holds. */
function urlsOf(files: string[], url: (file: string) => string): UrlFor {
  const held = new Set(files);
  return (file) => (held.has(file) ? url(file) : undefined);
}

function installedUrls(item: HandmadeMapItem): UrlFor {
  return urlsOf(item.files, (file) =>
    item.source === "bundled"
      ? assetUrl(`${BUNDLED_DIR}/${item.folder}/${file}`)
      : conquestMapUrl(item.folder, file),
  );
}

/**
 * The resolver for the other files of the map folder that `imageUrl` points
 * into, where `imageUrl` is the terrain picture of a document the reader made.
 * A placed model's `file` goes through it. It answers `undefined` for a name
 * the folder does not hold, and the whole call answers `undefined` when no
 * installed map has that picture.
 */
export async function handmadeMapFileUrls(
  imageUrl: string,
): Promise<UrlFor | undefined> {
  const { items } = await conquestMapList({});
  for (const item of items) {
    const urlFor = installedUrls(item);
    if (item.files.some((file) => urlFor(file) === imageUrl)) return urlFor;
  }
  return carriedModelUrls(imageUrl);
}

/**
 * The same for a map a game carries, answering for the model files its
 * `map.json` places. They are read out of the archive here, so the answer
 * can be given at once. The reader read them when the map was opened, so
 * this reads nothing again.
 */
async function carriedModelUrls(imageUrl: string): Promise<UrlFor | undefined> {
  const reader = archiveReader;
  if (!reader) return undefined;
  for (const carried of (await reader.list()).items) {
    const { manifest } = parseManifest(carried.manifest);
    // A starmap has no picture to find it by.
    const pictureFile = manifest?.files.picture;
    if (!manifest || pictureFile === undefined) continue;
    if (!carried.files.includes(pictureFile)) continue;
    const { game, folder } = carried;
    const picture = await reader.read(game, folder, pictureFile);
    if (!picture.ok || picture.url !== imageUrl) continue;
    return carriedFileUrls(reader, carried, manifest);
  }
  return undefined;
}

/** The urls of the model files a carried map's `map.json` places. */
async function carriedFileUrls(
  reader: ArchiveReader,
  carried: ArchiveMapItem,
  manifest: ResolvedManifest,
): Promise<UrlFor> {
  const { game, folder } = carried;
  const urls = new Map<string, string>();
  for (const placed of manifest.models) {
    if (!("file" in placed.model)) continue;
    const { file } = placed.model;
    if (!carried.files.includes(file)) continue;
    const read = await reader.read(game, folder, file);
    if (read.ok) urls.set(file, read.url);
  }
  return (file) => urls.get(file);
}

/**
 * The same as {@link handmadeMapFileUrls}, found by the map's id, for a map
 * with no picture to find it by. When more than one source has the id it
 * answers for the one the list shows. `undefined` for an id no map has.
 */
export async function handmadeMapFileUrlsById(
  mapId: string,
): Promise<UrlFor | undefined> {
  const { listed } = await listFolders({ pictures: false });
  const found = listed.find((l) => l.summary.id === mapId);
  if (!found) return undefined;
  if (found.item) return installedUrls(found.item);
  const reader = archiveReader;
  const { manifest } = parseManifest(found.manifest);
  if (!reader || !manifest) return undefined;
  return carriedFileUrls(reader, found.archive, manifest);
}

type Listed = { summary: HandmadeMapSummary; manifest: string } & (
  | { item: HandmadeMapItem; archive?: undefined }
  | { item?: undefined; archive: ArchiveMapItem }
);

interface FolderScope {
  /** Read game archives at all. */
  archives?: boolean;
  /** Read only this game's archive, rather than every installed game's. */
  game?: ArchiveGame;
  /** Read each carried map's picture. Off when only the count is needed. */
  pictures?: boolean;
}

async function listFolders({
  archives = true,
  game: only,
  pictures = true,
}: FolderScope = {}): Promise<{
  listed: Listed[];
  unreadable: UnreadableHandmadeMap[];
  onlyOwnMaps: string[];
  archiveError?: string;
}> {
  const { items } = await conquestMapList({});
  const reader = archives ? archiveReader : null;
  let archive: Awaited<ReturnType<ArchiveReader["list"]>> = {
    items: [],
    unreadable: [],
    onlyOwnMaps: [],
  };
  let archiveError: string | undefined;
  if (reader) {
    try {
      archive = await (only ? reader.listGame(only) : reader.list());
    } catch (e) {
      archiveError = messageOf(e);
    }
  }
  const byId = new Map<string, Listed>();
  const unreadable: UnreadableHandmadeMap[] = archive.unreadable.map((u) => ({
    folder: u.folder,
    source: "game",
    carriedBy: u.game.name,
    errors: u.errors,
  }));
  const keep = (next: Listed) => {
    const held = byId.get(next.summary.id);
    if (held && RANK[held.summary.source] >= RANK[next.summary.source]) return;
    byId.set(next.summary.id, next);
  };
  for (const carried of archive.items) {
    const { folder, game } = carried;
    const { manifest, errors } = parseManifest(carried.manifest);
    const fail = (errors: HandmadeMapError[]) =>
      unreadable.push({ folder, source: "game", carriedBy: game.name, errors });
    if (!manifest) {
      fail(errors);
      continue;
    }
    // A map a game carries is for that game.
    if (
      manifest.game.shortname.toLowerCase() !== game.shortname.toLowerCase()
    ) {
      const mapShortname = manifest.game.shortname;
      const gameShortname = game.shortname;
      fail([
        {
          code: "manifest-field",
          path: "game.shortname",
          message: t`${MANIFEST_FILE}: the game shortname "${mapShortname}" is not "${gameShortname}", the shortname of the game that carries the map.`,
        },
      ]);
      continue;
    }
    const pictureFile = manifest.files.picture;
    const picture =
      pictures &&
      pictureFile !== undefined &&
      carried.files.includes(pictureFile)
        ? await reader?.read(game, folder, pictureFile)
        : undefined;
    keep({
      archive: carried,
      manifest: carried.manifest,
      summary: {
        id: manifest.id,
        title: manifest.title,
        description: manifest.description,
        game: manifest.game,
        source: "game",
        carriedBy: game.name,
        kind: manifest.kind,
        pictureUrl: picture?.ok ? picture.url : undefined,
        warpath: manifest.warpath !== undefined,
        conquest: hasEnemyCapital(manifest),
      },
    });
  }
  for (const item of items) {
    const { folder, source } = item;
    const { manifest, errors } = parseManifest(item.manifest);
    if (!manifest) {
      unreadable.push({ folder, source, errors });
      continue;
    }
    // An imported map is stored under its id. One that is not was put there
    // by hand, and removing it by id would miss the folder.
    if (source === "imported" && manifest.id !== folder) {
      const mapId = manifest.id;
      unreadable.push({
        folder,
        source,
        errors: [
          {
            code: "manifest-field",
            path: "id",
            message: t`${MANIFEST_FILE}: the id "${mapId}" does not match the folder "${folder}" the map is stored in.`,
          },
        ],
      });
      continue;
    }
    keep({
      item,
      manifest: item.manifest,
      summary: {
        id: manifest.id,
        title: manifest.title,
        description: manifest.description,
        game: manifest.game,
        source,
        kind: manifest.kind,
        pictureUrl:
          manifest.files.picture === undefined
            ? undefined
            : installedUrls(item)(manifest.files.picture),
        warpath: manifest.warpath !== undefined,
        conquest: hasEnemyCapital(manifest),
      },
    });
  }
  // Only a game that carries a map it can list loses the generated styles,
  // so a game whose maps all fail to read is still playable.
  const listed = [...byId.values()];
  const onlyOwnMaps = archive.onlyOwnMaps.filter((name) =>
    listed.some((l) => l.summary.carriedBy === name),
  );
  return { listed, unreadable, onlyOwnMaps, archiveError };
}

/**
 * Every hand-made map, checked only as far as its manifest. A folder whose
 * manifest does not parse is returned in `unreadable` with the reader's errors.
 *
 * `archives: false` leaves out the maps game archives carry. Those take one
 * unitsync run a game, and the saved maps answer without one (issue #3616).
 */
export async function listHandmadeMaps({
  archives = true,
}: {
  archives?: boolean;
} = {}): Promise<HandmadeMapList> {
  const { listed, unreadable, onlyOwnMaps, archiveError } = await listFolders({
    archives,
  });
  return {
    maps: listed.map((l) => l.summary),
    unreadable,
    onlyOwnMaps,
    ...(archiveError === undefined ? {} : { archiveError }),
  };
}

/**
 * What a form needs to decide whether a game is offered the generated styles:
 * the hand-made maps this game can be played on, and whether the game asks for
 * its own maps only. Only this game's archive is read, and from the same cache
 * as {@link listHandmadeMaps}, so the two cannot disagree about a game.
 */
export async function listHandmadeMapsForGame(
  game: ArchiveGame,
): Promise<Pick<HandmadeMapList, "maps" | "onlyOwnMaps">> {
  try {
    const { listed, onlyOwnMaps } = await listFolders({
      game,
      pictures: false,
    });
    return { maps: listed.map((l) => l.summary), onlyOwnMaps };
  } finally {
    saveListings();
  }
}

/**
 * The `.gltf` models in `map.json` whose `.bin` or image files are not in the
 * folder, one error for each file. A model file that cannot be fetched or is
 * not JSON is left alone: the view reports that when it loads the model.
 */
async function missingModelFiles(
  manifest: ResolvedManifest,
  urlFor: UrlFor,
): Promise<HandmadeMapError[]> {
  const errors: HandmadeMapError[] = [];
  const seen = new Set<string>();
  const models = await gltfModels(manifest, (file) => fileText(urlFor(file)));
  for (const { index: i, file, siblings } of models) {
    for (const { path, outside } of siblings) {
      if (!outside && urlFor(path) !== undefined) continue;
      const key = `${file}\0${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      errors.push({
        code: "file-missing",
        file: path,
        message: outside
          ? t`${MANIFEST_FILE}: models[${i}] names the model "${file}", which points at "${path}" outside the map folder. Put the file in the folder and point at it there.`
          : t`${MANIFEST_FILE}: models[${i}] names the model "${file}", which needs the file "${path}", but the folder has no file with that name.`,
      });
    }
  }
  return errors;
}

/** What the reader takes, with the province image traced off the main thread. */
async function withTrace(
  { manifest, input }: { manifest: ResolvedManifest; input: HandmadeMapInput },
  cache: TraceCache,
): Promise<HandmadeMapInput> {
  if (!input.provinces) return input;
  const traced = await traceCached(
    input.manifest,
    traceInputOf(manifest, input.provinces),
    cache,
  );
  return { ...input, traced };
}

/** Decode a folder's images and run the reader on it. */
async function readFolder(
  manifestText: string,
  urlFor: UrlFor,
): Promise<HandmadeMapResult> {
  const decoded = await decodeFolder(manifestText, urlFor);
  if (!decoded.ok) return decoded;
  const read = readHandmadeMap(await withTrace(decoded, traces));
  const modelErrors = await missingModelFiles(decoded.manifest, urlFor);
  if (modelErrors.length === 0) return read;
  return {
    ok: false,
    errors: [...(read.ok ? [] : read.errors), ...modelErrors],
  };
}

/**
 * Decode a folder's images into what the reader takes, or say which image is
 * missing or cannot be opened.
 */
async function decodeFolder(
  manifestText: string,
  urlFor: UrlFor,
): Promise<
  | { ok: true; manifest: ResolvedManifest; input: HandmadeMapInput }
  | { ok: false; errors: HandmadeMapError[] }
> {
  const { manifest, errors } = parseManifest(manifestText);
  if (!manifest) return { ok: false, errors };

  // A starmap has no images, so only a land map is read for them.
  const land = manifest.kind === "space" ? undefined : landFiles(manifest);
  const missing: HandmadeMapError[] = [];
  const need = (
    what: "province image" | "picture",
    file: string,
  ): string | undefined => {
    const url = urlFor(file);
    if (url === undefined) {
      missing.push({
        code: "file-missing",
        file,
        message: missingFileMessage(what, file),
      });
    }
    return url;
  };
  // A map that asks for regions and names no province image has not had them
  // painted yet.
  let provincesUrl: string | undefined;
  if (land?.provinces !== undefined) {
    provincesUrl = need("province image", land.provinces);
  } else if (land) {
    missing.push({
      code: "file-missing",
      file: MANIFEST_FILE,
      message: unpaintedRegionsMessage(),
    });
  }
  const pictureUrl = land && need("picture", land.picture);
  if (land && (provincesUrl === undefined || pictureUrl === undefined)) {
    return { ok: false, errors: missing };
  }

  const unreadable: HandmadeMapError[] = [];
  const decode = async <T>(
    file: string,
    run: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await run();
    } catch {
      unreadable.push({
        code: "image-unreadable",
        file,
        message: t`"${file}" could not be opened as an image. Save it again as a PNG.`,
      });
      return undefined;
    }
  };
  // A heightmap the folder lacks is left for the reader to report as missing.
  const { heightmap } = manifest.files;
  const heightmapUrl = heightmap === undefined ? undefined : urlFor(heightmap);
  const scenarioFiles = new Set(
    [...manifest.provinces, ...manifest.locations].flatMap((l) =>
      l.scenario === undefined ? [] : [l.scenario],
    ),
  );
  // Started here so the files are fetched while the images decode.
  const scenarioReads = Promise.all(
    [...scenarioFiles].map(
      async (file): Promise<[string, string | undefined]> => [
        file,
        await fileText(urlFor(file)),
      ],
    ),
  );
  const { surround } = manifest.files;
  // A surround that cannot be used is a warning, so a failure here is not one
  // of the image errors above.
  const surroundSizes = Promise.all([
    surround && sizeIfImage(urlFor(surround.picture)),
    surround && sizeIfImage(urlFor(surround.heightmap)),
  ]);
  let provinces: Awaited<ReturnType<typeof decodeRgba>> | undefined;
  let picture: Awaited<ReturnType<typeof imageSize>> | undefined;
  let heights: Awaited<ReturnType<typeof imageSize>> | true = true;
  if (
    land?.provinces !== undefined &&
    provincesUrl !== undefined &&
    pictureUrl !== undefined
  ) {
    const provincesFile = land.provinces;
    const [decoded, size, heightSize] = await Promise.all([
      decode(provincesFile, () => decodeRgba(provincesUrl)),
      decode(land.picture, () => imageSize(pictureUrl)),
      heightmap === undefined || heightmapUrl === undefined
        ? Promise.resolve(true as const)
        : decode(heightmap, () => imageSize(heightmapUrl)),
    ]);
    if (!decoded || !size || !heightSize) {
      return { ok: false, errors: unreadable };
    }
    provinces = decoded;
    picture = size;
    heights = heightSize;
  }

  // A scenario file that is missing or would not read is left out, and the
  // reader says which location it belongs to.
  const scenarios: Record<string, string> = {};
  for (const [file, text] of await scenarioReads) {
    if (text !== undefined) scenarios[file] = text;
  }

  const [surroundPicture, surroundHeightmap] = await surroundSizes;
  return {
    ok: true,
    manifest,
    input: {
      manifest: manifestText,
      provinces,
      picture,
      heightmap: heights === true ? undefined : heights,
      surround: { picture: surroundPicture, heightmap: surroundHeightmap },
      urlFor,
      scenarios,
    },
  };
}

/** The size of an image, or undefined when it is absent or cannot be opened. */
async function sizeIfImage(
  url: string | undefined,
): Promise<{ width: number; height: number } | undefined> {
  if (url === undefined) return undefined;
  try {
    return await imageSize(url);
  } catch {
    return undefined;
  }
}

/** The text of a file in a map folder, or undefined when it cannot be read. */
async function fileText(url: string | undefined): Promise<string | undefined> {
  if (url === undefined) return undefined;
  try {
    const res = await fetch(url);
    return res.ok ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read one installed map into a galaxy. On failure the errors are the
 * reader's own, untouched. An id no map has is reported the same way.
 */
export async function loadHandmadeMap(id: string): Promise<HandmadeMapResult> {
  const { listed } = await listFolders();
  const found = listed.find((l) => l.summary.id === id);
  if (!found) {
    return {
      ok: false,
      errors: [
        {
          code: "file-missing",
          file: MANIFEST_FILE,
          message: t`No hand-made map with the id "${id}" is installed, and no installed game carries one. A game update may have removed it.`,
        },
      ],
    };
  }
  if (found.item) return readFolder(found.manifest, installedUrls(found.item));
  return readCarried(found.archive);
}

/**
 * The map editor's trace, apart from the session's, because each change to a
 * map is a new manifest and the session's cache keeps every one it is given.
 */
const editingTraces = latestTraceCache();

/**
 * Read an imported map for the map editor, as far as the reader's parts, so a
 * map with problems still has its regions and links to draw. When an image is
 * missing or cannot be opened the answer is the errors alone, with the
 * manifest's own problems beside them.
 */
export async function loadHandmadeMapForEditing(
  id: string,
): Promise<{ parts: HandmadeMapParts } | { errors: HandmadeMapError[] }> {
  const { items } = await conquestMapList({});
  const item = items.find((i) => i.source === "imported" && i.folder === id);
  if (!item) {
    return {
      errors: [
        {
          code: "file-missing",
          file: MANIFEST_FILE,
          message: t`No imported map has the id "${id}". Only a map you made or imported can be edited.`,
        },
      ],
    };
  }
  const urlFor = installedUrls(item);
  const decoded = await decodeFolder(item.manifest, urlFor);
  if (!decoded.ok) {
    // A refused manifest is all the decode reports, so it is not listed twice.
    const { manifest, errors } = parseManifest(item.manifest);
    return {
      errors: manifest ? [...errors, ...decoded.errors] : decoded.errors,
    };
  }
  const parts = readHandmadeMapParts(await withTrace(decoded, editingTraces));
  parts.errors.push(...(await missingModelFiles(decoded.manifest, urlFor)));
  return { parts };
}

/**
 * Write a zip of the imported map `id` to `dest`, holding `map.json` and the
 * files it uses, which Import map takes back.
 */
export async function exportHandmadeMap(
  id: string,
  dest: string,
): Promise<void> {
  const item = await importedFolder(id);
  if (!item) throw new Error(notImportedMessage(id));
  const { manifest, errors } = parseManifest(item.manifest);
  if (!manifest) throw new Error(errors.map((e) => e.message).join(" "));
  const urlFor = installedUrls(item);
  const names = await mapExportNames(manifest, item.files, (file) =>
    fileText(urlFor(file)),
  );
  await conquestMapExport({ id, dest, names });
}

/** The folder of the imported map `id`, whatever other map has that id. */
async function importedFolder(
  id: string,
): Promise<HandmadeMapItem | undefined> {
  const { items } = await conquestMapList({});
  return items.find((i) => i.source === "imported" && i.folder === id);
}

const notImportedMessage = (id: string) =>
  t`No imported map has the id "${id}". Only a map you made or imported can be exported.`;

/** Why a campaign export does not carry its hand-made map. */
export type UncarriedMapReason =
  /** The map is bundled, carried by a game, or not installed at all. These
   * reach a player another way, so nothing is said. */
  | "not-imported"
  /** The map has more files or more bytes than Import map takes. */
  | "too-large"
  /** The reader refuses the map, so the zip export would refuse it too. */
  | "invalid"
  /** A file could not be read. */
  | "unreadable";

/**
 * The files of the hand-made map `id` that a campaign export carries, as
 * `data:` URIs: the same files the map's zip export holds. Only a map the
 * player sees as their own imported one is carried, and only when the reader
 * accepts it, as the zip export asks.
 */
export async function carriedMapFiles(
  id: string,
): Promise<
  | { ok: true; map: { id: string; files: Record<string, string> } }
  | { ok: false; reason: UncarriedMapReason }
> {
  try {
    const { listed } = await listFolders({ pictures: false });
    const item = listed.find((l) => l.summary.id === id)?.item;
    if (item?.source !== "imported") {
      return { ok: false, reason: "not-imported" };
    }
    const read = await loadImportedHandmadeMap(id);
    if (!read.ok) return { ok: false, reason: "invalid" };
    const { manifest } = parseManifest(item.manifest);
    if (!manifest) return { ok: false, reason: "invalid" };
    const urlFor = installedUrls(item);
    const names = await mapExportNames(manifest, item.files, (file) =>
      fileText(urlFor(file)),
    );
    const { files } = await conquestMapFilesRead({ id, names });
    return { ok: true, map: { id, files } };
  } catch (e) {
    return {
      ok: false,
      reason: messageOf(e) === OVER_LIMITS ? "too-large" : "unreadable",
    };
  }
}

/** `maps::OVER_LIMITS` in the conquest plugin, which refuses with it. */
const OVER_LIMITS =
  "This map has too many files or is too large for Import map to take.";

/**
 * Read the imported map `id` as Import map reads a zip of it. A bundled map or
 * a game's map with the same id is listed in its place, so
 * {@link loadHandmadeMap} would read that one instead.
 */
export async function loadImportedHandmadeMap(
  id: string,
): Promise<HandmadeMapResult> {
  const item = await importedFolder(id);
  if (!item) {
    return {
      ok: false,
      errors: [
        {
          code: "file-missing",
          file: MANIFEST_FILE,
          message: notImportedMessage(id),
        },
      ],
    };
  }
  return readFolder(item.manifest, installedUrls(item));
}

/** The names of the images a land map has in its folder. */
function landImages(manifest: ResolvedManifest): string[] {
  const { provinces, picture } = landFiles(manifest);
  return provinces === undefined ? [picture] : [provinces, picture];
}

/**
 * Read a map a game carries. Its files are read out of the archive first, so
 * the reader gets URLs as it does for any other folder.
 */
async function readCarried(
  carried: ArchiveMapItem,
): Promise<HandmadeMapResult> {
  const reader = archiveReader;
  const { manifest, errors } = parseManifest(carried.manifest);
  if (!manifest || !reader) return { ok: false, errors };
  const wanted = new Set<string>([
    ...(manifest.kind === "space" ? [] : landImages(manifest)),
    ...(manifest.files.heightmap === undefined
      ? []
      : [manifest.files.heightmap]),
    ...[...manifest.provinces, ...manifest.locations].flatMap((l) =>
      l.scenario === undefined ? [] : [l.scenario],
    ),
    ...manifest.models.flatMap((m) =>
      "file" in m.model ? [m.model.file] : [],
    ),
  ]);
  const urls = new Map<string, string>();
  const failed: HandmadeMapError[] = [];
  // A surround that cannot be read must not stop the map, so it is not asked
  // for with the files above. The reader reports it as not in the folder.
  const { surround } = manifest.files;
  for (const file of surround ? [surround.picture, surround.heightmap] : []) {
    if (!carried.files.includes(file)) continue;
    const read = await reader.read(carried.game, carried.folder, file);
    if (read.ok) urls.set(file, read.url);
  }
  for (const file of wanted) {
    // A file the folder lacks is left for the reader to report as missing.
    if (!carried.files.includes(file)) continue;
    const read = await reader.read(carried.game, carried.folder, file);
    if (read.ok) urls.set(file, read.url);
    else failed.push(read.error);
  }
  if (failed.length > 0) return { ok: false, errors: failed };
  const read = await readFolder(carried.manifest, (file) => urls.get(file));
  if (!read.ok) return read;
  return {
    ...read,
    doc: {
      ...read.doc,
      handmade: {
        ...read.doc.handmade,
        mapId: read.doc.id,
        carriedBy: carried.game.name,
      },
    },
  };
}

export type HandmadeImportResult =
  /**
   * The map is installed. `skipped` counts zip entries that were left out, and
   * `warnings` is what is wrong but did not stop it.
   */
  | {
      status: "imported";
      id: string;
      doc: GalaxyDoc;
      skipped: number;
      warnings?: HandmadeMapError[];
    }
  /**
   * A map with this id is installed. Ask, then import again with `replace`.
   * `fingerprint` is the one the reader gave the map being imported.
   */
  | { status: "exists"; id: string; title: string; fingerprint?: string }
  /** The zip unpacked but the reader refused the map. Nothing was installed. */
  | { status: "invalid"; errors: HandmadeMapError[] }
  /** The zip itself was refused. `message` is a sentence for the player. */
  | { status: "refused"; message: string };

/**
 * Import a map from the zip at `zipPath`. The zip is unpacked into a staging
 * folder, read there, and installed only when the reader accepts it, so a
 * failed import leaves nothing behind and a failed replace leaves the installed
 * map as it was.
 */
export async function importHandmadeMap(
  zipPath: string,
  options: { replace?: boolean } = {},
): Promise<HandmadeImportResult> {
  let staged: StagedHandmadeMap;
  try {
    staged = await conquestMapStage({ path: zipPath });
  } catch (e) {
    return { status: "refused", message: messageOf(e) };
  }
  return installStaged(staged, options);
}

/**
 * Import a map a campaign export carries. `files` maps each file's name in the
 * map to a `data:` URI. Otherwise the same as {@link importHandmadeMap}.
 */
export async function importHandmadeMapFiles(
  files: Record<string, string>,
  options: { replace?: boolean } = {},
): Promise<HandmadeImportResult> {
  let staged: StagedHandmadeMap;
  try {
    staged = await conquestMapStageFiles({ files });
  } catch (e) {
    return { status: "refused", message: messageOf(e) };
  }
  return installStaged(staged, options);
}

/** Read a staged map, and install it when the reader accepts it. */
async function installStaged(
  staged: StagedHandmadeMap,
  options: { replace?: boolean },
): Promise<HandmadeImportResult> {
  const { token } = staged;
  let committed = false;
  try {
    const read = await readFolder(
      staged.manifest,
      urlsOf(staged.files, (file) => conquestMapStagingUrl(token, file)),
    );
    if (!read.ok) return { status: "invalid", errors: read.errors };
    // A map a game carries cannot be replaced, so an import with its id would
    // never be seen. The plugin refuses a bundled id the same way.
    const { listed } = await listFolders();
    const carried = listed.find(
      (l) => l.summary.id === read.doc.id && l.summary.source === "game",
    );
    if (carried) {
      const carriedBy = carried.summary.carriedBy ?? "";
      const mapId = read.doc.id;
      return {
        status: "refused",
        message: t`The game "${carriedBy}" carries a map with the id "${mapId}", and a map a game carries cannot be replaced. Change the id in ${MANIFEST_FILE} and import it again.`,
      };
    }

    const { status, id } = await conquestMapCommit({
      token,
      replace: options.replace ?? false,
    });
    if (status === "exists") {
      return {
        status: "exists",
        id,
        title: read.doc.title,
        fingerprint: read.doc.handmade?.fingerprint,
      };
    }
    committed = true;
    // The document read above points at the staging folder, which is gone
    // now. Read the installed copy. The trace is cached, so this is cheap.
    const installed = await loadHandmadeMap(id);
    if (!installed.ok) {
      // The map is installed but cannot be read back. Take it out again, so
      // "invalid" still means nothing was installed.
      try {
        await conquestMapRemove({ id });
      } catch (e) {
        const detail = messageOf(e);
        return {
          status: "refused",
          message: t`The map was installed as "${id}" but could not be read back, and taking it out again failed. Remove it on Operations. ${detail}`,
        };
      }
      return { status: "invalid", errors: installed.errors };
    }
    // A map imported over the same id is a different map, so its old picture
    // no longer shows it. A new one is taken when the map is next opened.
    await discardOperationPictures(`map:${id}`);
    return {
      status: "imported",
      id,
      doc: installed.doc,
      skipped: staged.skipped,
      warnings: installed.warnings,
    };
  } catch (e) {
    return { status: "refused", message: messageOf(e) };
  } finally {
    if (!committed) await conquestMapDiscard({ token }).catch(() => {});
  }
}

/** Remove an imported map. Throws for a bundled one, which cannot be removed. */
export async function removeHandmadeMap(id: string): Promise<void> {
  await conquestMapRemove({ id });
  await discardOperationPictures(`map:${id}`);
}

function messageOf(e: unknown): string {
  return describeError(e);
}
