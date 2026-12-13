import {
  loadGithubGameRepos,
  loadSuggestedGames,
  type SuggestedDownload,
  type SuggestedGame,
} from "@/content/branding";
import {
  GAME_REPOS,
  type GameRepo,
  mergeGameRepos,
  repoForKey,
} from "@/downloads/gameRepos";
import type { GameDownloadSource } from "./facts";

/**
 * Where a game coilbox's catalog curates can be fetched from, as the facts
 * body carries it (issue #2954).
 *
 * Only what a `suggested.games[]` entry names for the game's own branding entry.
 * A `githubGameRepos` `nameKey` is a name prefix rather than an identity, so it
 * is never used to guess a source: the hub would offer the link to everybody.
 */

export interface DownloadCatalog {
  games: readonly SuggestedGame[];
  repos: readonly GameRepo[];
}

export async function loadDownloadCatalog(): Promise<DownloadCatalog> {
  const [games, repos] = await Promise.all([
    loadSuggestedGames(),
    loadGithubGameRepos(),
  ]);
  return { games, repos: mergeGameRepos(repos, GAME_REPOS) };
}

// The hub's limits and patterns, from `Download.php` in coilbox-hub. One source
// it cannot read is a 400 for the whole game, units and all.
const MAX_DOWNLOADS = 12;
const MAX_VALUE = 512;
const MAX_DETAIL = 256;
const RAPID = /^[^\s:]+:[^\s:]+$/u;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const FILENAME = /^[^\s/\\]+$/u;
/** An http or https address with a host the hub accepts. */
const WEB_URL =
  /^https?:[/\\]*(?:[^/\\?#]*@)?[^\s<>^|%/\\?#@:]+(?::\d*)?(?:[/\\?#]|$)/i;

/** The order `gameSourceOrder` tries: GitHub, then a mirror, then rapid. */
const ORDER = { github: 0, url: 1, rapid: 2 };

function sourceOf(
  download: SuggestedDownload,
  repos: readonly GameRepo[],
): GameDownloadSource | null {
  switch (download.kind) {
    case "rapid": {
      const value = download.tag?.trim() ?? "";
      return RAPID.test(value) ? { kind: "rapid", value } : null;
    }
    case "url": {
      const value = download.url?.trim() ?? "";
      const filename = download.filename?.trim() ?? "";
      return WEB_URL.test(value) &&
        filename.length <= MAX_DETAIL &&
        FILENAME.test(filename)
        ? { kind: "url", value, filename }
        : null;
    }
    case "github": {
      const value = (
        download.repo ??
        repoForKey([...repos], download.sourceKey ?? "") ??
        ""
      ).trim();
      const asset = download.asset?.trim() ?? "";
      if (!REPO.test(value) || asset.length > MAX_DETAIL) return null;
      return { kind: "github", value, ...(asset ? { asset } : {}) };
    }
    // A map is not somewhere a game comes from.
    default:
      return null;
  }
}

/** The sources for the game whose branding entry is `entryId`, best first. */
export function gameDownloads(
  entryId: string | undefined,
  { games, repos }: DownloadCatalog,
): GameDownloadSource[] {
  if (!entryId) return [];
  const sources = new Map<string, GameDownloadSource>();
  for (const game of games) {
    if (game.entryId !== entryId) continue;
    const source = sourceOf(game.download, repos);
    if (source && source.value.length <= MAX_VALUE) {
      sources.set(JSON.stringify(source), source);
    }
  }
  return [...sources.values()]
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
    .slice(0, MAX_DOWNLOADS);
}
