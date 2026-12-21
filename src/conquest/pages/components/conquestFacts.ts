import { plural, select, t } from "@lingui/core/macro";
import type { ConquestState, GalaxyDoc } from "../../model";

/** Share of nodes the player's chosen faction holds, in percent. */
export function territoryPercent(
  galaxy: GalaxyDoc,
  state: ConquestState,
): number {
  const total = galaxy.nodes.length;
  if (total === 0) return 0;
  const held = galaxy.nodes.filter(
    (n) => state.owners[n.id] === state.playerFactionId,
  ).length;
  return Math.round((held / total) * 100);
}

/** Share of a conquest's locations the player holds, from the save alone. */
export function heldPercent(state: ConquestState): number {
  const owners = Object.values(state.owners);
  if (owners.length === 0) return 0;
  const held = owners.filter((o) => o === state.playerFactionId).length;
  return Math.round((held / owners.length) * 100);
}

export function statusClass(state: ConquestState | undefined): string {
  return state?.status === "won"
    ? "text-emerald-400"
    : state?.status === "lost"
      ? "text-red-400"
      : "text-muted-foreground";
}

/** How many locations a map has, in the words its style uses for them. */
export function locationCount(style: string, count: number): string {
  return select(style, {
    galaxy: plural(count, { one: "# system", other: "# systems" }),
    theatre: plural(count, { one: "# location", other: "# locations" }),
    cities: plural(count, { one: "# city", other: "# cities" }),
    territories: plural(count, { one: "# province", other: "# provinces" }),
    other: plural(count, { one: "# location", other: "# locations" }),
  });
}

/** What a conquest's card says about how it stands. */
export function statusLabelFor(
  state: ConquestState | undefined,
  percent: number,
): string {
  if (state?.status === "won") return t`Victory`;
  if (state?.status === "lost") return t`Defeat`;
  if (!state) return t`Not started`;
  const turn = state.turn;
  return t`Turn ${turn} · ${percent}% held`;
}

/** The warning on abandoning a conquest, with how far it got in the sentence. */
export function abandonDescription(
  state: ConquestState,
  percent: number,
): string {
  if (state.status === "won") {
    return t`This deletes the conquest for good, including its progress (Victory). The map stays in your list. It cannot be undone.`;
  }
  if (state.status === "lost") {
    return t`This deletes the conquest for good, including its progress (Defeat). The map stays in your list. It cannot be undone.`;
  }
  const turn = state.turn;
  return t`This deletes the conquest for good, including its progress (Turn ${turn} · ${percent}% held). The map stays in your list. It cannot be undone.`;
}
