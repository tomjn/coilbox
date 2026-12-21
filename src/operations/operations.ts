/**
 * What the Operations page shows (issue #6359): the cards, which are conquests,
 * warpath runs and hand-made maps, and the order they come in.
 *
 * Pure, with no hooks and no I/O, so every rule is a plain unit test. The page
 * reads the four sources through their hooks and hands them to
 * {@link buildOperations}. The same rule for "played most recently" as Home's
 * resume row (`home/continue.ts`) is used throughout: the latest `updatedAt` of a
 * `ConquestState` or a `RogueliteRun`.
 */

import type { Campaign } from "../campaign/model";
import type { LoadedGalaxy } from "../conquest/conquests";
import { readHandmadeRun } from "../conquest/handmade/conquest";
import type { HandmadeMapSummary } from "../conquest/handmade/library";
import type {
  ConquestState,
  ConquestStateFile,
  GalaxyDoc,
} from "../conquest/model";
import { conquestTitle } from "../conquest/rules";
import { sameGameFamily } from "../content/resolveContent";
import { mostRecentOpen } from "../lib/recency";
import type { RogueliteRun } from "../runlite/model";

export type Operation =
  | {
      kind: "conquest";
      key: string;
      galaxy: GalaxyDoc;
      source: "local" | "bundled";
      state?: ConquestState;
    }
  | { kind: "warpath"; key: string; id: string; run: RogueliteRun }
  | {
      kind: "map";
      key: string;
      map: HandmadeMapSummary;
      state?: ConquestState;
    }
  | { kind: "lost"; key: string; id: string; state: ConquestState };

/** The two modes a distribution can hide with `conquest.list` and `runlite.list`. */
export interface HiddenModes {
  conquest?: boolean;
  warpath?: boolean;
}

export interface OperationSources {
  /** Generated and bundled maps, from `useGalaxies`. */
  galaxies: readonly LoadedGalaxy[];
  /** The conquest state file, from `useConquestState`. */
  conquests: ConquestStateFile;
  /** Warpath runs by id, from `useRuns`. */
  runs: Readonly<Record<string, RogueliteRun>>;
  /** Hand-made maps, from `useHandmadeMaps`. */
  maps: readonly HandmadeMapSummary[];
  /** Campaigns on this machine, from `useCampaigns`. */
  campaigns: readonly { campaign: Pick<Campaign, "map"> }[];
  hidden?: HiddenModes;
  /**
   * Whether every list above has answered. A conquest whose map is gone is
   * `lost` only once the map lists are complete, or every conquest would look
   * lost while they load. The caller says so, as the Conquest list did.
   */
  mapsKnown?: boolean;
}

export interface BuiltOperations {
  operations: Operation[];
  /**
   * Hand-made maps whose id a generated map also has. They are not cards, and
   * the Conquest list puts them under "Maps that could not be listed".
   */
  shadowed: HandmadeMapSummary[];
}

/** The id of every hand-made map a campaign on this machine is placed on. */
function campaignMapIds(campaigns: OperationSources["campaigns"]): Set<string> {
  const ids = new Set<string>();
  for (const { campaign } of campaigns) {
    const source = campaign.map?.source;
    if (source?.source === "handmade") ids.add(source.id);
  }
  return ids;
}

/**
 * Whether a hand-made map is a card. A map made for a campaign that cannot be
 * played in either mode, and has no conquest, is not: it is scenery for the
 * campaign. A map no campaign uses stays, because a player has to be able to
 * find a map they have just drawn.
 *
 * With Conquest hidden a map is a card only when Warpath can play it.
 */
function isListed(
  map: HandmadeMapSummary,
  state: ConquestState | undefined,
  inCampaign: boolean,
  conquestHidden: boolean,
): boolean {
  if (conquestHidden) return map.warpath;
  return !(inCampaign && !map.warpath && !map.conquest && !state);
}

/**
 * Every card, from the four sources. The order is the sources' own: generated
 * and bundled maps, runs, hand-made maps, then lost conquests. Use
 * {@link groupOperations} for the order a page shows.
 */
export function buildOperations(sources: OperationSources): BuiltOperations {
  const { galaxies, conquests, runs, maps, campaigns, hidden = {} } = sources;
  const operations: Operation[] = [];
  const galaxyIds = new Set(galaxies.map((g) => g.galaxy.id));
  const stateOf = (id: string): ConquestState | undefined =>
    conquests.conquests[id];

  if (!hidden.conquest) {
    for (const { galaxy, source } of galaxies) {
      const state = stateOf(galaxy.id);
      operations.push({
        kind: "conquest",
        key: `conquest:${galaxy.id}`,
        galaxy,
        source,
        ...(state && { state }),
      });
    }
  }

  if (!hidden.warpath) {
    for (const [id, run] of Object.entries(runs)) {
      operations.push({ kind: "warpath", key: `warpath:${id}`, id, run });
    }
  }

  const inCampaign = campaignMapIds(campaigns);
  const shadowed = maps.filter((m) => galaxyIds.has(m.id));
  const own = maps.filter((m) => !galaxyIds.has(m.id));
  for (const map of own) {
    const state = hidden.conquest ? undefined : stateOf(map.id);
    if (!isListed(map, state, inCampaign.has(map.id), hidden.conquest === true))
      continue;
    operations.push({
      kind: "map",
      key: `map:${map.id}`,
      map,
      ...(state && { state }),
    });
  }

  if (!hidden.conquest && sources.mapsKnown !== false) {
    const ownIds = new Set(own.map((m) => m.id));
    for (const [id, state] of Object.entries(conquests.conquests)) {
      if (!state || galaxyIds.has(id) || ownIds.has(id)) continue;
      // Only a conquest on a hand-made map can lose its map. Any other save
      // belongs to a galaxy that was never listed, and says nothing here.
      if (!readHandmadeRun(state)) continue;
      operations.push({ kind: "lost", key: `lost:${id}`, id, state });
    }
  }

  return { operations, shadowed };
}

/** Where an operation is in its life, which is what a group is ordered by. */
export type Phase = "active" | "unstarted" | "finished";

export function phaseOf(op: Operation): Phase {
  switch (op.kind) {
    case "conquest":
      return !op.state
        ? "unstarted"
        : op.state.status === "active"
          ? "active"
          : "finished";
    case "warpath":
      return op.run.progress.status === "active" ? "active" : "finished";
    // A map with nothing in progress counts as not started, whether it has
    // never had a conquest or its last one ended.
    case "map":
      return op.state?.status === "active" ? "active" : "unstarted";
    case "lost":
      return op.state.status === "active" ? "active" : "finished";
  }
}

const PHASE_RANK: Record<Phase, number> = {
  active: 0,
  unstarted: 1,
  finished: 2,
};

/** The text of a date, as milliseconds, or undefined when it holds none. */
function time(value: string | undefined): number | undefined {
  const ms = Date.parse(value ?? "");
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * When an operation was last played, in milliseconds. A map not yet started is
 * dated by its own `updatedAt`, and a hand-made map with no conquest has no
 * date.
 */
export function operationDate(op: Operation): number | undefined {
  switch (op.kind) {
    case "conquest":
      return time(op.state ? op.state.updatedAt : op.galaxy.updatedAt);
    case "warpath":
      return time(op.run.updatedAt);
    case "map":
      return time(op.state?.updatedAt);
    case "lost":
      return time(op.state.updatedAt);
  }
}

/**
 * The title a card shows, and the one it is ordered by. A conquest is named as
 * {@link conquestTitle} says.
 */
export function operationTitle(op: Operation): string {
  switch (op.kind) {
    case "conquest":
      return conquestTitle(op.galaxy, op.state);
    case "warpath":
      return op.run.name;
    case "map":
      return op.map.title;
    case "lost":
      return readHandmadeRun(op.state)?.title ?? op.id;
  }
}

/** The game an operation is on, as far as the operation says. */
export interface GameName {
  shortname?: string;
  /** A full name, which may carry a version. */
  name?: string;
}

export function gameOf(op: Operation): GameName | null {
  switch (op.kind) {
    case "conquest": {
      const { shortname, pinnedName } = op.galaxy.game;
      return { shortname, name: op.state?.pinnedGame ?? pinnedName };
    }
    case "warpath": {
      const { shortname, pinnedName } = op.run.settings.game;
      return { shortname, name: pinnedName };
    }
    case "map": {
      const { shortname, pinnedName } = op.map.game;
      return { shortname, name: pinnedName };
    }
    case "lost": {
      // The save keeps no game of its own. What it names is the game that
      // carried the map, when one did.
      const name = op.state.pinnedGame ?? readHandmadeRun(op.state)?.carriedBy;
      return name ? { name } : null;
    }
  }
}

/** Two operations are on one game when their shortnames or game families agree. */
function sameGame(a: GameName, b: GameName): boolean {
  if (
    a.shortname &&
    b.shortname &&
    a.shortname.toLowerCase() === b.shortname.toLowerCase()
  ) {
    return true;
  }
  const first = a.name ?? a.shortname;
  const second = b.name ?? b.shortname;
  return !!first && !!second && sameGameFamily(first, second);
}

/** One game's operations. `game` is null for those that name none. */
export interface OperationGroup {
  /** The game's name as its first operation gives it: a full name, else a shortname. */
  game: string | null;
  /** The newest date among the operations, in milliseconds, if any has one. */
  date?: number;
  operations: Operation[];
}

/** Dated before undated, newest first, then by title. */
function byDateThenTitle(a: Operation, b: Operation): number {
  const da = operationDate(a);
  const db = operationDate(b);
  if (da !== undefined && db !== undefined && da !== db) return db - da;
  if ((da === undefined) !== (db === undefined))
    return da === undefined ? 1 : -1;
  return operationTitle(a).localeCompare(operationTitle(b));
}

/**
 * One group per game, two versions of one game sharing a group as
 * `groupCampaigns` does. Groups come in the order of the newest thing in them,
 * those with nothing dated after, by name, and one with no game last. Inside a
 * group: in progress first, then not started, then finished, each part newest
 * first with the undated after the dated in title order.
 */
export function groupOperations(
  operations: readonly Operation[],
): OperationGroup[] {
  const groups: (OperationGroup & { names: GameName[] })[] = [];
  for (const op of operations) {
    const game = gameOf(op);
    let group = groups.find((g) =>
      game === null ? g.game === null : g.names.some((n) => sameGame(n, game)),
    );
    if (!group) {
      group = { game: null, names: [], operations: [] };
      groups.push(group);
    }
    if (game) {
      group.names.push(game);
      group.game ??= game.name ?? game.shortname ?? null;
    }
    group.operations.push(op);
  }
  return groups
    .map(({ names: _names, ...group }) => {
      const dates = group.operations.flatMap((op) => operationDate(op) ?? []);
      return {
        ...group,
        ...(dates.length > 0 && { date: Math.max(...dates) }),
        operations: [...group.operations].sort(
          (a, b) =>
            PHASE_RANK[phaseOf(a)] - PHASE_RANK[phaseOf(b)] ||
            byDateThenTitle(a, b),
        ),
      };
    })
    .sort((a, b) => {
      if ((a.game === null) !== (b.game === null))
        return a.game === null ? 1 : -1;
      if (a.date !== undefined && b.date !== undefined && a.date !== b.date) {
        return b.date - a.date;
      }
      if ((a.date === undefined) !== (b.date === undefined)) {
        return a.date === undefined ? 1 : -1;
      }
      return (a.game ?? "").localeCompare(b.game ?? "");
    });
}

/**
 * The operation in progress that was played most recently, or nothing. A
 * conquest and a run compete on the same field, so this agrees with Home's
 * resume row about which one is latest.
 */
export function latestOperation(
  operations: readonly Operation[],
): Operation | undefined {
  return mostRecentOpen(
    operations,
    (op) => phaseOf(op) === "active" && operationDate(op) !== undefined,
    (op) => operationDate(op) ?? Number.NEGATIVE_INFINITY,
  );
}

/**
 * The operation Home's card pictures: {@link latestOperation}, and with none in
 * progress, the newest operation that has a date.
 */
export function homeOperation(
  operations: readonly Operation[],
): Operation | undefined {
  return (
    latestOperation(operations) ??
    mostRecentOpen(
      operations,
      (op) => operationDate(op) !== undefined,
      (op) => operationDate(op) ?? Number.NEGATIVE_INFINITY,
    )
  );
}
