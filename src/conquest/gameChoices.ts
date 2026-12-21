import { withoutGeneratedGames } from "@/lib/generatedGames";
import {
  normalizeGameIdentity,
  stripVersionSuffix,
} from "../content/resolveContent";
import { compareGameVersions } from "../play/installedGames";
import { getGameMatcher } from "../profile/profile";

interface ScannedGame {
  name: string;
  info: Record<string, string>;
}

/** What makes two installed archives the same game in a form: the modinfo
 * shortname and the name without its version. */
export function gameChoiceKey(g: ScannedGame): string {
  return `${(g.info.shortname ?? g.name).trim().toLowerCase()}|${normalizeGameIdentity(stripVersionSuffix(g.name))}`;
}

/**
 * The games a Conquest form offers, one entry per game, with the newest
 * installed version standing for it. A game is its shortname and its name
 * without the version, so an archive that only shares the shortname (Zero-K
 * Benchmark v3 beside Zero-K) is its own entry (issue #3465). The profile's
 * game filter narrows the list, and coilbox's own generated games are never
 * offered: a campaign fought in the unit builder's scratch game is not a
 * campaign.
 */
export function conquestGameChoices<
  G extends ScannedGame & { primaryArchive: { name: string } },
>(scanned: readonly G[]): G[] {
  const matcher = getGameMatcher();
  const games = withoutGeneratedGames(scanned);
  const byShort = new Map<string, G>();
  for (const g of games) {
    if (matcher && !matcher(g.name)) continue;
    const short = (g.info.shortname ?? g.name).trim();
    if (!short) continue;
    const key = gameChoiceKey(g);
    const existing = byShort.get(key);
    if (
      !existing ||
      compareGameVersions(g.info.version ?? "", existing.info.version ?? "") > 0
    ) {
      byShort.set(key, g);
    }
  }
  return [...byShort.values()].sort((a, b) => a.name.localeCompare(b.name));
}
