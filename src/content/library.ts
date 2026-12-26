import { createGameResolver, stripVersion } from "../career/games";
import type {
  EvolutionRtsMap,
  HakoraMap,
  ReleaseArchive,
  SpringFile,
} from "../downloads/bindings";
import { isBlockedGame } from "../downloads/blockedGames";
import type { QueueItem } from "../downloads/DownloadQueueProvider";
import {
  type DownloadHistory,
  downloadKey,
  recordsFor,
} from "../downloads/downloadHistory";
import type { HubGame } from "../hub/api";
import { compareGameVersions } from "../play/installedGames";
import type { GameItem, MapItem, ScanResult } from "./bindings";
import {
  githubGameUpdate,
  type RapidTagState,
  type RapidUpdate,
  rapidGameUpdate,
} from "./updates";

/**
 * Where a game or map stands for the player.
 *
 * - `installed`: on disk, and some catalogue lists it.
 * - `update`: on disk, and a catalogue has a newer version (games only).
 * - `downloading` / `queued`: the download queue holds it.
 * - `available`: a catalogue lists it and it is not on disk.
 * - `local`: on disk, and no catalogue lists it.
 * - `noSource`: the hub lists it with no download, and no mirror has it.
 */
export type LibraryState =
  | "installed"
  | "update"
  | "downloading"
  | "queued"
  | "available"
  | "local"
  | "noSource";

export type LibrarySourceKind =
  | "springfiles"
  | "hakora"
  | "evolutionrts"
  | "github";

/** One archive a mirror index offers for a game or map. */
export interface LibrarySource {
  kind: LibrarySourceKind;
  /** The `owner/name` repo, for a GitHub release archive. */
  repo?: string;
  filename: string;
  /** The direct address. Springfiles lists every mirror in `mirrors`. */
  url?: string;
  /** Every springfiles mirror, best first. */
  mirrors?: string[];
  /** The springfiles spring name, which pr-downloader fetches by. */
  springName?: string;
  /** Bytes, or the mirror's own text for hakora. */
  size?: number | string;
  /** The GitHub release tag. */
  tag?: string;
  /** When the source says the archive was published. */
  date?: string;
  /** The version read from a game archive's name. */
  version?: string;
  /** Springfiles map art and metadata. */
  thumb?: string;
  author?: string;
  width?: number;
  height?: number;
  /** This archive is on disk. */
  installed: boolean;
}

/**
 * Which queue item holds a game or map, and how it stands. Progress is left
 * out because it changes many times a second: read it from the queue by
 * `identity`.
 */
export type LibraryDownload = Pick<
  QueueItem,
  "id" | "identity" | "status" | "error"
>;

export interface LibraryGame {
  /** The hub shortname, or the game's name without its version, lower case. */
  id: string;
  title: string;
  state: LibraryState;
  /** Every scanned version, newest first. Empty when not installed. */
  installed: GameItem[];
  hub?: HubGame;
  sources: LibrarySource[];
  /**
   * The newest GitHub release the game is not on, or a mirror's archive with a
   * higher version than the newest installed.
   */
  update?: LibrarySource;
  /** The rapid tag the game was fetched from now points at a new package. */
  rapidUpdate?: RapidUpdate;
  /** The queue's item for this game, running or not. */
  download?: LibraryDownload;
  /**
   * The `id` of the installed game this one is a mutator of, which is the game
   * at the bottom of its chain of dependencies. Unset for a game that depends on
   * no other installed game, and for a mutator whose parent is not installed.
   * A hub game that is not installed gets it from the hub's `base_game`, when
   * that game is installed.
   */
  parent?: string;
}

export interface LibraryMap {
  /** The spring name, or the archive name without its extension. */
  id: string;
  state: LibraryState;
  /** The scan's entry. Missing for a map only the disk listing found. */
  installed?: MapItem;
  /** The map's archive is on disk, whether or not the scan has read it. */
  onDisk: boolean;
  sources: LibrarySource[];
  download?: LibraryDownload;
}

/** A mirror index that has been read, as the merge takes it. */
export type LoadedCatalogue =
  | { source: "springfiles"; kind: "map" | "game"; entries: SpringFile[] }
  | { source: "hakora"; entries: HakoraMap[] }
  | { source: "evolutionrts"; entries: EvolutionRtsMap[] }
  | {
      source: "github";
      kind: "map" | "game";
      repo: string;
      entries: ReleaseArchive[];
    };

export interface LibraryInput {
  /** The unitsync scan, or null before it lands. */
  scan: Pick<ScanResult, "games" | "maps"> | null;
  /** Lowercased archive names on disk across every content root. */
  files: { maps: readonly string[]; games: readonly string[] } | null;
  hubGames: readonly HubGame[] | null;
  catalogues: readonly LoadedCatalogue[];
  queue: readonly QueueItem[];
  /** Where each item came from, so a rapid game's tag is known. */
  history?: DownloadHistory;
  /** What each rapid tag points at now, for the tags the history names. */
  rapidVersions?: Readonly<Record<string, RapidTagState>>;
  /** Download keys of games whose updates the player turned off (issue #4580). */
  updatesOff?: ReadonlySet<string>;
}

export interface Library {
  games: LibraryGame[];
  maps: LibraryMap[];
  /**
   * Lowercased archive names on disk or in the scan. One archive is installed
   * when its name is in here, which is the one test every page uses.
   */
  installedFiles: { maps: Set<string>; games: Set<string> };
}

const lc = (s: string) => s.toLowerCase();
const stem = (filename: string) => filename.replace(/\.(sd7|sdz|sdd)$/i, "");
/**
 * What two file names of one map share: the name without its extension, in
 * lower case, and without a v in front of the version. Springfiles has
 * `all_that_glitters_v1.2.sd7` where beyond-all-reason/Maps has
 * `all_that_glitters_1.2.sd7`, and a folder and an archive of one map differ
 * by extension (issue #4657). A space and an underscore are the same, because
 * the scan names a map's archive by its spring name, `1 Pass Greenland Redux
 * v3`, where hakora has `1_pass_greenland_redux_v3.sd7`.
 */
const matchKey = (filename: string) =>
  lc(stem(filename))
    .replace(/\s/g, "_")
    .replace(/(?<=[_-])v(?=\d)/g, "");

/**
 * A name in the raw disk listing that may have a record of its own: a Spring
 * archive, and not a hidden file. The listing is every file in the folder, so
 * without this `.DS_Store` became a game (issue #4646). Names the scan gives
 * are never tested, because a rapid game's archive name has no extension.
 */
const isArchiveName = (name: string) =>
  !name.startsWith(".") && /\.(sdz|sd7|sdd)$/i.test(name);
/** A version compares the same with or without a leading v. */
const bareVersion = (v: string) => v.trim().replace(/^v(?=\d)/i, "");

function sourceKind(item: QueueItem): "map" | "game" | null {
  switch (item.kind) {
    case "map":
    case "mapAnySource":
      return "map";
    case "game":
    case "rapid":
    case "hubGame":
      return "game";
    case "file":
      if (item.args.destDir.endsWith("/maps")) return "map";
      if (item.args.destDir.endsWith("/games")) return "game";
      return null;
    default:
      return null;
  }
}

/** The running item over a waiting one, and either over a settled one. */
function pick(
  held: LibraryDownload | undefined,
  next: QueueItem,
): LibraryDownload {
  const rank = (i: LibraryDownload) =>
    i.status === "active" ? 2 : i.status === "queued" ? 1 : 0;
  if (held && rank(next) < rank(held)) return held;
  const { id, identity, status, error } = next;
  return { id, identity, status, error };
}

function stateOf(
  installed: boolean,
  listed: boolean,
  download: LibraryDownload | undefined,
  update: boolean,
  noSource: boolean,
): LibraryState {
  if (download?.status === "active") return "downloading";
  if (download?.status === "queued") return "queued";
  if (installed) return update ? "update" : listed ? "installed" : "local";
  return noSource ? "noSource" : "available";
}

/** Lowercased archive names the unitsync scan gives. */
function scannedFilesOf(input: LibraryInput): Library["installedFiles"] {
  const maps = new Set<string>();
  const games = new Set<string>();
  for (const m of input.scan?.maps ?? []) {
    for (const a of m.archives) maps.add(lc(a.name));
    if (m.fileName) maps.add(lc(m.fileName));
  }
  for (const g of input.scan?.games ?? []) {
    games.add(lc(g.primaryArchive.name));
  }
  return { maps, games };
}

function installedFilesOf(
  input: LibraryInput,
  scanned: Library["installedFiles"],
): Library["installedFiles"] {
  return {
    maps: new Set([...(input.files?.maps.map(lc) ?? []), ...scanned.maps]),
    games: new Set([...(input.files?.games.map(lc) ?? []), ...scanned.games]),
  };
}

function buildGames(
  input: LibraryInput,
  installedFiles: Set<string>,
  scannedFiles: Set<string>,
): LibraryGame[] {
  const scanned = input.scan?.games ?? null;
  const resolver = createGameResolver(scanned);
  const records = new Map<string, LibraryGame>();
  /** An archive name, lowercased, to the record it belongs to. */
  const byFile = new Map<string, string>();
  /** A hub title's key to the hub game's key, so a mirror's name finds it. */
  const aliases = new Map<string, string>();

  const record = (id: string, title: string): LibraryGame => {
    let r = records.get(id);
    if (!r) {
      r = { id, title, state: "available", installed: [], sources: [] };
      records.set(id, r);
    }
    return r;
  };
  const keyOfName = (name: string) => {
    const id = resolver.byName(name);
    return { key: aliases.get(id.key) ?? id.key, title: id.title };
  };

  const mutators = mutatorNames(scanned ?? []);
  /** The key the resolver gives an installed mutator to its record's key. */
  const mutatorKeys = new Map<string, string>();
  const gameKeys = new Set<string>();
  for (const g of scanned ?? []) {
    // A mutator is never another version of its base game, even when its name
    // starts with the base's, so it gets a record of its own.
    const isMutator = mutators.has(g.name);
    const id = isMutator
      ? { key: lc(g.name), title: g.name }
      : resolver.byName(g.name);
    if (isMutator) mutatorKeys.set(resolver.byName(g.name).key, id.key);
    else gameKeys.add(id.key);
    record(id.key, id.title).installed.push(g);
    byFile.set(lc(g.primaryArchive.name), id.key);
  }

  for (const h of input.hubGames ?? []) {
    let id = resolver.byShortname(h.shortname);
    if (!id.installed) {
      const byTitle = resolver.byName(h.title);
      if (byTitle.installed) id = byTitle;
      else aliases.set(byTitle.key, id.key);
    }
    // The hub's entry for an installed mutator joins the mutator's record.
    const mutatorKey = gameKeys.has(id.key)
      ? undefined
      : mutatorKeys.get(id.key);
    const r = record(mutatorKey ?? id.key, id.installed ? id.title : h.title);
    r.hub = h;
  }

  const addSource = (name: string, source: LibrarySource) => {
    const file = lc(source.filename);
    const found = byFile.get(file);
    const { key, title } = found ? { key: found, title: "" } : keyOfName(name);
    const r = record(key, title);
    r.sources.push({
      ...source,
      version: name.slice(stripVersion(name).length).trim() || undefined,
    });
    if (!found) byFile.set(file, key);
  };

  for (const c of input.catalogues) {
    if (c.source === "springfiles" && c.kind === "game") {
      for (const f of c.entries) {
        // The index loader already drops these. This keeps one from becoming an
        // update or a download when a caller hands the library an index it read
        // some other way (issue #4780).
        if (isBlockedGame(f)) continue;
        addSource(f.springname || f.name, {
          kind: "springfiles",
          filename: f.filename,
          springName: f.springname,
          url: f.mirrors[0],
          mirrors: f.mirrors,
          size: f.size,
          date: f.timestamp ?? undefined,
          installed: installedFiles.has(lc(f.filename)),
        });
      }
    } else if (c.source === "github" && c.kind === "game") {
      for (const a of c.entries) {
        addSource(stem(a.filename).replace(/_/g, " "), {
          kind: "github",
          repo: c.repo,
          filename: a.filename,
          url: a.url,
          size: a.size,
          tag: a.tag,
          date: a.publishedAt ?? undefined,
          installed: installedFiles.has(lc(a.filename)),
        });
      }
    }
  }

  // An archive on disk that neither the scan nor a catalogue accounts for
  // gets a record of its own.
  const onDisk = new Set<string>();
  for (const file of installedFiles) {
    let key = byFile.get(file);
    if (!key) {
      if (!scannedFiles.has(file) && !isArchiveName(file)) continue;
      const id = keyOfName(stem(file).replace(/_/g, " "));
      key = record(id.key, id.title).id;
      byFile.set(file, key);
    }
    onDisk.add(key);
  }

  const rapidTags = new Map<string, string>();
  for (const r of records.values()) {
    for (const d of r.hub?.downloads ?? []) {
      if (d.kind === "rapid") rapidTags.set(d.value, r.id);
    }
  }
  for (const item of input.queue) {
    if (sourceKind(item) !== "game") continue;
    let key: string | undefined;
    if (item.kind === "rapid") {
      // A rapid tag names a game only through the hub's download list. Other
      // tags are AIs and the like.
      key = rapidTags.get(item.args.tag);
      if (!key) continue;
    } else if (item.kind === "file") key = byFile.get(lc(item.args.filename));
    else if (item.kind === "hubGame" && item.args.shortname) {
      const id = resolver.byShortname(item.args.shortname).key;
      if (records.has(id)) key = id;
    }
    if (!key) {
      const name = item.kind === "game" ? item.args.gameName : item.label;
      key = keyOfName(name).key;
    }
    const r = records.get(key);
    if (r) r.download = pick(r.download, item);
    else if (item.status === "active" || item.status === "queued") {
      record(key, item.label).download = pick(undefined, item);
    }
  }

  for (const r of records.values()) {
    r.installed.sort((a, b) =>
      compareGameVersions(
        bareVersion(b.info.version ?? ""),
        bareVersion(a.info.version ?? ""),
      ),
    );
    r.update = githubGameUpdate(r.sources);
    const keys = new Set([
      `game:${r.id}`,
      downloadKey("game", r.title),
      ...r.installed.map((g) => downloadKey("game", g.name)),
    ]);
    r.rapidUpdate = rapidGameUpdate(
      recordsFor(input.history ?? {}, ...keys),
      input.rapidVersions ?? {},
    );
    // A GitHub release is judged above by its archives. A mirror that names no
    // release is judged by the version in the archive's name.
    const newest = r.installed[0]?.info.version;
    if (newest && !r.update) {
      for (const s of r.sources) {
        if (s.kind === "github" || s.installed || !s.version) continue;
        const ahead =
          compareGameVersions(bareVersion(s.version), bareVersion(newest)) > 0;
        const best =
          !r.update?.version ||
          compareGameVersions(
            bareVersion(s.version),
            bareVersion(r.update.version),
          ) > 0;
        if (ahead && best) r.update = s;
      }
    }
    if (!r.title) r.title = r.installed[0]?.name ?? r.id;
    const updatesOff = [...keys].some((k) => input.updatesOff?.has(k));
    r.state = stateOf(
      r.installed.length > 0 || onDisk.has(r.id),
      !!r.hub || r.sources.length > 0,
      r.download,
      !updatesOff && (!!r.update || !!r.rapidUpdate),
      r.sources.length === 0 && r.hub?.downloads.length === 0,
    );
  }
  assignParents(records.values(), scanned ?? []);
  for (const r of records.values()) {
    if (r.installed.length > 0 || r.parent || !r.hub?.base_game) continue;
    const base = records.get(resolver.byShortname(r.hub.base_game).key);
    if (!base || base === r || base.installed.length === 0) continue;
    r.parent = base.parent ?? base.id;
  }
  return [...records.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The scanned name of each game that depends on another scanned game: a
 * mutator, since the engine has no mutator type. A dependency names a game by
 * its name or its archive name, which are the two forms the scan reports.
 */
export function mutatorNames(scanned: readonly GameItem[]): Set<string> {
  const owner = ownersOf(scanned);
  return new Set(
    scanned
      .filter((g) => directParent(g, owner) !== undefined)
      .map((g) => g.name),
  );
}

/** Lowercased game name and archive name to the game's scanned name. */
function ownersOf(scanned: readonly GameItem[]): Map<string, string> {
  const owner = new Map<string, string>();
  for (const g of scanned) {
    owner.set(lc(g.name), g.name);
    owner.set(lc(g.primaryArchive.name), g.name);
  }
  return owner;
}

/** The scanned name of the first other game `g` depends on. */
function directParent(
  g: GameItem,
  owner: ReadonlyMap<string, string>,
): string | undefined {
  // A saved list can predate the field.
  for (const d of g.dependencyArchives ?? []) {
    const parent = owner.get(lc(d.name));
    if (parent && parent !== g.name) return parent;
  }
  return undefined;
}

/**
 * The scanned name of the game at the bottom of each game's chain of
 * dependencies, keyed by the scanned name of the game on top. A game with no
 * installed dependency, whose dependencies are all missing, or that is part of a
 * loop, has no entry.
 */
function chainBottoms(scanned: readonly GameItem[]): Map<string, string> {
  const owner = ownersOf(scanned);
  const direct = new Map<string, string>();
  for (const g of scanned) {
    const parent = directParent(g, owner);
    if (parent) direct.set(g.name, parent);
  }
  const bottoms = new Map<string, string>();
  for (const g of scanned) {
    const seen = new Set([g.name]);
    let bottom = direct.get(g.name);
    while (bottom && direct.has(bottom) && !seen.has(bottom)) {
      seen.add(bottom);
      bottom = direct.get(bottom);
    }
    if (bottom && !seen.has(bottom)) bottoms.set(g.name, bottom);
  }
  return bottoms;
}

/**
 * The base game of each mutator among the scanned games: the game at the bottom
 * of its chain of dependencies, keyed by the mutator's scanned name. The hub
 * facts sweep reads its base shortname from this, so the hub and the library
 * agree on what a mutator's parent is.
 */
export function baseGames(scanned: readonly GameItem[]): Map<string, GameItem> {
  const byName = new Map(scanned.map((g) => [g.name, g]));
  const bases = new Map<string, GameItem>();
  for (const [name, bottom] of chainBottoms(scanned)) {
    const base = byName.get(bottom);
    if (base) bases.set(name, base);
  }
  return bases;
}

/**
 * Sets `parent` on every mutator's record: the record of the game at the bottom
 * of its chain of dependencies. A game whose dependencies are all missing, or
 * that is part of a loop, has no parent.
 */
function assignParents(
  records: Iterable<LibraryGame>,
  scanned: readonly GameItem[],
): void {
  const recordOf = new Map<string, LibraryGame>();
  for (const r of records) {
    for (const g of r.installed) recordOf.set(g.name, r);
  }
  for (const [name, bottom] of chainBottoms(scanned)) {
    const mutator = recordOf.get(name);
    const base = recordOf.get(bottom);
    if (mutator && base && base !== mutator) mutator.parent = base.id;
  }
}

function buildMaps(
  input: LibraryInput,
  installedFiles: Set<string>,
  scannedFiles: Set<string>,
): LibraryMap[] {
  const records = new Map<string, LibraryMap>();
  const byFile = new Map<string, string>();
  /** The same files by `matchKey`, for a name that is not in `byFile`. */
  const byMatchKey = new Map<string, string>();
  const link = (file: string, key: string) => {
    byFile.set(file, key);
    if (!byMatchKey.has(matchKey(file))) byMatchKey.set(matchKey(file), key);
  };

  const record = (id: string): LibraryMap => {
    let r = records.get(lc(id));
    if (!r) {
      r = { id, state: "available", onDisk: false, sources: [] };
      records.set(lc(id), r);
    }
    return r;
  };

  for (const m of input.scan?.maps ?? []) {
    const r = record(m.name);
    r.installed ??= m;
    for (const a of m.archives) {
      link(lc(a.name), lc(m.name));
      // unitsync names a map's archive by its versioned name, and only the path
      // carries the file name, which need not match: voidborn_rift.sd7.
      const file = a.path?.split(/[\\/]/).pop();
      if (file) link(lc(file), lc(m.name));
    }
    if (m.fileName) link(lc(m.fileName), lc(m.name));
  }

  // Springfiles names its maps, so it goes first and the mirrors that only
  // give a file name can find the spring name through it.
  const ordered = [...input.catalogues].sort(
    (a, b) =>
      Number(b.source === "springfiles") - Number(a.source === "springfiles"),
  );
  const add = (springName: string | undefined, source: LibrarySource) => {
    const file = lc(source.filename);
    // A spring name is exact, so only a mirror that gives none is matched by
    // stem. Springfiles lists both `bridge_1` and `bridge_v1` as maps.
    const found =
      byFile.get(file) ??
      (springName ? lc(springName) : byMatchKey.get(matchKey(file)));
    const r = found
      ? (records.get(found) ?? record(springName ?? stem(source.filename)))
      : record(stem(source.filename));
    r.sources.push(source);
    link(file, lc(r.id));
  };
  for (const c of ordered) {
    if (c.source === "springfiles" && c.kind === "map") {
      for (const f of c.entries) {
        add(f.springname, {
          kind: "springfiles",
          filename: f.filename,
          springName: f.springname,
          url: f.mirrors[0],
          mirrors: f.mirrors,
          size: f.size,
          date: f.timestamp ?? undefined,
          thumb: f.mapimages[0],
          author: f.metadata.author || undefined,
          width: f.metadata.width || undefined,
          height: f.metadata.height || undefined,
          installed: installedFiles.has(lc(f.filename)),
        });
      }
    } else if (c.source === "hakora" || c.source === "evolutionrts") {
      for (const f of c.entries) {
        add(undefined, {
          kind: c.source,
          filename: f.filename,
          url: f.url,
          size: f.size,
          installed: installedFiles.has(lc(f.filename)),
        });
      }
    } else if (c.source === "github" && c.kind === "map") {
      for (const a of c.entries) {
        add(undefined, {
          kind: "github",
          repo: c.repo,
          filename: a.filename,
          url: a.url,
          size: a.size,
          tag: a.tag,
          date: a.publishedAt ?? undefined,
          installed: installedFiles.has(lc(a.filename)),
        });
      }
    }
  }

  for (const file of installedFiles) {
    const key =
      byFile.get(file) ??
      (isArchiveName(file) ? byMatchKey.get(matchKey(file)) : undefined);
    if (key) {
      const r = records.get(key);
      if (r) r.onDisk = true;
      continue;
    }
    if (!scannedFiles.has(file) && !isArchiveName(file)) continue;
    const r = record(stem(file));
    r.onDisk = true;
    link(file, lc(r.id));
  }

  for (const item of input.queue) {
    if (sourceKind(item) !== "map") continue;
    const key =
      item.kind === "map"
        ? lc(item.args.springName)
        : item.kind === "mapAnySource"
          ? lc(item.args.mapName)
          : item.kind === "file"
            ? (byFile.get(lc(item.args.filename)) ??
              byMatchKey.get(matchKey(item.args.filename)) ??
              lc(stem(item.args.filename)))
            : undefined;
    if (!key) continue;
    const r = records.get(key);
    if (r) r.download = pick(r.download, item);
    else if (item.status === "active" || item.status === "queued") {
      const name =
        item.kind === "map"
          ? item.args.springName
          : item.kind === "mapAnySource"
            ? item.args.mapName
            : item.label;
      record(name).download = pick(undefined, item);
    }
  }

  for (const r of records.values()) {
    r.state = stateOf(
      !!r.installed || r.onDisk,
      r.sources.length > 0,
      r.download,
      false,
      false,
    );
  }
  return [...records.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * One record per game and per map, merging the scan, the disk listing, the hub
 * games list, the mirror indexes and the download queue.
 *
 * A map is known by its spring name. A mirror that gives only a file name is
 * matched through the scan's archives and springfiles' file names, and falls
 * back to the file name without its extension. A game is known by its hub
 * shortname, or by its name without the version (see `createGameResolver`). A
 * mirror's game name meets the hub's entry through the hub title.
 */
export function buildLibrary(input: LibraryInput): Library {
  const scanned = scannedFilesOf(input);
  const installedFiles = installedFilesOf(input, scanned);
  return {
    games: buildGames(input, installedFiles.games, scanned.games),
    maps: buildMaps(input, installedFiles.maps, scanned.maps),
    installedFiles,
  };
}
