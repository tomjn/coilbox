import { t } from "@lingui/core/macro";
import { defineCommand } from "@picoframe/plugin-sdk";
import type { Channel } from "@tauri-apps/api/core";
import { withDownloadNotify } from "./downloadNotify";

/**
 * A live progress sample streamed during a download (mirrors the Rust
 * `DownloadProgress`). `totalBytes`/`percent` are null for indeterminate
 * transfers (chunked responses without a length, or archive extraction);
 * `bytesPerSec` is null when unknown (e.g. the pr-downloader sidecar).
 * `copying` is a distribution's bundled engine being copied into place, which
 * the queue draws the way it draws a download.
 */
export interface DownloadProgress {
  phase: "downloading" | "extracting" | "copying" | "done";
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  bytesPerSec: number | null;
}

/** A rapid repository from the master index. */
export interface Repo {
  name: string;
  url: string;
}

/** A downloadable content version within a repository. */
export interface Version {
  tag: string;
  /** The package md5, which the pool names its `.sdp` after. Empty if the index gave none. */
  md5: string;
  name: string;
  /** Tags or package names this version pulls in. */
  depends: string[];
  /** A `:git:` tag is a per-commit snapshot, any other tag a named release. */
  kind: "release" | "snapshot";
  /** True when `dataDir`'s pool holds a `.sdp` named after `md5`. */
  installed: boolean;
}

/**
 * Typed bindings to `plugin:coilbox-downloads|*`. The first `defineCommand`
 * argument is the Tauri ACL identifier (crate name minus `tauri-plugin-`), not
 * the npm package name. Argument keys are camelCase; Tauri maps them to the
 * crate's snake_case parameters.
 */
export const dlVersion = defineCommand<undefined, { version: string }>(
  "coilbox-downloads",
  "dl_version",
);

/**
 * Cancel a running download by the `opId` its start call was given. Trips the
 * backend cancel flag (reqwest transfers) and kills the sidecar child (rapid /
 * map / spring-engine downloads). No-op for an unknown/finished id.
 */
export const dlCancel = defineCommand<{ opId: string }, Record<string, never>>(
  "coilbox-downloads",
  "dl_cancel",
);

/**
 * Both rapid index commands answer from a disk copy when one exists and report
 * `ageSecs`, the time since it was fetched. `stale` marks a disk copy that has
 * not been fetched since the app started, which the caller shows and then asks
 * for again with `revalidate`. That fetches once per launch and falls back to
 * the disk copy when offline. `refresh` always fetches.
 */
export const dlRepos = defineCommand<
  { masterUrl?: string; refresh?: boolean; revalidate?: boolean },
  { repos: Repo[]; ageSecs: number; stale: boolean }
>("coilbox-downloads", "dl_repos");

export const dlVersions = defineCommand<
  {
    repoUrl: string;
    dataDir?: string;
    refresh?: boolean;
    revalidate?: boolean;
  },
  { versions: Version[]; ageSecs: number; stale: boolean }
>("coilbox-downloads", "dl_versions");

/**
 * The md5s of rapid packages a named tag points at, read off this machine's
 * pool. An installed `<md5>.sdp` missing from this is a commit snapshot.
 */
export const dlRapidReleaseArchives = defineCommand<
  { dataDir: string },
  { md5s: string[] }
>("coilbox-downloads", "dl_rapid_release_archives");

/**
 * When the server published each package in one rapid repository, as an HTTP
 * date keyed by md5. A package the server gives no date for is left out.
 */
export const dlRapidDates = defineCommand<
  { repoUrl: string; md5s: string[] },
  { dates: Record<string, string> }
>("coilbox-downloads", "dl_rapid_dates");

/** Raw start command WITHOUT the completion notification — for internal callers
 * that compose several attempts into one logical download (fallback chains),
 * which notify once themselves. Prefer the wrapped `dlDownload` elsewhere. */
export const dlDownloadRaw = defineCommand<
  {
    tag: string;
    masterUrl?: string;
    writePath?: string;
    /** Pass a stable id to make the download cancellable via `dlCancel`. */
    opId?: string;
    onProgress: Channel<DownloadProgress>;
  },
  { message: string; tag: string }
>("coilbox-downloads", "dl_download");
export const dlDownload = withDownloadNotify(dlDownloadRaw, (a) => a.tag);

/** A springfiles catalog entry (maps or games). Field names mirror the API. */
export interface SpringFile {
  springname: string;
  name: string;
  filename: string;
  category: string;
  size: number;
  /** The archive's MD5. Null or missing when the site gave none. */
  md5?: string | null;
  /** When the file was added, in the site's own time with no zone. Null on a
   * few old rows. */
  timestamp: string | null;
  mirrors: string[];
  /** Thumbnail/preview image URLs (may be empty, e.g. for games). */
  mapimages: string[];
  /** Map author + dimensions (from `metadata=1`); empty/0 for non-maps. */
  metadata: { author: string; width: number; height: number };
}

/** Full springfiles catalog for a category (`map` / `game`); filtered client-side. */
export const dlSpringfilesList = defineCommand<
  { category: string },
  { results: SpringFile[] }
>("coilbox-downloads", "dl_springfiles_list");

/** A platform-matched springfiles engine (one per version). */
export interface SpringfilesEngine {
  name: string;
  version: string;
  filename: string;
  size: number;
}

/**
 * springfiles engines for the current platform, deduped to one per version.
 * `listsThisPlatform` is false when springfiles publishes nothing for this kind
 * of machine, which tells an empty list from a permanently empty one.
 */
export const dlSpringfilesEngines = defineCommand<
  undefined,
  {
    engines: SpringfilesEngine[];
    platform: string;
    listsThisPlatform: boolean;
  }
>("coilbox-downloads", "dl_springfiles_engines");

/**
 * A map archive from the hakora.xyz mirror (Apache autoindex). No springname or
 * metadata — `url` is fetched directly via `dlDownloadFile`. `size` is Apache's
 * human-readable string (e.g. `6.9M`).
 */
export interface HakoraMap {
  filename: string;
  url: string;
  size: string;
}

/** The hakora.xyz maps mirror, as a flat file list. */
export const dlHakoraMaps = defineCommand<undefined, { maps: HakoraMap[] }>(
  "coilbox-downloads",
  "dl_hakora_maps",
);

/**
 * A map archive from the maps.evolutionrts.info mirror of maps first made for
 * Beyond All Reason. No springname, so `url` is fetched directly via
 * `dlDownloadFile`. `size` is in bytes.
 */
export interface EvolutionRtsMap {
  filename: string;
  url: string;
  size: number;
}

/** The maps.evolutionrts.info mirror, as a flat file list. */
export const dlEvolutionRtsMaps = defineCommand<
  undefined,
  { maps: EvolutionRtsMap[] }
>("coilbox-downloads", "dl_evolutionrts_maps");

/**
 * A Spring content archive (`.sd7`/`.sdz`) from a curated GitHub release repo. Like
 * `HakoraMap` it has no springname — `url` is fetched directly via `dlDownloadFile`.
 * `tag` is the release it came from.
 */
export interface ReleaseArchive {
  filename: string;
  url: string;
  size: number;
  tag: string;
  /** When that release was published, or null when GitHub gave no date. */
  publishedAt: string | null;
}

/** Content archives from an `owner/name` repo's recent GitHub releases, for the
 * curated map/game sources. */
export const dlGithubReleaseArchives = defineCommand<
  { repo: string },
  { archives: ReleaseArchive[] }
>("coilbox-downloads", "dl_github_release_archives");

/**
 * Download a map by spring name via the sidecar. `searchUrl` overrides
 * `PRD_HTTP_SEARCH_URL` (springrts default). The plugin refuses a search on
 * Beyond All Reason's servers.
 */
/** Raw start command WITHOUT the completion notification — for internal callers
 * that compose several attempts into one logical download (fallback chains),
 * which notify once themselves. Prefer the wrapped `dlDownloadMap` elsewhere. */
export const dlDownloadMapRaw = defineCommand<
  {
    springName: string;
    searchUrl?: string;
    writePath?: string;
    /** Pass a stable id to make the download cancellable via `dlCancel`. */
    opId?: string;
    onProgress: Channel<DownloadProgress>;
  },
  { message: string; springName: string }
>("coilbox-downloads", "dl_download_map");
export const dlDownloadMap = withDownloadNotify(
  dlDownloadMapRaw,
  (a) => a.springName,
);

/** Direct-download a file (e.g. a springfiles game mirror) into `destDir`. */
/** Raw start command WITHOUT the completion notification — for internal callers
 * that compose several attempts into one logical download (fallback chains),
 * which notify once themselves. Prefer the wrapped `dlDownloadFile` elsewhere. */
export const dlDownloadFileRaw = defineCommand<
  {
    url: string;
    destDir: string;
    filename: string;
    /**
     * The SHA-256 the file must have, as 64 hex characters. A file that does
     * not match is deleted and the call fails with a "Checksum mismatch"
     * error. Without it nothing is checked.
     */
    sha256?: string;
    /** Pass a stable id to make the download cancellable via `dlCancel`. */
    opId?: string;
    onProgress: Channel<DownloadProgress>;
  },
  { message: string; path: string }
>("coilbox-downloads", "dl_download_file");
export const dlDownloadFile = withDownloadNotify(
  dlDownloadFileRaw,
  (a) => a.filename,
);

/**
 * Lowercased filenames already present in `<path>/maps` and `/games` across every
 * given content root, for marking installed items. Compare against a source's
 * `filename` (lowercased).
 */
export const dlInstalledContent = defineCommand<
  { paths: string[] },
  { maps: string[]; games: string[] }
>("coilbox-downloads", "dl_installed_content");

/**
 * Register installed-engine directories so the sidecar prefers an engine's own
 * pr-downloader (which ships beside its complete DLL set) over coilbox's bundled
 * bootstrap copy. Pushed from content state whenever roots/engines change.
 */
export const dlSetEngineDirs = defineCommand<
  { dirs: string[] },
  Record<string, never>
>("coilbox-downloads", "dl_set_engine_dirs");

/** Report whether a folder can be written to. A read-only write root or portable
 * data dir silently blocks downloads and release updates. */
export const dlPathWritable = defineCommand<
  { path: string },
  { writable: boolean; error: string | null }
>("coilbox-downloads", "dl_path_writable");

/** Where an archive goes, as `dl_inspect_archive` and `dl_install_archive` say it. */
export interface ArchivePlan {
  kind: "game" | "map";
  fileName: string;
  /** The `games/` or `maps/` folder it is copied into. */
  destDir: string;
}

/**
 * Read the `.sdz` or `.sd7` at `path` and say whether it is a game or a map and
 * where it would be copied, without copying it. `gamesRoot` and `mapsRoot` are
 * the content folders chosen for each kind. Throws the reason when the file is
 * neither, has no folder chosen for its kind, or is already in that folder.
 */
export const dlInspectArchive = defineCommand<
  { path: string; gamesRoot?: string; mapsRoot?: string },
  ArchivePlan
>("coilbox-downloads", "dl_inspect_archive");

/**
 * Copy the archive at `path` into `games/` or `maps/` under the root for its
 * kind, leaving the original where it is. Runs every check
 * {@link dlInspectArchive} does again and never replaces a file.
 */
export const dlInstallArchive = defineCommand<
  {
    path: string;
    gamesRoot?: string;
    mapsRoot?: string;
    /** Delete the original once the copy is on disk. */
    moveOriginal?: boolean;
  },
  ArchivePlan & { path: string; moveError?: string }
>("coilbox-downloads", "dl_install_archive");

/**
 * Fetch a shared `coilbox://import?url=` payload as text over HTTPS from the
 * Rust side, bypassing the webview's CORS limits (issue #482). Enforces https, a
 * byte cap and a timeout, and rejects (throws the reason) on a non-200,
 * oversized, unreachable or timed-out response. Used by the deep-link import
 * handler, which runs the text through `identify()` before applying anything.
 */
export const dlFetchText = defineCommand<{ url: string }, { text: string }>(
  "coilbox-downloads",
  "dl_fetch_text",
);

/**
 * Fetch a followed preset pack's manifest as text (issue #1298). The Rust side
 * checks the host against the allowed list on every redirect, enforces https and a
 * byte cap, and rejects with a reason that names what it refused.
 */
export const dlFetchPresetPack = defineCommand<
  { url: string },
  { text: string }
>("coilbox-downloads", "dl_fetch_preset_pack");

/** A Recoil engine release matching the running platform. */
export interface EngineRelease {
  version: string;
  assetUrl: string;
  size: number;
  prerelease: boolean;
}

/** One build an official Recoil release publishes, in the hub's platform
 *  words (`amd64-linux`, `amd64-windows`, `arm64-macos`). */
export interface OfficialEngineBuild {
  version: string;
  platform: string;
}

/** Recoil engine releases for the current platform (empty on macOS). */
export const dlRecoilEngines = defineCommand<
  undefined,
  { releases: EngineRelease[]; platform: string }
>("coilbox-downloads", "dl_recoil_engines");

/** This machine's platform in the hub's words, or null where nobody builds an
 *  engine for it. Asks nobody. */
export const dlHubEnginePlatform = defineCommand<
  undefined,
  { platform: string | null }
>("coilbox-downloads", "dl_hub_engine_platform");

/** Every build the official Recoil releases publish, for every platform. */
export const dlRecoilOfficialBuilds = defineCommand<
  undefined,
  { builds: OfficialEngineBuild[] }
>("coilbox-downloads", "dl_recoil_official_builds");

/** Which hub build each engine folder in `paths` holds, in the same order,
 *  with null for a folder whose install recorded none. */
export const dlHubEngineRecords = defineCommand<
  { paths: string[] },
  { records: ({ sha256: string; listedAt: string } | null)[] }
>("coilbox-downloads", "dl_hub_engine_records");

/** Install a hub engine build into `<writePath>/engine/<version>/`, from the
 *  first of `sources` whose copy has the hub's `sha256`. Over a build already
 *  there it replaces the engine's files and keeps the player's, and records
 *  `sha256` and `listedAt` so a later replacement on the hub can be noticed. */
export const dlDownloadEngineHub = withDownloadNotify(
  defineCommand<
    {
      version: string;
      sources: string[];
      sha256: string;
      listedAt?: string;
      writePath: string;
      /** Pass a stable id to make the download phase cancellable via `dlCancel`. */
      opId?: string;
      onProgress: Channel<DownloadProgress>;
    },
    { message: string; path: string }
  >("coilbox-downloads", "dl_download_engine_hub"),
  (a) => {
    const version = a.version;
    return t`Engine ${version}`;
  },
);

/** What the hub needs to hear about an engine archive before an upload. */
export interface EngineUploadFacts {
  sha256: string;
  size: number;
  filename: string;
  kind: "engine";
  internal_name: "recoil";
  version: string;
  platform: string;
}

/**
 * Read an engine archive's facts from its name, its bytes and its listing.
 * Rejects with a sentence naming the problem: a name that is not
 * `recoil_<version>_<platform>.7z`, or an archive without the program its
 * platform starts.
 */
export const dlEngineUploadFacts = defineCommand<
  { path: string },
  { facts: EngineUploadFacts }
>("coilbox-downloads", "dl_engine_upload_facts");

/** Install a Recoil engine release into `<writePath>/engine/<version>/`. */
export const dlDownloadEngineRecoil = withDownloadNotify(
  defineCommand<
    {
      version: string;
      assetUrl: string;
      writePath: string;
      /** Pass a stable id to make the download phase cancellable via `dlCancel`. */
      opId?: string;
      onProgress: Channel<DownloadProgress>;
    },
    { message: string; path: string }
  >("coilbox-downloads", "dl_download_engine_recoil"),
  (a) => {
    const version = a.version;
    return t`Engine ${version}`;
  },
);

/** Download a classic Spring engine via the sidecar's `--download-engine`. */
export const dlDownloadEngineSpring = withDownloadNotify(
  defineCommand<
    {
      version: string;
      writePath?: string;
      /** Pass a stable id to make the download cancellable via `dlCancel`. */
      opId?: string;
      onProgress: Channel<DownloadProgress>;
    },
    { message: string; version: string }
  >("coilbox-downloads", "dl_download_engine_spring"),
  (a) => {
    const version = a.version;
    return t`Engine ${version}`;
  },
);
