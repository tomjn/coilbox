import type { MatchStats } from "./bindings";

/**
 * Each team's figures at one frame of a match stats file (#5648), for the
 * replay page's stats grid and the panels that read the same file at the same
 * clock: the side comparison (#5658) and the army panel (#5649).
 *
 * The rules are the hub's (`MatchFigures` in coilbox-hub, its
 * `docs/replay-stats.md`), so the two grids agree on the same replay. Values are
 * in metal. Army is offence and defence, economy is economy, and other is every
 * other class, including any added later. Units is the running sum of `built`,
 * so finished units only. Lost is every kills row for the team. Killed is the
 * rows whose `killerTeam` is the team and whose `team` is another.
 */

export const FIGURE_COLUMNS = [
  "total",
  "army",
  "economy",
  "other",
  "units",
  "lost",
  "valueLost",
  "killed",
  "valueKilled",
] as const;
export type FigureColumn = (typeof FIGURE_COLUMNS)[number];

/** A team's figures. Null where the file has no part to count it from. */
export type TeamFigures = Record<FigureColumn, number | null>;

/** The columns where fewer is better. */
export const LOW_IS_GOOD: ReadonlySet<string> = new Set(["lost", "valueLost"]);

const GROUPS: Record<string, "army" | "economy"> = {
  offence: "army",
  defence: "army",
  economy: "economy",
};

/**
 * Each of `teams`' figures as they stood at the end of `frame`. A team the
 * file never mentions has zeros. A file with no kills part, as version 1 has
 * none, has null for the loss and kill columns, and one with no value part has
 * null for the value columns.
 */
export function figuresAt(
  stats: MatchStats,
  frame: number,
  teams: readonly number[],
): Map<number, TeamFigures> {
  const out = new Map<number, TeamFigures>();
  for (const team of teams) {
    const row = {} as TeamFigures;
    for (const c of FIGURE_COLUMNS) row[c] = 0;
    if (!stats.value)
      Object.assign(row, {
        total: null,
        army: null,
        economy: null,
        other: null,
      });
    if (!stats.composition) row.units = null;
    if (!stats.kills)
      Object.assign(row, {
        lost: null,
        valueLost: null,
        killed: null,
        valueKilled: null,
      });
    out.set(team, row);
  }
  const add = (team: number | null, column: FigureColumn, by: number) => {
    const row = team === null ? undefined : out.get(team);
    if (row && row[column] !== null) row[column] = (row[column] as number) + by;
  };

  const value = stats.value;
  if (value) {
    const samples = value.alive.metal[0]?.[0]?.length ?? 0;
    if (samples > 0) {
      const i = Math.max(
        0,
        Math.min(
          samples - 1,
          Math.floor((frame - stats.firstFrame) / value.step),
        ),
      );
      value.teams.forEach((team, t) => {
        value.classes.forEach((klass, c) => {
          const worth = value.alive.metal[t][c][i];
          add(team, GROUPS[klass] ?? "other", worth);
          add(team, "total", worth);
        });
      });
    }
  }

  const composition = stats.composition;
  if (composition)
    for (
      let r = 0;
      r < composition.frame.length && composition.frame[r] <= frame;
      r++
    )
      add(composition.team[r], "units", composition.built[r]);

  const kills = stats.kills;
  if (kills)
    for (let r = 0; r < kills.frame.length && kills.frame[r] <= frame; r++) {
      const team = kills.team[r];
      const killer = kills.killerTeam[r];
      add(team, "lost", 1);
      add(team, "valueLost", kills.metal[r]);
      // A unit killed by its own team is a loss and not a kill.
      if (killer !== null && killer !== team) {
        add(killer, "killed", 1);
        add(killer, "valueKilled", kills.metal[r]);
      }
    }
  return out;
}

/**
 * Where each value stands among the others, from 0 for the worst to 1 for the
 * best. A null value, or a column where every value is the same, is 0.
 */
export function shades(
  values: readonly (number | null | undefined)[],
  lowIsGood: boolean,
): number[] {
  const known = values.filter((v): v is number => typeof v === "number");
  if (known.length === 0) return values.map(() => 0);
  const low = Math.min(...known);
  const high = Math.max(...known);
  return values.map((v) => {
    if (typeof v !== "number" || high === low) return 0;
    const share = (v - low) / (high - low);
    return lowIsGood ? 1 - share : share;
  });
}

/** The strongest a cell's green gets, for the best team. The hub's figure. */
const MOST_SHADE = 0.35;

/** A cell's background for a shade: green, stronger for the better teams. */
export function shadeColour(shade: number): string | undefined {
  return shade <= 0
    ? undefined
    : `rgb(16 185 129 / ${Math.round(shade * MOST_SHADE * 1000) / 1000})`;
}
