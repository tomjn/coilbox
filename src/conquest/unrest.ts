import type { ConquestState } from "./model";

/**
 * How recently a location was fought over. It is only for show, and changes
 * nothing in play.
 */
export type Unrest = "burning" | "smouldering";

/**
 * The locations that were fought over lately. One burns while it is under
 * attack, and for the turn after a battle there or its capture by an enemy. It
 * then smoulders for a turn after a battle. Only the player's battles are kept
 * in the history, so a location an enemy captured burns for its one turn and
 * goes out. An enemy attack that was held off is not recorded at all.
 */
export function unrestOf(
  state: Pick<ConquestState, "turn" | "incursions" | "history" | "lastRound">,
): Map<string, Unrest> {
  // A battle is recorded under the turn it was fought on, and ends that turn.
  const foughtOn = (turn: number) =>
    state.history.filter((battle) => battle.turn === turn);
  const burning = [
    ...state.incursions,
    ...foughtOn(state.turn - 1),
    ...(state.lastRound ?? []),
  ];
  return new Map<string, Unrest>([
    ...foughtOn(state.turn - 2).map((b) => [b.nodeId, "smouldering"] as const),
    ...burning.map((b) => [b.nodeId, "burning"] as const),
  ]);
}
