/**
 * The units of the game a document is written for.
 *
 * A mode that puts units on the map has to offer the units that game has,
 * resolved the same way the scene resolves the models it draws them with: the
 * scan the launcher uses, keyed by the game name the document carries. It is a
 * hook of its own rather than part of `useScenarioUnits` because a picker needs
 * the list and not the layer, and because groups (#761) and base bases (#762)
 * ask the same question.
 *
 * Both reads are cached per target for the session, so every mode asking is one
 * read rather than one each.
 */

import { usePreferredTarget } from "@/play/config";
import { compareGameVersions } from "@/play/installedGames";
import type { UnitDatasetEntry } from "./bindings";
import { useUnitsyncScan, useUnitsyncUnitDataset } from "./config";
import { sameGameFamily } from "./resolveContent";

export interface GameUnits {
  /** Every unit the game has, unsorted. Empty until it has been read. */
  units: UnitDatasetEntry[];
  /** A read is in flight, so an empty list is not yet an answer. */
  loading: boolean;
  /** The game is not among the installed content, so there are no units to
   *  offer and there never will be until it is installed. */
  gameMissing: boolean;
  /** The archive the units came out of, which is also what a model read of one
   *  of them has to be made against. Undefined until the game is found. */
  archive?: string;
  /** The folder or file the archive is at, which is where a lego export of a
   *  unit into this game is recorded against. Undefined until the game is found. */
  folder?: string;
  /** The installed game the name resolved to. The name asked for when that
   *  build is here, and another build of the same game when it is not, so a
   *  caller can say which one it is really looking at. */
  resolved?: string;
}

/** One list, so that a game with no units read answers the same one each
 *  render and what is worked out from it stays put. */
const NO_UNITS: UnitDatasetEntry[] = [];

/** The minimal shape of an installed game this needs, a structural subset of
 *  `GameItem` from the content bindings. */
interface Installed {
  name: string;
  info: Record<string, string>;
}

/**
 * The installed game a document's game belongs to: the build it names, and
 * failing that the newest build of the same game by modinfo shortname.
 *
 * The fallback is what keeps a document usable as its game moves on. A game
 * that releases weekly leaves every document naming a build nobody has any
 * more, and treating that as "you have not got this game" would eventually be
 * wrong about all of them. The shortname is the part modinfo keeps stable
 * across releases, so it is what recognises them as the same game.
 *
 * A document with no shortname gets no fallback rather than a loose one: an
 * empty shortname would otherwise match every game whose modinfo has none.
 */
export function gameForIdentity<T extends Installed>(
  games: readonly T[],
  name: string,
  shortname?: string,
): T | undefined {
  const exact = games.find((g) => g.name === name);
  if (exact) return exact;
  const want = shortname?.trim().toLowerCase();
  if (!want) return undefined;
  const sharing = games.filter(
    (g) => (g.info.shortname ?? "").trim().toLowerCase() === want,
  );
  // Zero-K Benchmark ships as `ZK` like Zero-K, so a game of the same name
  // comes before any other that only shares the shortname.
  const family = sharing.filter((g) => sameGameFamily(g.name, name));
  let newest: T | undefined;
  for (const game of family.length > 0 ? family : sharing) {
    if (
      !newest ||
      compareGameVersions(game.info.version ?? "", newest.info.version ?? "") >
        0
    ) {
      newest = game;
    }
  }
  return newest;
}

/**
 * `shortname` is the layout's modinfo shortname, and passing it is what turns
 * on the fallback above. A caller that has none, or that means one exact build
 * and nothing else, leaves it out and gets the exact match it always got.
 */
export function useGameUnits(gameName: string, shortname?: string): GameUnits {
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const game = gameForIdentity(scan.data?.games ?? [], gameName, shortname);
  const { dataset, status } = useUnitsyncUnitDataset(
    target?.enginePath,
    target?.dataDir,
    game?.primaryArchive.name,
  );

  return {
    units: dataset?.units ?? NO_UNITS,
    loading: scan.loading || status === "loading",
    gameMissing: !!gameName && !!scan.data && !game,
    archive: game?.primaryArchive.name,
    folder: game?.primaryArchive.path,
    resolved: game?.name,
  };
}
