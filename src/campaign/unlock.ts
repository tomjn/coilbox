import type { LoadedCampaign } from "./campaigns";
import {
  type Campaign,
  type CampaignRequirement,
  campaignLineage,
  type ProgressFile,
} from "./model";
import { campaignPlaythroughs } from "./progress";
import { campaignFinished } from "./results";

/**
 * Whether a campaign is locked, and by what (issue #6031). A campaign names
 * the campaigns a player must finish first in `requires`, by lineage, and the
 * campaigns it names need no change.
 *
 * Returns the requirements that are not met, or null when the campaign is
 * open. `loaded` is every campaign coilbox has listed. A requirement is met
 * when the progress file's `finished` record has its lineage, or when any
 * playthrough of a listed campaign with that lineage finishes it, which covers a
 * campaign finished before `finished` existed. A requirement that leads back
 * to this campaign, directly or through others, counts as met, so two
 * campaigns that require each other are both open rather than both shut.
 */
export function campaignLock(
  campaign: Campaign,
  loaded: readonly LoadedCampaign[],
  progress: ProgressFile,
): CampaignRequirement[] | null {
  if (!campaign.requires?.length) return null;
  const self = campaignLineage(campaign);
  const unmet = campaign.requires.filter(
    (req) =>
      !requirementMet(req.id, loaded, progress) &&
      !leadsBackTo(req.id, self, loaded),
  );
  return unmet.length > 0 ? unmet : null;
}

/** Whether a campaign with this lineage has ever been finished. */
export function requirementMet(
  lineage: string,
  loaded: readonly LoadedCampaign[],
  progress: ProgressFile,
): boolean {
  if (progress.finished[lineage]) return true;
  return loaded.some(
    (l) =>
      campaignLineage(l.campaign) === lineage &&
      campaignPlaythroughs(progress, l.campaign.id).some((p) =>
        campaignFinished(l.campaign, p),
      ),
  );
}

/** Whether following `requires` from `start` reaches the lineage `target`. */
export function leadsBackTo(
  start: string,
  target: string,
  loaded: readonly LoadedCampaign[],
): boolean {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const lineage = queue.shift() as string;
    if (lineage === target) return true;
    if (seen.has(lineage)) continue;
    seen.add(lineage);
    for (const l of loaded) {
      if (campaignLineage(l.campaign) !== lineage) continue;
      for (const req of l.campaign.requires ?? []) queue.push(req.id);
    }
  }
  return false;
}

/**
 * Whether the player may open a locked campaign anyway. An author has to be
 * able to play chapter two without finishing chapter one, so this holds for
 * the player's own campaigns while the campaign builder is on. A campaign
 * bundled with a distribution or shipped in a game never opens early.
 */
export function canBypassLock(
  loaded: LoadedCampaign,
  builderOn: boolean,
): boolean {
  return builderOn && loaded.source === "local";
}
