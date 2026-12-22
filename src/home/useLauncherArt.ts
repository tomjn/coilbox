import type { Launcher } from "../content/bindings";
import { useBrandingImage } from "../content/branding";
import { assetCdnBase } from "../hub/assets/tier";
import { useTrustedHubUrl } from "../hub/config";
import { hubIconUrl, useHubGames } from "../hub/gameIcons";
import { getGameMatcher } from "../profile/profile";
import { LAUNCHER_ART_TOOLS } from "./contentArt";
import { useInstalledLaunchers } from "./installedLaunchers";

/** The shortname the hub lists each launcher's game under. */
const HUB_SHORTNAMES: Record<Launcher, string> = { bar: "BYAR", zerok: "ZK" };

/**
 * The hub's card picture for each launcher card on the welcome page, by tool id
 * (issue #6431). Empty until the hub has answered and the picture is cached.
 *
 * The game is found by shortname and not by what is installed, because a player
 * can have the launcher and none of the game's files in a coilbox folder.
 */
export function useLauncherArt(): ReadonlyMap<string, string> {
  // A game filter hides the launchers, so nothing is looked for or fetched.
  const installed = useInstalledLaunchers(getGameMatcher() === null);
  const bar = useHubCard(installed.includes("bar") ? "bar" : null);
  const zerok = useHubCard(installed.includes("zerok") ? "zerok" : null);
  const art = new Map<string, string>();
  if (bar) art.set(LAUNCHER_ART_TOOLS.bar, bar);
  if (zerok) art.set(LAUNCHER_ART_TOOLS.zerok, zerok);
  return art;
}

/** Fetched the way the Games page fetches it, so both share one cached file. */
function useHubCard(launcher: Launcher | null): string | undefined {
  const hubUrl = useTrustedHubUrl();
  const games = useHubGames();
  const game =
    launcher && games?.find((g) => g.shortname === HUB_SHORTNAMES[launcher]);
  const url =
    game && hubUrl ? hubIconUrl(game.card, hubUrl, assetCdnBase()) : null;
  return useBrandingImage(url ? [url] : undefined);
}
