/**
 * What a save says about who played it, read from the sides in its start
 * script (issue #6379). Pure, so the stage and the cards read it the same way.
 */

import { t } from "@lingui/core/macro";
import type { SaveSide } from "../content/bindings";
import { formatDateTime } from "../lib/format";
import { timeInShort } from "./saveTime";

/** The colour of a side the script gives none, which the reader fills in. */
export const NO_SIDE_COLOUR = "rgb(128, 128, 128)";

/** The side's colour as CSS. The script's is 0 to 1 per channel. */
export function sideColour(side: SaveSide): string {
  const colour = side.rgbColor;
  if (!colour) return NO_SIDE_COLOUR;
  const [r, g, b] = colour.map((v) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255),
  );
  return `rgb(${r}, ${g}, ${b})`;
}

/** The faction's name, or the player's or AI's when the script names none. */
export function sideLabel(side: SaveSide): string {
  return side.side?.trim() || side.name;
}

/** Who was in the game, by what the player did in it. */
export type SaveFacts =
  | {
      kind: "played";
      you: SaveSide;
      /** On the player's ally team, not the player. */
      allies: SaveSide[];
      /** On every other ally team. */
      enemies: SaveSide[];
    }
  | {
      kind: "watched";
      /** Every side, one list for each ally team in the order they appear. */
      teams: SaveSide[][];
    }
  /** A save whose start script named no sides. */
  | { kind: "bare" };

/**
 * The player played when the save names their team and a side has it. Else
 * every side is a team they watched.
 */
export function saveFacts(save: {
  sides: readonly SaveSide[];
  youTeam?: number;
}): SaveFacts {
  const { sides, youTeam } = save;
  if (sides.length === 0) return { kind: "bare" };
  const you =
    youTeam === undefined ? undefined : sides.find((s) => s.team === youTeam);
  if (you) {
    const others = sides.filter((s) => s !== you);
    return {
      kind: "played",
      you,
      allies: others.filter((s) => s.allyTeam === you.allyTeam),
      enemies: others.filter((s) => s.allyTeam !== you.allyTeam),
    };
  }
  const teams = new Map<number, SaveSide[]>();
  for (const side of sides) {
    const team = teams.get(side.allyTeam);
    if (team) team.push(side);
    else teams.set(side.allyTeam, [side]);
  }
  return { kind: "watched", teams: [...teams.values()] };
}

/**
 * The first `max` sides of these lists, in order, and how many were left out.
 * Each list keeps its place, and is empty when it is cut to nothing.
 */
export function capSides(
  groups: readonly SaveSide[][],
  max: number,
): { shown: SaveSide[][]; more: number } {
  let left = max;
  let more = 0;
  const shown: SaveSide[][] = [];
  for (const group of groups) {
    const take = group.slice(0, left);
    left -= take.length;
    more += group.length - take.length;
    shown.push(take);
  }
  return { shown, more };
}

/**
 * The parts of the line under a card's title: the faction played, or Watching
 * for a game the player only watched, then the time played. A part the save
 * cannot give is left out, so a card has up to two.
 */
export function saveLine(
  save: { sides: readonly SaveSide[]; youTeam?: number },
  seconds: number | undefined,
): string[] {
  const facts = saveFacts(save);
  const who =
    facts.kind === "played"
      ? sideLabel(facts.you)
      : facts.kind === "watched"
        ? t`Watching`
        : "";
  return [who, seconds === undefined ? "" : timeInShort(seconds)].filter(
    Boolean,
  );
}

/** When the save was written, or nothing when the file gives no time. */
export function savedAt(ms: number): string {
  if (!ms) return "";
  return formatDateTime(new Date(ms), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
