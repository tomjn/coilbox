import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  type BuildOrder,
  contentUnitDefSet,
  contentUnitDefSetStore,
  type DemoInfo,
  type GameItem,
  type ReplayUnitDefSets,
  type UnitDatasetEntry,
  type UnitDefLink,
} from "./bindings";
import {
  useScanTargetSelection,
  useUnitsyncScan,
  useUnitsyncUnitDataset,
} from "./config";
import { useAnalysisQueue } from "./replayAnalysis";
import {
  isLooseFolder,
  liveGame,
  pickUnitSource,
  pictureGame,
  recordedGame,
  sourceUnits,
  type UnitSource,
} from "./replayBuildOrders";
import {
  iconTypesByName,
  misfits,
  namedUnits,
  orderFit,
  storedListFor,
  type UnitIds,
  unitToStored,
} from "./replayUnitDefs";

/**
 * What the unit definition store holds for each replay looked at this session,
 * by game id. A replay's lists change only when this app records one, which
 * goes through `readAgain` below, so an answer is good until then.
 */
const kept = new Map<string, ReplayUnitDefSets | null>();
const pending = new Map<string, Promise<ReplayUnitDefSets | null>>();
/** Replays a list has been handed over for, so it is handed over once. */
const handedOver = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Ask the store again for a replay whose list was just kept. What was remembered
 * stays until the answer comes, so the units do not lose their names meanwhile.
 */
async function readAgain(gameId: string) {
  pending.delete(gameId);
  await readKept(gameId);
  version++;
  for (const listener of listeners) listener();
}

/**
 * The count of runs the queue had stored when the lists were last dropped. A
 * run keeps a replay's engine list in Rust (#3906), so a changed count means
 * what is remembered here may be out of date.
 */
let seenRuns = 0;

/** Drop what is remembered for every replay. */
function forgetAll() {
  kept.clear();
  pending.clear();
  version++;
  for (const listener of listeners) listener();
}

/**
 * Ask the store what it holds for a replay. A failure reads as nothing kept:
 * the store only ever adds a source of names, so a replay with none is read
 * the way it was before there was a store.
 */
function readKept(gameId: string): Promise<ReplayUnitDefSets | null> {
  let asked = pending.get(gameId);
  if (!asked) {
    asked = Promise.resolve()
      .then(() => contentUnitDefSet({ gameId }))
      .catch(() => null)
      .then((sets) => {
        kept.set(gameId, sets ?? null);
        return sets ?? null;
      });
    pending.set(gameId, asked);
  }
  return asked;
}

/** The unit lists kept for a replay, and whether the store has answered. */
function useKeptUnitLists(gameId: string | undefined, wanted: boolean) {
  const seen = useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
  const [answer, setAnswer] = useState<{
    key: string;
    sets: ReplayUnitDefSets | null;
  } | null>(null);
  const key = gameId ? `${gameId}:${seen}` : undefined;
  const { stored } = useAnalysisQueue();
  useEffect(() => {
    if (stored === seenRuns) return;
    seenRuns = stored;
    forgetAll();
  }, [stored]);

  useEffect(() => {
    if (!wanted || !gameId || !key) return;
    if (kept.has(gameId)) {
      setAnswer({ key, sets: kept.get(gameId) ?? null });
      return;
    }
    let live = true;
    void readKept(gameId).then((sets) => {
      if (live) setAnswer({ key, sets });
    });
    return () => {
      live = false;
    };
  }, [wanted, gameId, key]);

  // A replay with no game id has nothing to be filed under, so nothing is kept.
  if (!gameId) return { sets: null, ready: true };
  // An answer already here is used at once. The effect only gets it a render
  // later, which would draw the units without names first.
  if (wanted && kept.has(gameId))
    return { sets: kept.get(gameId) ?? null, ready: true };
  const current = answer && answer.key === key ? answer : null;
  return { sets: current?.sets ?? null, ready: current !== null };
}

/**
 * Where a replay's unit ids can be named from, and the units (#1145, #1176).
 *
 * Shared by the build order section, the map layers (#1152), the events table
 * and the value chart, so all of them name a unit from the same list and say
 * the same thing when there is none. Nothing is asked of unitsync or of the
 * store until `wanted` is true, which a caller sets once it has ids to name.
 *
 * `ids` says which ids the caller names. A build order's are the recorded
 * game's. An analysis event's are those of the game the analysis ran on, which
 * the engine's own list always answers for.
 *
 * `carried` is the unit names the replay itself holds, from its build order
 * read. They count in the stream's ids, so they are ignored for `events`.
 */
export function useReplayUnits(
  info: Pick<
    DemoInfo,
    "gameType" | "remixed" | "sourceGametype" | "gameId" | "matchSetup"
  >,
  wanted: boolean,
  ids: UnitIds = "stream",
  carried?: readonly string[],
) {
  const { selected } = useScanTargetSelection();
  const scan = useUnitsyncScan(selected?.enginePath, selected?.rootPath);
  const recorded = recordedGame(info);
  const lists = useKeptUnitLists(info.gameId, wanted);
  const source: UnitSource | null =
    wanted && scan.data && !scan.loading && lists.ready
      ? pickUnitSource(
          recorded,
          scan.data.games,
          storedListFor(lists.sets, ids),
          ids === "stream" ? carried : undefined,
        )
      : null;
  // A stored list needs no read of the game. A live one does.
  const archive = liveGame(source)?.primaryArchive.name;
  // A list that ids are read off is read with the match's own setup, which
  // gives the list the engine built for that match and not the game's list with
  // no match at all (#3847). The game's own list also holds every faction
  // whether the match had it or not (#5597), so another version's needs the
  // setup too. The replay's own names are looked up in the game's own list.
  const { dataset, status } = useUnitsyncUnitDataset(
    selected?.enginePath,
    selected?.rootPath,
    archive,
    source?.kind === "installed" || source?.kind === "differentBuild"
      ? info.matchSetup
      : undefined,
  );
  const read = archive && dataset ? dataset.units : null;
  // The replay's names wait for the other build's read, so a row does not change
  // from a key to a name under the reader. A read that fails leaves the keys.
  const names = source?.kind === "replay" ? source.names : null;
  const reading = archive !== undefined && status === "loading";
  const named = useMemo(
    () => (names && !reading ? namedUnits(names, read ?? []) : null),
    [names, reading, read],
  );
  const { units, described } = sourceUnits(source, read, named);
  return {
    selected,
    recorded,
    source,
    /** The installed game's archive when the units are read through unitsync,
     *  and undefined when they come from a stored list or from nowhere. */
    archive,
    /** The installed game's archive to ask for build pictures, by unit key. */
    picturesArchive: pictureGame(source)?.primaryArchive.name,
    status:
      source?.kind === "stored" || (names && !archive)
        ? ("ready" as const)
        : status,
    /** The units in id order, or null when they cannot be read. */
    units,
    /** `units` when they say what each unit is and costs, and null when there
     *  is nothing but names to go on. */
    described,
    /** Every list the store holds for this replay. */
    links: lists.sets?.links ?? NO_LINKS,
    /** The version of the read of a match that this build makes. */
    matchListVersion: lists.sets?.matchListVersion ?? 0,
  };
}

const NO_LINKS: UnitDefLink[] = [];

/** For tests: forget everything, as a fresh session would. */
export function resetKeptUnitListsForTests(): void {
  seenRuns = 0;
  handedOver.clear();
  forgetAll();
}

/**
 * Every list the store holds for a replay, for a part of the page that offers
 * to get one. `ready` is false until the store has answered, so nothing is
 * offered on the strength of a list that has not been looked for yet.
 */
export function useKeptUnitLinks(
  gameId: string | undefined,
  wanted: boolean,
): { links: readonly UnitDefLink[]; ready: boolean } {
  const { sets, ready } = useKeptUnitLists(gameId, wanted);
  return { links: sets?.links ?? NO_LINKS, ready };
}

/**
 * The map icon the engine drew each unit with in a replay's analysed match, by
 * lowercase unit name (#5340). Empty when the replay has no analysis, or one
 * made before the logger wrote icon types. `ready` is false until the store has
 * answered. The map is the same object until the store's answer changes.
 */
export function useMatchIconTypes(
  gameId: string | undefined,
  wanted: boolean,
): { types: ReadonlyMap<string, string>; ready: boolean } {
  const { sets, ready } = useKeptUnitLists(gameId, wanted);
  const types = useMemo(
    () => iconTypesByName(storedListFor(sets, "events")?.units),
    [sets],
  );
  return useMemo(() => ({ types, ready }), [types, ready]);
}

/**
 * Keep the unit list a replay was just read against, once (#1176).
 *
 * Only when the list came from a game installed under the replay's exact name,
 * the replay has build orders, and every one of them fits the list. A list the
 * replay's own orders contradict is not the one the match was played with, and
 * keeping it would pin a wrong list to the replay for good (#3847). A replay
 * that already has a list from this kind of read keeps that one, except that
 * an archive's list made by an older version of the read of a match is handed
 * over again when this list was read with the replay's match setup, so the
 * store can replace it (#4930). That costs one hand over per replay, and the
 * read itself is the one the page has already made.
 *
 * This is a side effect of a read that has already happened. It asks unitsync
 * for nothing and holds nothing up.
 */
export function useKeepUnitList(
  info: Pick<DemoInfo, "gameId" | "matchSetup">,
  source: UnitSource | null,
  units: UnitDatasetEntry[] | null,
  orders: readonly Pick<BuildOrder, "unitDefId" | "position">[] | null,
  links: readonly UnitDefLink[],
  matchListVersion: number,
) {
  const gameId = info.gameId;
  const game: GameItem | null =
    source?.kind === "installed" ? source.game : null;
  const origin = game ? (isLooseFolder(game) ? "folder" : "archive") : null;
  // Only a read made with the match setup is made by a version of that read.
  // A folder's list is never replaced, so it is never handed over twice.
  const matchRead = info.matchSetup !== undefined;
  const linked = links.some(
    (link) =>
      link.origin === origin &&
      !(
        origin === "archive" &&
        matchRead &&
        (link.listVersion ?? 0) < matchListVersion
      ),
  );

  useEffect(() => {
    if (!gameId || !game || !units || !orders || linked) return;
    if (orders.length === 0 || units.length === 0) return;
    if (misfits(orderFit(orders, units)) > 0) return;
    if (handedOver.has(gameId)) return;
    handedOver.add(gameId);
    void Promise.resolve()
      .then(() =>
        contentUnitDefSetStore({
          gameId,
          game: game.name,
          archive: game.primaryArchive.name,
          units: units.map(unitToStored),
          matchRead: matchRead || undefined,
        }),
      )
      .then(() => readAgain(gameId))
      // Nothing was kept. The replay reads as it did, and the next visit in
      // another session tries again.
      .catch(() => {});
  }, [gameId, game, units, orders, linked, matchRead]);
}
