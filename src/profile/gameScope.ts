import { isGeneratedGame } from "@/lib/generatedGames";
import { getGameMatcher } from "./profile";

interface ScannedGame {
  name: string;
  primaryArchive: { name: string };
  dependencyArchives?: readonly { name: string }[];
}

/**
 * The scanned games a screen may have selected under the profile's `gameFilter`.
 * A screen that picks or restores a game resolves it against this list, so a
 * saved game the filter excludes is never the selection (issue #5829).
 *
 * A game coilbox generated has a name of its own that no filter matches, so it
 * counts when it is built on a game the filter allows.
 */
export function withinGameFilter<T extends ScannedGame>(
  games: readonly T[],
): T[] {
  const match = getGameMatcher();
  if (!match) return [...games];
  const allowed = new Set(
    games.filter((g) => match(g.name)).map((g) => g.primaryArchive.name),
  );
  return games.filter(
    (g) =>
      match(g.name) ||
      (isGeneratedGame(g.primaryArchive.name) &&
        !!g.dependencyArchives?.some((d) => allowed.has(d.name))),
  );
}
