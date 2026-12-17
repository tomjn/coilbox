/**
 * Where a player stands with a campaign, as the Campaigns page shows it (issue
 * #6032). Plain functions, so the stage and the shelf cannot disagree.
 */

import { plural } from "@lingui/core/macro";
import { mostRecentOpen } from "../lib/recency";
import type { LoadedCampaign } from "./campaigns";
import { type CampaignGroup, campaignUnplayableReason } from "./listing";
import {
  type CampaignMission,
  type CampaignRequirement,
  campaignLineage,
  type ProgressFile,
} from "./model";
import {
  activePlaythrough,
  campaignPlaythroughs,
  missionStates,
  resumeMissionId,
} from "./progress";
import { readyMissions } from "./release";
import { campaignFinished } from "./results";
import { campaignLock, requirementMet } from "./unlock";

export type CampaignState =
  | { kind: "locked"; unmet: CampaignRequirement[] }
  | { kind: "draft"; reason: string }
  | { kind: "new" | "playing"; next: CampaignMission | undefined }
  | { kind: "finished" };

export interface CampaignStatus {
  /** By the active playthrough, so a second run of a finished campaign plays. */
  state: CampaignState;
  /** Missions won in the active playthrough, or undefined when there is none. */
  completed: number | undefined;
  /** The missions that count, which `completed` is out of. */
  total: number;
  /** Finished in any playthrough, which earns the card its tick. */
  everFinished: boolean;
}

export function campaignStatus(
  { campaign }: LoadedCampaign,
  campaigns: readonly LoadedCampaign[],
  progress: ProgressFile,
): CampaignStatus {
  const run = activePlaythrough(progress, campaign.id);
  const states = missionStates(campaign, run);
  const state = (): CampaignState => {
    const unmet = campaignLock(campaign, campaigns, progress);
    if (unmet) return { kind: "locked", unmet };
    const reason = campaignUnplayableReason(campaign);
    if (reason) return { kind: "draft", reason };
    if (campaignFinished(campaign, run)) return { kind: "finished" };
    const resume = resumeMissionId(campaign, run);
    return {
      kind: run ? "playing" : "new",
      next: campaign.missions.find((m) =>
        resume ? m.id === resume : states.get(m.id) === "available",
      ),
    };
  };
  return {
    state: state(),
    completed:
      run && [...states.values()].filter((s) => s === "complete").length,
    total: readyMissions(campaign).length,
    everFinished: requirementMet(
      campaignLineage(campaign),
      campaigns,
      progress,
    ),
  };
}

/**
 * The campaign the page opens on: the one played most recently whose active
 * playthrough is not finished, else the first card of the first group.
 */
export function openingCampaign(
  groups: readonly CampaignGroup[],
  progress: ProgressFile,
): LoadedCampaign | undefined {
  const all = groups.flatMap((g) => g.campaigns);
  const run = (l: LoadedCampaign) => activePlaythrough(progress, l.campaign.id);
  return (
    mostRecentOpen(
      all,
      (l) => !!run(l) && !campaignFinished(l.campaign, run(l)),
      (l) => Date.parse(run(l)?.updatedAt ?? "") || 0,
    ) ?? all[0]
  );
}

/** Whether a group holds a playthrough that is started and not finished. */
export function groupInProgress(
  group: CampaignGroup,
  progress: ProgressFile,
): boolean {
  return group.campaigns.some(({ campaign }) =>
    campaignPlaythroughs(progress, campaign.id).some(
      (p) => !campaignFinished(campaign, p),
    ),
  );
}

/** The page's address with a campaign selected. */
export function campaignsPath(campaignId: string | undefined): string {
  return campaignId
    ? `/campaign?${new URLSearchParams({ [SELECTED_PARAM]: campaignId })}`
    : "/campaign";
}

/** The search parameter holding the selected campaign's id. */
export const SELECTED_PARAM = "selected";

/** "2 of 5 missions", for the stage and for a card's accessible name. */
export function missionsWon(completed: number, total: number): string {
  return plural(total, {
    one: `${completed} of # mission`,
    other: `${completed} of # missions`,
  });
}
