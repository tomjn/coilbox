import { useMemo } from "react";
import { useUnitsyncGameInfo, useUnitsyncScan } from "../../content/config";
import { usePreferredTarget, useSkirmishAis } from "../../play/config";
import { resolveGameByShortname } from "../../play/installedGames";
import type { ResolvedManifest } from "../handmade/manifest";

/**
 * What the map's game offers a faction: the skirmish AIs and the sides it
 * lists. Both are empty, and `installed` is false, when the game is not
 * installed, because the lists come from its archive.
 */
export function useMapGame(manifest: ResolvedManifest) {
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const games = scan.data?.games;
  const game = useMemo(
    () => (games ? resolveGameByShortname(manifest.game, games) : undefined),
    [games, manifest.game],
  );
  const archive = game?.primaryArchive.name;
  const { ais } = useSkirmishAis(target?.enginePath, target?.dataDir, archive);
  const { info } = useUnitsyncGameInfo(
    target?.enginePath,
    target?.dataDir,
    archive,
  );
  return {
    installed: game !== undefined,
    ais: game ? ais : [],
    sides: game ? (info?.sides ?? []) : [],
  };
}
