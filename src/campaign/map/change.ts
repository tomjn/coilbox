import type { Campaign, CampaignMission } from "../model";
import type { CampaignMapSource } from "./source";

/** The mission on a location, or on none, which leaves the key out. */
export function withLocation(
  mission: CampaignMission,
  location: string | undefined,
): CampaignMission {
  const { location: _, ...unplaced } = mission;
  return location === undefined ? unplaced : { ...unplaced, location };
}

/**
 * The campaign with the author's name for one location. A blank name removes
 * the entry, so the location goes back to the map's own name.
 */
export function withLocationName(
  campaign: Campaign,
  location: string,
  name: string,
): Campaign {
  if (!campaign.map) return campaign;
  const { names: before, ...map } = campaign.map;
  const names = { ...before };
  if (name.trim()) names[location] = name.trim();
  else delete names[location];
  return {
    ...campaign,
    map: Object.keys(names).length > 0 ? { ...map, names } : map,
  };
}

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
    missions: campaign.missions.map((mission) =>
      mission.location === undefined
        ? mission
        : withLocation(mission, undefined),
    ),
  };
  if (source) next.map = { source };
  else delete next.map;
  return next;
}
