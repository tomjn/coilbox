import type { MatchStats } from "./bindings";

/**
 * Match awards. A replay that recorded its game's own awards has those
 * (#5490). Any other has the ones the match stats file worked out from its
 * analysis (#5492, #5646).
 *
 * Awards go to engine teams. Every amount is in metal: no exchange rate between
 * metal and energy is agreed across games, so the two are never added.
 */

export type AwardId =
  | "economyKilled"
  | "fightingKilled"
  | "efficiency"
  | "produced"
  | "damageTaken"
  | "noKill"
  | "everything";

export interface AwardPlace {
  /** 1 is first. Teams with the same score share a place. */
  place: number;
  team: number;
  /** Metal, a ratio, damage or seconds, by award. A recorded award's is the
   *  game's own figure. Null for winning them all. */
  score: number | null;
}

export interface Award {
  id: AwardId;
  /** Never empty: an award nobody earned is not listed. */
  places: AwardPlace[];
}

export interface AnalysedAwards {
  awards: Award[];
  /** Finished enemy units destroyed that have no metal cost. */
  unpriced: number;
}

/** Where the shown awards came from. */
export type AwardSource = "recorded" | "analysis";

/**
 * The one place that picks which awards a replay shows. Awards a game recorded
 * in its replay win over ones worked out from its analysis, and the two are
 * never mixed.
 */
export function pickAwards(sources: {
  recorded: Award[] | null;
  analysed: Award[] | null;
}): { source: AwardSource; awards: Award[] } | null {
  if (sources.recorded?.length) {
    return { source: "recorded", awards: sources.recorded };
  }
  if (sources.analysed?.length) {
    return { source: "analysis", awards: sources.analysed };
  }
  return null;
}

/**
 * The awards a match stats file holds, in its order. Null for a file with no
 * awards part, which is one from before version 8 or one whose track named no
 * sides.
 */
export function awardsOf(stats: MatchStats): AnalysedAwards | null {
  const part = stats.awards;
  if (!part) return null;
  const awards: Award[] = [];
  part.award.forEach((id, i) => {
    let award = awards.at(-1);
    if (award?.id !== id) {
      award = { id, places: [] };
      awards.push(award);
    }
    award.places.push({
      place: part.place[i],
      team: part.team[i],
      score: part.score[i],
    });
  });
  return { awards, unpriced: part.unpriced };
}
