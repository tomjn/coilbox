import type { GameRef } from "../conquest/model";
import {
  normalizeGameIdentity,
  sameGameFamily,
  stripVersionSuffix,
} from "../content/resolveContent";

/**
 * Whether a version is a development build, which Beyond All Reason and
 * Balanced Annihilation publish as "test-7183-001edc3".
 */
export function isTestBuild(version: string): boolean {
  return /^test-/i.test(version.trim());
}

/**
 * How far a version can be trusted as a release: 0 for none (no version, or a
 * dev checkout whose modinfo says "$VERSION"), 1 for a test build, 2 for
 * anything else.
 */
function versionTier(version: string): 0 | 1 | 2 {
  const v = version.trim();
  if (v === "" || v.startsWith("$")) return 0;
  return isTestBuild(v) ? 1 : 2;
}

/**
 * Compare two game version strings. A version ranks by tier first, so a test
 * build is below any release, as nothing says it is newer (issue #4992), and a
 * game with no real version is below both. Within a tier the comparison is
 * segment-wise (numeric segments compare as numbers, the rest lexically), so
 * "1.10" > "1.9" and "test-26575" > "test-9999". Returns <0, 0 or >0.
 */
export function compareGameVersions(a: string, b: string): number {
  const tier = versionTier(a) - versionTier(b);
  if (tier !== 0) return tier;
  const split = (v: string) => v.split(/(\d+)/).filter((s) => s !== "");
  const as = split(a);
  const bs = split(b);
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const x = as[i] ?? "";
    const y = bs[i] ?? "";
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) - Number(y);
    return x < y ? -1 : 1;
  }
  return 0;
}

/** The minimal shape of an installed game this helper needs (structural
 * subset of `GameItem` from content bindings, to keep this module pure).
 * `shortname` and `version` are read from modinfo metadata. */
export interface InstalledGame {
  name: string;
  info: Record<string, string>;
  /** Dependencies no installed archive satisfies. Absent reads as none known. */
  missingDependencies?: string[];
}

// A game with no modinfo shortname is referred to by its name, as the setup
// forms write it.
const shortnameOf = (g: InstalledGame) =>
  (g.info.shortname ?? g.name).trim().toLowerCase();

const newestFirst = <T extends InstalledGame>(a: T, b: T) =>
  compareGameVersions(b.info.version ?? "", a.info.version ?? "");

/**
 * The installed games a {@link GameRef} can mean, newest version first. A game
 * must share the ref's shortname. When the ref pins a name, it must also be the
 * same game as that name (`sameGameFamily`), so another archive that happens to
 * share the shortname, such as "Zero-K Benchmark v3" beside "Zero-K v1.14.10.1",
 * is never a version of it (issue #3465).
 */
export function candidateGames<T extends InstalledGame>(
  game: GameRef,
  installed: T[],
): T[] {
  const want = game.shortname.trim().toLowerCase();
  const pinned = game.pinnedName;
  return installed
    .filter(
      (g) =>
        shortnameOf(g) === want && (!pinned || sameGameFamily(g.name, pinned)),
    )
    .sort(newestFirst);
}

/**
 * Resolve a {@link GameRef} against the installed games, for display and for
 * reading a game's data. An exact `pinnedName` match wins, then the newest
 * installed version of the same game. A ref with no pinned name does not say
 * which game it means, so when the candidates are different games this returns
 * `undefined` rather than guess. Launching goes through {@link decideLaunchGame}.
 */
export function resolveGameByShortname<T extends InstalledGame>(
  game: GameRef,
  installed: T[],
): T | undefined {
  if (game.pinnedName) {
    const pinned = installed.find((g) => g.name === game.pinnedName);
    if (pinned) return pinned;
  }
  const candidates = candidateGames(game, installed);
  if (!game.pinnedName) {
    const families = new Set(
      candidates.map((g) => normalizeGameIdentity(stripVersionSuffix(g.name))),
    );
    if (families.size > 1) return undefined;
  }
  return candidates[0];
}

/** What a battle does about the game its run or galaxy names. */
export type LaunchGameDecision<T extends InstalledGame> =
  /** Launch `game`. `pin` is set when the run named no game and exactly one
   *  was installed, so the caller stores that name. */
  | { kind: "ready"; game: T; pin?: string }
  /** The run names no game and several could be meant. Ask, newest first. */
  | { kind: "choose"; candidates: T[] }
  /** The pinned game is gone but another version of it is installed. */
  | { kind: "continue"; pinnedName: string; newer: T }
  /** The pinned game is installed and a newer version of it has appeared. */
  | { kind: "upgrade"; current: T; newer: T }
  /** Nothing installed matches. `name` is what the gate says is missing. */
  | { kind: "missing"; name: string };

/**
 * Which installed game a battle launches, without ever changing the game a run
 * uses unasked (issue #3465). Only a pinned name that is installed, or the sole
 * candidate of an unpinned run, launches straight away. `declinedUpdate` is the
 * newer version the player already said no to.
 */
export function decideLaunchGame<T extends InstalledGame>(
  game: GameRef,
  installed: T[],
  declinedUpdate?: string,
): LaunchGameDecision<T> {
  const candidates = candidateGames(game, installed);
  if (game.pinnedName) {
    const current = installed.find((g) => g.name === game.pinnedName);
    if (current) {
      // A release is not an upgrade on a test build the player chose, since
      // nothing says it is newer. A test build to another test build is. A
      // game with no real version is never an upgrade to anything.
      const currentTier = versionTier(current.info.version ?? "");
      const newer = candidates.find((g) => {
        const tier = versionTier(g.info.version ?? "");
        return (
          g.name !== current.name &&
          tier > 0 &&
          (currentTier === 0 || tier === currentTier) &&
          compareGameVersions(
            g.info.version ?? "",
            current.info.version ?? "",
          ) > 0
        );
      });
      return newer && newer.name !== declinedUpdate
        ? { kind: "upgrade", current, newer }
        : { kind: "ready", game: current };
    }
    return candidates.length > 0
      ? { kind: "continue", pinnedName: game.pinnedName, newer: candidates[0] }
      : { kind: "missing", name: game.pinnedName };
  }
  if (candidates.length === 0) return { kind: "missing", name: game.shortname };
  if (candidates.length === 1) {
    return { kind: "ready", game: candidates[0], pin: candidates[0].name };
  }
  return { kind: "choose", candidates };
}

/** A question the player answers before a battle can launch, about which
 * installed game the run uses (issue #3465). */
export type GameOffer<T extends InstalledGame = InstalledGame> = Extract<
  LaunchGameDecision<T>,
  { kind: "choose" | "continue" | "upgrade" }
>;

/** What the player answered, for the caller to store on the run. */
export interface GameChoice {
  /** The full name of the game the run now uses. */
  pinnedName?: string;
  /** The newer version the player said no to, so it is not offered again. */
  declinedUpdate?: string;
}

/** The installed versions of one game. */
export interface GameVersions<T extends InstalledGame = InstalledGame> {
  /** Every installed version, newest first. */
  versions: [T, ...T[]];
  /** The newest version. Absent when nothing says which that is. */
  latest?: T;
}

/**
 * Group installed games into one entry per game, in the order each game first
 * appears. Versions of a game share a shortname and are `sameGameFamily`, as in
 * {@link candidateGames}. `latest` is absent when the two highest versions tie
 * or the highest has no number, such as a dev checkout's "$VERSION".
 */
export function groupGameVersions<T extends InstalledGame>(
  installed: readonly T[],
): GameVersions<T>[] {
  const groups = new Map<string, [T, ...T[]]>();
  for (const game of installed) {
    const key = JSON.stringify([
      shortnameOf(game),
      normalizeGameIdentity(stripVersionSuffix(game.name)),
    ]);
    const group = groups.get(key);
    if (group) group.push(game);
    else groups.set(key, [game]);
  }
  return [...groups.values()].map((versions) => {
    versions.sort(newestFirst);
    const [newest, next] = versions;
    const version = newest.info.version ?? "";
    const numbered = versionTier(version) > 0 && /\d/.test(version);
    const tied = next !== undefined && newestFirst(newest, next) === 0;
    return numbered && !tied ? { versions, latest: newest } : { versions };
  });
}
