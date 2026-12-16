/**
 * The game whose units a map is measured with. The Compile page holds the
 * choice, so the figures and the Passable layer read the same game, and it
 * defaults to the one last set up for a skirmish.
 */

import { useEffect, useMemo } from "react";

import { useScanTargetSelection, useUnitsyncScan } from "@/content/config";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { useSkirmishDraft } from "@/play/drafts";
import { withinGameFilter } from "@/profile/gameScope";

export function usePlayabilityGame(
  gameName: string,
  setGameName: (next: (prev: string) => string) => void,
) {
  const { selected } = useScanTargetSelection();
  const scan = useUnitsyncScan(selected?.enginePath, selected?.rootPath);
  const games = useMemo(
    () => withinGameFilter(withoutGeneratedGames(scan.data?.games ?? [])),
    [scan.data],
  );
  const [draft] = useSkirmishDraft();
  useEffect(() => {
    if (games.length === 0) return;
    const known = games.find((g) => g.name === draft.gameName);
    setGameName((prev) =>
      games.some((g) => g.name === prev)
        ? prev
        : ((known ?? games[0])?.name ?? ""),
    );
  }, [games, draft.gameName, setGameName]);
  const game = games.find((g) => g.name === gameName);
  return { selected, scan, games, game };
}
