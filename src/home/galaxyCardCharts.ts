/**
 * Which conquest and which Warpath run the home cards picture (issue #1023), as
 * charts for `galaxyArt.ts` to draw.
 *
 * Each card shows the one the player is most likely to go back to: the most
 * recently played that is still going, and if none is, the most recently played
 * of the finished ones, because a won or lost galaxy is still the player's own.
 * With none at all the card keeps its illustration. This is the same ranking the
 * Continue row uses for its conquest and run, so the card and the row agree.
 *
 * Kept apart from `galaxyArt.ts` because turning a run into a document goes
 * through `runToGalaxyDoc`, which brings the translation macro and the icon set
 * with it, and the chain's own modules stay free of both.
 */

import type { ConquestStateFile, GalaxyDoc } from "../conquest/model";
import { mostRecentOpen } from "../lib/recency";
import {
  PLAYER_FACTION,
  runOwners,
  runToGalaxyDoc,
} from "../runlite/galaxyAdapter";
import type { RogueliteRun } from "../runlite/model";
import { type GalaxyChart, galaxyChart } from "./galaxyArt";

/** The newest active item, or the newest of any when none is active. */
function newest<T>(
  items: readonly T[],
  active: (item: T) => boolean,
  updatedAt: (item: T) => string,
): T | undefined {
  const at = (item: T) => {
    const ms = Date.parse(updatedAt(item));
    return Number.isFinite(ms) ? ms : -Infinity;
  };
  return (
    mostRecentOpen(items, active, at) ?? mostRecentOpen(items, () => true, at)
  );
}

/**
 * The chart of the conquest the Conquest card shows, or `undefined` for a
 * player with none.
 *
 * A conquest whose galaxy is not in the list is passed over, because its
 * systems cannot be placed without it. That includes a conquest on a hand-made
 * map, whose galaxy is read from the map folder by the conquest page alone.
 *
 * Under fog of war an unfinished conquest shows only the systems the player has
 * seen, as its own map does. A finished one shows them all, as its map does.
 */
export function conquestCardChart(
  galaxies: readonly { galaxy: GalaxyDoc }[],
  file: ConquestStateFile,
): GalaxyChart | undefined {
  const byId = new Map(galaxies.map((g) => [g.galaxy.id, g.galaxy]));
  const candidates = Object.entries(file.conquests).filter(
    ([id, state]) => state && byId.has(id),
  );
  const best = newest(
    candidates,
    ([, state]) => state.status === "active",
    ([, state]) => state.updatedAt,
  );
  if (!best) return undefined;
  const [id, state] = best;
  const galaxy = byId.get(id);
  if (!galaxy) return undefined;
  const fogged = galaxy.rules?.fogOfWar && state.status === "active";
  const chart = galaxyChart(
    galaxy,
    state.owners,
    state.playerFactionId,
    fogged ? new Set(state.revealed ?? []) : undefined,
  );
  return chart.nodes.length > 0 ? chart : undefined;
}

/**
 * The chart of the run the Warpath card shows, or `undefined` for a player with
 * none.
 *
 * Drawn through the same adapter the run map uses, so the card colours each
 * node as the map does: spent nodes grey, the one the player stands on in the
 * player's colour, and the rest in the colour of what waits there.
 */
export function warpathCardChart(
  runs: Readonly<Record<string, RogueliteRun>>,
): GalaxyChart | undefined {
  const run = newest(
    Object.values(runs),
    (r) => r.progress.status === "active",
    (r) => r.updatedAt,
  );
  if (!run) return undefined;
  const chart = galaxyChart(
    runToGalaxyDoc(run),
    runOwners(run),
    PLAYER_FACTION,
  );
  return chart.nodes.length > 0 ? chart : undefined;
}
