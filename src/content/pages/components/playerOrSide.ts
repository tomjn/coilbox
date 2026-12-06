import { t } from "@lingui/core/macro";
import type { Roster, RosterRow } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";

/** The names of a roster row's seats, joined. */
export function seatNames(row: RosterRow): string {
  return row.seats
    .map((s) =>
      s.kind === "player" ? s.player.name : s.ai.shortName || s.ai.name || "AI",
    )
    .join(", ");
}

/** A choice of one player's team, or every team on a side. */
export interface PlayerOrSide {
  value: string;
  label: string;
  /** The side's name, which groups the choices in a list. */
  group: string;
  teams: Set<number>;
}

/**
 * The roster's players with a team in `have`, grouped by side, as the Units
 * tab and the Stalls lane offer them. A side of more than one such player can
 * be chosen whole, ahead of its players.
 */
export function playerOrSideChoices(
  roster: Roster,
  have: ReadonlySet<number>,
): PlayerOrSide[] {
  const out: PlayerOrSide[] = [];
  for (const side of roster.sides) {
    const rows = roster.rows.filter(
      (r) => r.allyTeam === side && r.team !== undefined && have.has(r.team),
    );
    if (rows.length === 0) continue;
    const group = side === -1 ? t`Unassigned` : teamLabel(side);
    if (rows.length > 1)
      out.push({
        value: `side:${side}`,
        label: t`Whole side`,
        group,
        teams: new Set(rows.map((r) => r.team as number)),
      });
    for (const r of rows)
      out.push({
        value: `team:${r.team}`,
        label: seatNames(r),
        group,
        teams: new Set([r.team as number]),
      });
  }
  return out;
}

/** The choice `picked` names, or else the first player. */
export function pickedChoice(
  choices: readonly PlayerOrSide[],
  picked: string | null,
): PlayerOrSide | null {
  return (
    choices.find((o) => o.value === picked) ??
    choices.find((o) => o.value.startsWith("team:")) ??
    null
  );
}
