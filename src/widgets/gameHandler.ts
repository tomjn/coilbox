/**
 * The widget handler an installed game runs, and the widgets the game ships,
 * read from its archives through unitsync and kept for the session.
 */

import { appFileIO } from "@/blueprint/fileIO";
import {
  type GameItem,
  unitsyncArchiveFile,
  unitsyncArchiveTree,
  unitsyncArchiveWidgets,
  unitsyncEngineConfig,
} from "@/content/bindings";
import { type GameWidget, readWidgets, widgetMembers } from "./gameWidgets";
import { recogniseHandler, type WidgetHandler } from "./handlers";
import { detailLevelIn, newConfigFile } from "./widgetConfig";
import type { GameHandler } from "./widgetList";

/** Handlers already recognised this session, keyed by
 *  `dataDir::enginePath::` and every archive the game reads, because the
 *  handler can come from any of them. An archive's files do not change under a
 *  name. */
const handlerCache = new Map<string, GameHandler["handler"]>();

/** Archive file lists already read this session, keyed by
 *  `dataDir::enginePath::archive`, because most games share their dependency
 *  archives and each needs listing only once. */
const treeCache = new Map<string, readonly string[]>();

async function archiveFiles(
  enginePath: string,
  dataDir: string,
  archive: string,
): Promise<readonly string[]> {
  const key = `${dataDir}::${enginePath}::${archive}`;
  const cached = treeCache.get(key);
  if (cached) return cached;
  const tree = await unitsyncArchiveTree({ enginePath, dataDir, archive });
  const files = tree.files.map((f) => f.path);
  treeCache.set(key, files);
  return files;
}

/** The key a game's archives are cached under. The game's own archive and
 *  the ones it depends on are one tree to the engine, and a game built on
 *  another can take its handler and widgets from that one. */
function gameKey(enginePath: string, dataDir: string, game: GameItem): string {
  const archives = [game.primaryArchive, ...game.dependencyArchives];
  return `${dataDir}::${enginePath}::${archives.map((a) => a.name).join("::")}`;
}

/** The archive each of the game's files is read from: the first to have it. */
async function fileOwners(
  enginePath: string,
  dataDir: string,
  game: GameItem,
): Promise<Map<string, string>> {
  const owner = new Map<string, string>();
  for (const archive of [game.primaryArchive, ...game.dependencyArchives]) {
    for (const f of await archiveFiles(enginePath, dataDir, archive.name)) {
      if (!owner.has(f)) owner.set(f, archive.name);
    }
  }
  return owner;
}

/**
 * Reads the text files of a game by their paths in small letters. It answers null for one that no
 * archive of the game has, and throws when the archives or the file cannot be read.
 */
export async function gameTextReader(
  enginePath: string,
  dataDir: string,
  game: GameItem,
): Promise<(path: string) => Promise<string | null>> {
  const owner = await fileOwners(enginePath, dataDir, game);
  if (owner.size === 0) throw new Error(`${game.name} has no files`);
  const places = new Map<string, { file: string; archive: string }>();
  for (const [file, archive] of owner)
    if (!places.has(file.toLowerCase()))
      places.set(file.toLowerCase(), { file, archive });
  return async (path) => {
    const place = places.get(path);
    if (!place) return null;
    const read = await unitsyncArchiveFile({ enginePath, dataDir, ...place });
    if (read.kind !== "text" || read.text === undefined)
      throw new Error(read.failure ?? `${path} is not a text`);
    return read.text;
  };
}

export async function handlerOf(
  enginePath: string,
  dataDir: string,
  game: GameItem,
): Promise<GameHandler["handler"]> {
  const key = gameKey(enginePath, dataDir, game);
  const cached = handlerCache.get(key);
  if (cached !== undefined) return cached;
  const owner = await fileOwners(enginePath, dataDir, game);
  const handler = await recogniseHandler([...owner.keys()], async (file) => {
    const archive = owner.get(file);
    if (!archive) return null;
    const read = await unitsyncArchiveFile({
      enginePath,
      dataDir,
      archive,
      file,
    });
    return read.kind === "text" ? (read.text ?? null) : null;
  });
  handlerCache.set(key, handler);
  return handler;
}

/**
 * What a new config file for `game` starts as, from the source of its handler.
 * Null when the handler's needs cannot be worked out.
 */
export async function newConfigText(
  enginePath: string,
  dataDir: string,
  game: GameItem,
  handler: WidgetHandler,
): Promise<string | null> {
  if (handler.config.shape === "nested") {
    return newConfigFile(handler.config, null, 2);
  }
  const owner = await fileOwners(enginePath, dataDir, game);
  const entry = [...owner].find(
    ([path]) => path.toLowerCase() === handler.source,
  );
  if (!entry) return null;
  const [file, archive] = entry;
  const read = await unitsyncArchiveFile({
    enginePath,
    dataDir,
    archive,
    file,
  });
  const source = read.kind === "text" ? (read.text ?? null) : null;
  if (!source?.includes("lastWidgetDetailLevel")) {
    return newConfigFile(handler.config, source, 2);
  }
  const { configPath } = await unitsyncEngineConfig({ enginePath, dataDir });
  const settings = configPath ? await appFileIO.read(configPath) : null;
  return newConfigFile(handler.config, source, detailLevelIn(settings));
}

/** Game widgets already read this session, keyed like {@link handlerCache}
 *  and the handler that loads them. */
const widgetCache = new Map<
  string,
  Promise<{ widgets: GameWidget[]; errors: string[] }>
>();

/**
 * The widgets `game` ships that `handler` loads, each with what its
 * `GetInfo()` declares (issue #4857), and why an archive could not be read.
 */
export function gameWidgetsOf(
  enginePath: string,
  dataDir: string,
  game: GameItem,
  handler: WidgetHandler,
): Promise<{ widgets: GameWidget[]; errors: string[] }> {
  const key = `${gameKey(enginePath, dataDir, game)}::${handler.id}`;
  const cached = widgetCache.get(key);
  if (cached) return cached;
  const read = (async () => {
    const owner = await fileOwners(enginePath, dataDir, game);
    const widgets: GameWidget[] = [];
    const errors: string[] = [];
    for (const [archive, members] of widgetMembers(owner, handler)) {
      const out = await unitsyncArchiveWidgets({
        enginePath,
        dataDir,
        archive,
        files: members.map((m) => m.path),
      });
      widgets.push(...readWidgets(members, archive, out.files));
      // unitsync reports warnings beside a read that worked. Only a read that
      // found nothing has its errors to show.
      if (out.files.length === 0) errors.push(...out.errors);
    }
    return { widgets, errors };
  })();
  widgetCache.set(key, read);
  // A read that failed, or found an archive it could not open, is tried again
  // next time rather than kept.
  read.then(
    ({ errors }) => {
      if (errors.length > 0) widgetCache.delete(key);
    },
    () => widgetCache.delete(key),
  );
  return read;
}
