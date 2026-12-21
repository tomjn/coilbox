import { useSetting } from "@picoframe/frame";
import { useEffect, useMemo, useState } from "react";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { conquestGameChoices, gameChoiceKey } from "../conquest/gameChoices";
import { CONQUEST_LAST_GAME_KEY } from "../conquest/setup/useConquestSetup";
import { resolveGameByShortname } from "../play/installedGames";
import { getGameMatcher } from "../profile/profile";
import { WARPATH_LAST_GAME_KEY } from "../runlite/setup/useWarpathSetup";
import type { ScanGame, SetupEnv } from "./setupEnv";

export type SetupMode = "conquest" | "warpath";

/** What `?game=` can name: the game's full name, else its shortname. */
function matchGame(
  games: readonly ScanGame[],
  name: string | undefined,
): ScanGame | undefined {
  if (!name) return undefined;
  return (
    games.find((g) => g.name === name) ??
    resolveGameByShortname({ shortname: name }, [...games])
  );
}

/**
 * The games a mode can play and the one selected. A conquest offers one entry
 * per game, with the newest installed version standing for it. A warpath offers
 * every installed archive, narrowed by the profile's game filter, except coilbox's
 * own generated games. The selection starts on `preset` (the game in the
 * address), else the game that mode was last set up with, else the first.
 *
 * It also runs the content scan when nothing has, so the page needs no other
 * hook to fill the list.
 */
export function useSetupGames(
  env: SetupEnv,
  mode: SetupMode,
  preset: string | undefined,
) {
  const { scan } = env;
  const { run: runScan, data, loading, error } = scan;
  useEffect(() => {
    if (!data && !loading && !error) runScan();
  }, [data, loading, error, runScan]);

  const scanned = data?.games;
  const matcher = getGameMatcher();
  const games = useMemo<ScanGame[]>(() => {
    if (mode === "conquest") return conquestGameChoices(scanned ?? []);
    // Coilbox's own generated games go first: a warpath run in one is never
    // what a player meant, unless the address asked for that one by name.
    const all = withoutGeneratedGames(scanned ?? [], preset);
    return matcher ? all.filter((g) => matcher(g.name)) : all;
  }, [mode, scanned, matcher, preset]);

  const [lastConquest, setLastConquest] = useSetting(
    CONQUEST_LAST_GAME_KEY,
    "",
  );
  const [lastWarpath, setLastWarpath] = useSetting(WARPATH_LAST_GAME_KEY, "");
  const [chosenName, setChosenName] = useState("");

  const keyOf = (g: ScanGame) =>
    mode === "conquest" ? gameChoiceKey(g) : g.name;
  const last = mode === "conquest" ? lastConquest : lastWarpath;
  const selected: ScanGame | undefined =
    games.find((g) => g.name === chosenName) ??
    matchGame(games, preset) ??
    games.find((g) => keyOf(g) === last) ??
    games[0];

  /** Remember `game` as the one this mode was last used with. */
  const remember = (game: ScanGame) =>
    mode === "conquest"
      ? setLastConquest(gameChoiceKey(game))
      : setLastWarpath(game.name);

  return {
    games,
    selected,
    chips: games.map((g) => ({
      key: keyOf(g),
      game: g.name,
      inProgress: false,
    })),
    choose: (key: string) => {
      const game = games.find((g) => keyOf(g) === key);
      if (!game) return;
      setChosenName(game.name);
      remember(game);
    },
    remember,
  };
}
