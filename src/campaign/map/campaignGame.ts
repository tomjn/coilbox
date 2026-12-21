import {
  type GameIdentity,
  gameIdentityForName,
  gameIdentityFromPayload,
  type InstalledGameInfo,
} from "../../container/gameIdentity";
import type { Campaign } from "../model";

/**
 * The game a campaign's map is for. A campaign has no game of its own, so this
 * is the game every mission names when they agree. A campaign with no missions
 * that was started from a game's page falls back on that game (`presetGame`).
 * With neither, there is no single game and the result is undefined.
 */
export function campaignGame(
  campaign: Pick<Campaign, "missions">,
  presetGame: string | undefined,
  installed: readonly InstalledGameInfo[],
): GameIdentity | undefined {
  const named =
    gameIdentityFromPayload("campaign", campaign)?.name ??
    (campaign.missions.length === 0 ? presetGame : undefined);
  return (named && gameIdentityForName(named, installed)) || undefined;
}
