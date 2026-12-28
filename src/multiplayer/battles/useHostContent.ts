import { select } from "@lingui/core/macro";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useUnitsyncGameInfo,
  useUnitsyncMapInfo,
  useUnitsyncScan,
} from "@/content/config";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { usePreferredTarget } from "@/play/config";
import { withinGameFilter } from "@/profile/gameScope";
import { hexToI32 } from "../battle/config";

/**
 * The content half of any "open a battle" form: which game and map the host can
 * choose, and the two checksums a joiner needs to sync against them.
 *
 * Shared because opening a battle on a lobby server and opening one in a room this
 * client hosts ask exactly the same content questions, and an answer that differed
 * between the two would be a battle nobody could join.
 *
 * Selection lives here too, seeded to the first scanned entry, so a caller holds a
 * name and a setter rather than a scan, a memo and a defaulting effect.
 */
export function useHostContent(
  initialGame?: string,
  initialMap?: string,
  engineVersion?: string,
) {
  const {
    target,
    targets,
    refresh: refreshTargets,
  } = usePreferredTarget(engineVersion);
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;

  const scan = useUnitsyncScan(enginePath, dataDir);
  // A game or map can appear in more than one archive, such as a packaged `.sdz`
  // and its decompiled `.sdd`. Collapse by name so each Select has one option
  // per name. The option value and key is the name, so duplicates would both
  // violate the unique-key rule and give the Select two indistinguishable
  // entries. Coilbox's own generated games are dropped first: nobody else could
  // join a battle hosted on a game only this machine has, and only until the next
  // test rewrites it. One the caller already named stays, so the Select is not
  // left showing a value it has no option for.
  const games = useMemo(
    () =>
      Array.from(
        new Map(
          withinGameFilter(
            withoutGeneratedGames(scan.data?.games ?? [], initialGame),
          ).map((g) => [g.name, g]),
        ).values(),
      ),
    [scan.data, initialGame],
  );
  const maps = useMemo(
    () =>
      Array.from(
        new Map((scan.data?.maps ?? []).map((m) => [m.name, m])).values(),
      ),
    [scan.data],
  );

  const [gameName, setGameName] = useState(initialGame ?? "");
  const [mapName, setMapName] = useState(initialMap ?? "");

  // Default the game/map to the first scanned entry once a scan lands.
  useEffect(() => {
    if (!scan.data) return;
    setGameName((c) =>
      games.some((g) => g.name === c) ? c : (games[0]?.name ?? ""),
    );
  }, [scan.data, games]);
  useEffect(() => {
    if (maps.length > 0)
      setMapName((c) => (maps.some((m) => m.name === c) ? c : maps[0].name));
  }, [maps]);

  // Radix mirrors a Select into a hidden native `<select>` and dispatches a change
  // off it once the trigger is measured, which reaches us as a pick of "" while
  // the option list is still off the DOM. When the scan lands before that, as it
  // does in a drawer, that empty pick arrives after the default above and unpicks
  // it, so a host reads "Select a game" over a full list of games and cannot
  // start. Nothing offers "" as an option, so a pick of it with options to hand is
  // never a person choosing, and is refused.
  const pickGame = useCallback(
    (name: string) => {
      if (!name && games.length > 0) return;
      setGameName(name);
    },
    [games.length],
  );
  const pickMap = useCallback(
    (name: string) => {
      if (!name && maps.length > 0) return;
      setMapName(name);
    },
    [maps.length],
  );

  const selectedGame = games.find((g) => g.name === gameName);
  const gameInfo = useUnitsyncGameInfo(
    enginePath,
    dataDir,
    selectedGame?.primaryArchive.name,
  );
  const mapInfo = useUnitsyncMapInfo(enginePath, dataDir, mapName || undefined);
  const modhash = hexToI32(gameInfo.info?.checksum);
  const maphash = hexToI32(mapInfo.info?.checksum);
  // The hashes let joiners verify they have the same content. Without them the
  // battle would open unsyncable, so gate hosting on both resolving.
  const checksumsReady =
    gameInfo.status === "ready" && mapInfo.status === "ready";
  // A resolved-but-unhashable checksum or a worker error is a dead end, not
  // progress, so surface it with a retry instead of hanging on "Reading content".
  const gameFailed =
    gameInfo.status === "error" || gameInfo.status === "unsyncable";
  const mapFailed =
    mapInfo.status === "error" || mapInfo.status === "unsyncable";

  return {
    target,
    targets,
    refreshTargets,
    games,
    maps,
    scanning: scan.loading,
    /** Why the scan could not say what is installed, or null (issue #3423). */
    scanError: scan.error,
    /** Nothing to host with, and not merely nothing scanned yet. */
    noEngine: !target && !scan.loading,
    gameName,
    setGameName: pickGame,
    selectedGame,
    mapName,
    setMapName: pickMap,
    gameInfo,
    mapInfo,
    modhash,
    maphash,
    checksumsReady,
    gameFailed,
    mapFailed,
    /** Everything a battle needs before it can be opened. */
    ready: !!target && !!gameName && !!mapName && checksumsReady,
  };
}

/**
 * What to tell a host whose game or map would not hash. Pure.
 *
 * `firstError` is the worker's own first complaint, which names the missing
 * dependency where there is one.
 */
export function hashFailureMessage(
  kind: "game" | "map",
  status: string,
  firstError?: string,
): string {
  if (status === "unsyncable")
    return firstError
      ? select(kind, {
          game: `Couldn't hash the game: ${firstError}`,
          other: `Couldn't hash the map: ${firstError}`,
        })
      : select(kind, {
          game: "Couldn't hash the game, so it may be missing a dependency or be unreadable.",
          other:
            "Couldn't hash the map, so it may be missing a dependency or be unreadable.",
        });
  return firstError
    ? select(kind, {
        game: `Failed to read the game: ${firstError}`,
        other: `Failed to read the map: ${firstError}`,
      })
    : select(kind, {
        game: "Failed to read the game.",
        other: "Failed to read the map.",
      });
}
