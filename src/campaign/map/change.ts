import type { Campaign } from "../model";
import type { CampaignMapSource } from "./source";

/** How many of a campaign's missions are placed on its map. */
export function placedCount(campaign: Campaign): number {
  return campaign.missions.filter((m) => m.location !== undefined).length;
}

/**
 * The campaign on another map, or on none for `null`. Location ids mean nothing
 * on another map, so every mission's `location` and the map's `names` go. The
 * keys are deleted rather than emptied, which is how the document leaves them
 * out.
 */
export function withMapSource(
  campaign: Campaign,
  source: CampaignMapSource | null,
): Campaign {
  const next: Campaign = {
    ...campaign,
    missions: campaign.missions.map((mission) => {
      if (mission.location === undefined) return mission;
      const { location: _, ...unplaced } = mission;
      return unplaced;
    }),
  };
  if (source) next.map = { source };
  else delete next.map;
  return next;
}
