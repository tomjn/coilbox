import { stripVersion } from "../career/games";
import type { Version } from "../downloads/bindings";
import type { EnqueueInput } from "../downloads/DownloadQueueProvider";
import {
  isCommitTag,
  orderRapidVersions,
} from "../downloads/rapidVersionOrder";
import type { GameItem } from "./bindings";
import type { LibraryGame } from "./library";
import { sourceRequest } from "./libraryGames";

/** One rapid repository's versions, as its index on disk lists them. */
export interface RapidRepoVersions {
  /** The repository name, the part of a tag before the colon. */
  repo: string;
  /** Where the repository's index and packages are. */
  repoUrl: string;
  masterUrl: string;
  versions: Version[];
  /** Seconds since the index was fetched. */
  ageSecs: number;
}

export type VersionKind = "release" | "branch" | "snapshot";

/** One row of the game page's Versions tab (issue #4580). */
export interface GameVersionRow {
  key: string;
  version: string;
  /** The rapid tag, or the GitHub repo. Unset when no source lists it. */
  from?: string;
  /** The rapid package, for asking its server when it was published. */
  rapidPackage?: { repoUrl: string; md5: string };
  /** Unset when no source lists it. */
  kind?: VersionKind;
  /** The rapid package md5, or the release archive's file name. */
  pkg: string;
  /** The tags or packages a rapid version pulls in. */
  needs: string[];
  /** When a GitHub release was published. */
  date?: string;
  /** A GitHub archive's size in bytes. */
  size?: number;
  installed: boolean;
  /** The scanned game this row is, when it is on disk, for Remove. */
  installedItem?: GameItem;
  /** What Install queues. Null when the row cannot be fetched. */
  request: EnqueueInput | null;
}

export interface GameVersionTable {
  /** Named rapid tags and GitHub release archives. */
  rows: GameVersionRow[];
  /** Commit snapshots, which the tab folds behind one row. */
  snapshots: GameVersionRow[];
}

/**
 * A named tag that names a version, such as `zk:1.12.3` or `byar:v2`, is a
 * release. Any other named tag, such as `byar:stable`, moves with a branch.
 */
export function rapidKind(tag: string): VersionKind {
  if (isCommitTag(tag)) return "snapshot";
  const suffix = tag.slice(tag.indexOf(":") + 1);
  return /^v?\d/i.test(suffix) ? "release" : "branch";
}

/** "a91f…c3e2" for an md5. */
export function shortMd5(md5: string): string {
  return md5.length > 10 ? `${md5.slice(0, 4)}…${md5.slice(-4)}` : md5;
}

/** "byar:git:40ec00b" for a commit tag with a full hash. */
export function shortTag(tag: string): string {
  return tag.replace(/(:git:[0-9a-f]{7})[0-9a-f]+$/, "$1");
}

const fileOf = (path: string | undefined) =>
  path?.split(/[\\/]/).pop()?.toLowerCase();

/** The version part of a long game name, or the whole name when it has none. */
function versionOf(name: string): string {
  return name.slice(stripVersion(name).length).trim() || name;
}

/**
 * Where the game page goes after the Versions tab deletes `row`, or null to
 * stay. Deleting another version keeps the page, so several old versions can
 * be cleared in a row. Deleting the version the page shows moves to another
 * installed version, and to the catalogue only when none is left.
 */
export function afterVersionRemoved(
  row: GameVersionRow,
  current: string,
  installed: readonly GameItem[],
): string | null {
  const removed = row.installedItem?.name;
  if (removed && removed !== current) return null;
  const next = installed.find((g) => g.name !== current);
  return next
    ? `/library/games/${encodeURIComponent(next.name)}`
    : "/library/games";
}

/**
 * Every version the game's sources list: a row per named rapid tag, with the
 * commit snapshots set apart and the newest builds first, then a row per GitHub
 * release archive. A rapid row
 * is installed when the pool holds its package, and a GitHub row when its
 * archive is on disk. An installed version that no source lists, or whose source
 * could not be read, gets a row too.
 */
export function gameVersionRows(
  game: LibraryGame,
  rapid: readonly RapidRepoVersions[],
  writePath: string | undefined,
): GameVersionTable {
  const rows: GameVersionRow[] = [];
  const snapshots: GameVersionRow[] = [];
  for (const repo of rapid) {
    for (const v of orderRapidVersions(repo.versions)) {
      const installedItem = v.md5
        ? game.installed.find(
            (g) =>
              fileOf(g.primaryArchive.path) === `${v.md5.toLowerCase()}.sdp`,
          )
        : undefined;
      const row: GameVersionRow = {
        key: `rapid:${repo.masterUrl}:${v.tag}`,
        version: versionOf(v.name || v.tag),
        from: v.tag,
        rapidPackage: v.md5 ? { repoUrl: repo.repoUrl, md5: v.md5 } : undefined,
        kind: rapidKind(v.tag),
        pkg: shortMd5(v.md5),
        needs: v.depends,
        installed: v.installed || !!installedItem,
        installedItem,
        request: {
          kind: "rapid",
          label: v.name || game.title,
          args: { tag: v.tag, masterUrl: repo.masterUrl, writePath },
        },
      };
      (row.kind === "snapshot" ? snapshots : rows).push(row);
    }
  }
  for (const s of game.sources) {
    if (s.kind !== "github") continue;
    const installedItem = game.installed.find(
      (g) => g.primaryArchive.name.toLowerCase() === s.filename.toLowerCase(),
    );
    rows.push({
      key: `github:${s.repo}:${s.filename}`,
      version: s.version ?? s.tag ?? s.filename,
      from: s.repo ?? "GitHub",
      kind: "release",
      pkg: s.filename,
      needs: [],
      date: s.date,
      size: typeof s.size === "number" ? s.size : undefined,
      installed: s.installed,
      installedItem,
      request: writePath ? sourceRequest(s, game.title, writePath) : null,
    });
  }
  const listed = new Set(
    [...rows, ...snapshots].map((row) => row.installedItem?.name),
  );
  for (const g of game.installed) {
    if (listed.has(g.name)) continue;
    rows.push({
      key: `installed:${g.name}`,
      version: versionOf(g.name),
      pkg: g.primaryArchive.name,
      needs: [],
      size: g.primaryArchive.size,
      installed: true,
      installedItem: g,
      request: null,
    });
  }
  return { rows, snapshots };
}
