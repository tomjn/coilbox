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
 * the campaigns a player must finish first in `requires`, by lineage or, for a
 * game's campaign, by id (see {@link answersTo}). The campaigns it names need
 * no change.
 *
 * Returns the requirements that are not met, or null when the campaign is
 * open. `loaded` is every campaign coilbox has listed. A requirement is met
 * when the progress file's `finished` record has its lineage, or when any
 * playthrough of a listed campaign that answers to it finishes it, which covers
 * a campaign finished before `finished` existed. A requirement that leads back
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

/**
 * Whether a requirement naming `id` means this campaign. A requirement names a
 * lineage. A game's campaign also answers to the id in its file, which is what
 * its author sees there (issue #6035).
 */
export function answersTo(loaded: LoadedCampaign, id: string): boolean {
  return (
    campaignLineage(loaded.campaign) === id ||
    (loaded.source === "game" && loaded.campaign.id === id)
  );
}

/** Whether the campaign a requirement names has ever been finished. */
export function requirementMet(
  id: string,
  loaded: readonly LoadedCampaign[],
  progress: ProgressFile,
): boolean {
  if (progress.finished[id]) return true;
  return loaded.some(
    (l) =>
      answersTo(l, id) &&
      // The record is kept by lineage, which `id` may not be.
      (!!progress.finished[campaignLineage(l.campaign)] ||
        campaignPlaythroughs(progress, l.campaign.id).some((p) =>
          campaignFinished(l.campaign, p),
        )),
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
    const id = queue.shift() as string;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const l of loaded) {
      if (!answersTo(l, id)) continue;
      if (campaignLineage(l.campaign) === target) return true;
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
