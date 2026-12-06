import type { MatchStats } from "./bindings";

/**
 * Where each player's economy let them down (#5657), read from the `economy`
 * part of a replay's match stats file: the figures the Economy tab shows for
 * each team, and the stretches the timeline's Stalls lane draws.
 */

/** A stretch's `kind` in the file. */
const KIND = {
  metalStall: 0,
  energyStall: 1,
  metalExcess: 2,
  energyExcess: 3,
  idleFactory: 4,
} as const;

/** What a bar in the Stalls lane stands for. Losses to full storage have no
 *  bar, because they run for much of most matches. */
export type EconomyStretchKind = "metal" | "energy" | "factory";

const LANE_KIND: Partial<Record<number, EconomyStretchKind>> = {
  [KIND.metalStall]: "metal",
  [KIND.energyStall]: "energy",
  [KIND.idleFactory]: "factory",
};

/** One team's figures. Times are in frames, and shares run from 0 to 1. */
export interface EconomyFigures {
  team: number;
  /** Null when the file names the resource figures in `missing`. */
  stalled: { metal: number; energy: number } | null;
  /** What was lost to full storage. Null as `stalled` is. */
  lost: { metal: number; energy: number } | null;
  /** Null for a team that never had a factory. */
  idleFactory: { frames: number; share: number } | null;
  /** The average share of builder time with no work, or null for a team that
   *  never had a builder. */
  idleBuilders: number | null;
}

/** Each team's figures, in the file's team order, or null for a file with no
 *  `economy` part. */
export function economyFigures(stats: MatchStats): EconomyFigures[] | null {
  const economy = stats.economy;
  if (!economy) return null;
  const pair = (
    part: { metal: number[]; energy: number[] } | undefined,
    i: number,
  ) => (part ? { metal: part.metal[i], energy: part.energy[i] } : null);
  return economy.teams.map((team, i) => {
    const factory = economy.factoryFrames[i];
    const builder = economy.builderFrames[i];
    return {
      team,
      stalled: pair(economy.stallFrames, i),
      lost: pair(economy.excess, i),
      idleFactory:
        factory > 0
          ? {
              frames: economy.idleFactoryFrames[i],
              share: economy.idleFactoryFrames[i] / factory,
            }
          : null,
      idleBuilders: builder > 0 ? economy.idleBuilderFrames[i] / builder : null,
    };
  });
}

/** A stall or an idle factory, from `start` to the first frame after it. */
export interface EconomyStretch {
  kind: EconomyStretchKind;
  team: number;
  start: number;
  end: number;
}

/** The stalls and idle factories of `teams`, by start. */
export function economyStretches(
  stats: MatchStats,
  teams: ReadonlySet<number>,
): EconomyStretch[] {
  const s = stats.economy?.stretches;
  if (!s) return [];
  const out: EconomyStretch[] = [];
  s.team.forEach((team, i) => {
    const kind = LANE_KIND[s.kind[i]];
    if (kind && teams.has(team))
      out.push({ kind, team, start: s.start[i], end: s.end[i] });
  });
  return out.sort((a, b) => a.start - b.start);
}
