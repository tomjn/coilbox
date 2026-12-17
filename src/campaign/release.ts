/**
 * Which missions a player has (issue #6214). Every count and every list asks
 * here, so no two of them can disagree.
 */

import { isReady, type Release } from "../scenario/release";
import type { Campaign, CampaignMission } from "./model";

/** The missions that count towards unlocking, finishing and "N of M". */
export function readyMissions<M extends { release?: Release }>(campaign: {
  missions: readonly M[];
}): M[] {
  return campaign.missions.filter(isReady);
}

/**
 * The missions to list: the Ready and Locked ones for a player, and all of them
 * for the campaign's author.
 */
export function shownMissions(
  campaign: Campaign,
  author = false,
): CampaignMission[] {
  if (author) return campaign.missions;
  return campaign.missions.filter((m) => m.release?.players !== "hidden");
}

/**
 * The mission whose art stands for the campaign: the first Ready one, else the
 * first listed one, so that a hidden mission's art is never a card's picture.
 */
export function leadMission(campaign: Campaign): CampaignMission | undefined {
  return readyMissions(campaign)[0] ?? shownMissions(campaign)[0];
}
