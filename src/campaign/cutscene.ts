/**
 * Whether a mission's cutscene opens by itself when its briefing does.
 */

import type { Campaign, CampaignMission, ProgressFile } from "./model";
import { activePlaythrough, missionStates } from "./progress";

/** The cutscenes opened since coilbox started. */
const opened = new Set<string>();

const key = (campaignId: string, missionId: string) =>
  JSON.stringify([campaignId, missionId]);

export function markCutsceneOpened(
  campaignId: string,
  missionId: string,
): void {
  opened.add(key(campaignId, missionId));
}

/**
 * Only when the author asked for it, the mission is still to be completed in the
 * active playthrough, and the cutscene has not been opened already, so a retry
 * goes straight to the briefing.
 */
export function cutsceneOpensByItself(
  campaign: Campaign,
  mission: CampaignMission,
  progress: ProgressFile,
): boolean {
  if (!mission.cutscene || !mission.cutscenePlayback?.autoplay) return false;
  if (opened.has(key(campaign.id, mission.id))) return false;
  const record = activePlaythrough(progress, campaign.id);
  return missionStates(campaign, record).get(mission.id) !== "complete";
}
