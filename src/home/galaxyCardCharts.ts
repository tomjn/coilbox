/**
 * Which conquest or Warpath run the Operations card pictures (issues #1023 and
 * #6366), as a chart for `galaxyArt.ts` to draw.
 *
 * The card shows the one the player is most likely to go back to, of either
 * mode: the most recently played that is still going, and if none is, the most
 * recently played of the finished ones, because a won or lost galaxy is still
 * the player's own. With none at all the card keeps its illustration. This is
 * the same ranking the Continue row uses for its conquest and run, so the card
 * and the row agree.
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

/** A chart, with what ranks it against the other mode's. */
interface ChartEntry {
  chart: GalaxyChart;
  /** Whether the operation is still going. */
  active: boolean;
  updatedAt: string;
}

/**
 * The chart of the operation the Operations card shows, or `undefined` for a
 * player with none. The conquest and the run each put forward their best, and
 * the newer of the two wins, an unfinished one before a finished one.
 */
export function operationCardChart(
  galaxies: readonly { galaxy: GalaxyDoc }[],
  file: ConquestStateFile,
  runs: Readonly<Record<string, RogueliteRun>>,
): GalaxyChart | undefined {
  const entries = [conquestEntry(galaxies, file), warpathEntry(runs)].filter(
    (entry): entry is ChartEntry => entry !== undefined,
  );
  return newest(
    entries,
    (entry) => entry.active,
    (entry) => entry.updatedAt,
  )?.chart;
}

/**
 * The conquest the card would show, or `undefined` for a player with none.
 *
 * A conquest whose galaxy is not in the list is passed over, because its
 * systems cannot be placed without it. That includes a conquest on a hand-made
 * map, whose galaxy is read from the map folder by the conquest page alone.
 *
 * Under fog of war an unfinished conquest shows only the systems the player has
 * seen, as its own map does. A finished one shows them all, as its map does.
 */
function conquestEntry(
  galaxies: readonly { galaxy: GalaxyDoc }[],
  file: ConquestStateFile,
): ChartEntry | undefined {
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
  return chart.nodes.length > 0
    ? { chart, active: state.status === "active", updatedAt: state.updatedAt }
    : undefined;
}

/**
 * The run the card would show, or `undefined` for a player with none.
 *
 * Drawn through the same adapter the run map uses, so the card colours each
 * node as the map does: spent nodes grey, the one the player stands on in the
 * player's colour, and the rest in the colour of what waits there.
 */
function warpathEntry(
  runs: Readonly<Record<string, RogueliteRun>>,
): ChartEntry | undefined {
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
  return chart.nodes.length > 0
    ? {
        chart,
        active: run.progress.status === "active",
        updatedAt: run.updatedAt,
      }
    : undefined;
}
