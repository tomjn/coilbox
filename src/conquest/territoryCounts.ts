import { type ConquestState, type GalaxyDoc, NEUTRAL } from "./model";

/**
 * What the player can see of a conquest's map. Undefined means all of it: a
 * map without fog of war, and a conquest that has ended, which shows the whole
 * map as the map's own page does.
 */
export function visibleLocations(
  galaxy: GalaxyDoc,
  state: ConquestState,
): Set<string> | undefined {
  if (!galaxy.rules?.fogOfWar || state.status !== "active") return undefined;
  return new Set(state.revealed ?? []);
}

/**
 * How many locations each owner holds, counting only those in `visible` when it
 * is given. A location nobody owns counts for `NEUTRAL`. Under fog only
 * revealed locations are counted, so the tally never leaks enemy positions.
 */
export function territoryCounts(
  galaxy: GalaxyDoc,
  state: ConquestState,
  visible?: ReadonlySet<string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of galaxy.nodes) {
    if (visible && !visible.has(n.id)) continue;
    const owner = state.owners[n.id] ?? NEUTRAL;
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  return counts;
}
