import type { ReplayProvenance } from "../content/replayUserState";
import type { Difficulty } from "../scenario/model";
import type { Campaign, Playthrough, ProgressFile } from "./model";
import { campaignPlaythroughs, mostRecentlyPlayed } from "./progress";
import { recordFinished } from "./results";

/**
 * Starting, switching and deleting a playthrough. Like the transitions in
 * `results.ts`, each returns a fresh document and never changes its input.
 */

/** Add a playthrough with no wins and make it active. */
export function startPlaythrough(
  file: ProgressFile,
  campaignId: string,
  difficulty?: Difficulty,
  now: string = new Date().toISOString(),
): ProgressFile {
  const next: Playthrough = {
    id: crypto.randomUUID(),
    startedAt: now,
    completedMissionIds: [],
    updatedAt: now,
    ...(difficulty ? { difficulty } : {}),
  };
  return {
    ...file,
    campaigns: {
      ...file.campaigns,
      [campaignId]: {
        activeId: next.id,
        playthroughs: [...campaignPlaythroughs(file, campaignId), next],
      },
    },
  };
}

/**
 * Make a playthrough active. Its `updatedAt` is left alone, because that is when
 * it was last played.
 */
export function switchPlaythrough(
  file: ProgressFile,
  campaignId: string,
  playthroughId: string,
): ProgressFile {
  const playthroughs = campaignPlaythroughs(file, campaignId);
  if (!playthroughs.some((p) => p.id === playthroughId)) return file;
  return {
    ...file,
    campaigns: {
      ...file.campaigns,
      [campaignId]: { activeId: playthroughId, playthroughs },
    },
  };
}

/**
 * Remove a playthrough. Removing the active one makes the most recently played
 * one active, and removing the last one removes the campaign's entry.
 *
 * `finished` is never cleared. A campaign finished before that record existed
 * has no entry, so one is written here when the removed playthrough finishes it,
 * which keeps what it unlocked unlocked.
 */
export function deletePlaythrough(
  file: ProgressFile,
  campaign: Campaign,
  playthroughId: string,
  now: string = new Date().toISOString(),
): ProgressFile {
  const all = campaignPlaythroughs(file, campaign.id);
  const playthroughs = all.filter((p) => p.id !== playthroughId);
  if (playthroughs.length === all.length) return file;
  const kept = recordFinished(file, campaign, now, playthroughId);
  const campaigns = { ...kept.campaigns };
  const { activeId } = campaigns[campaign.id];
  if (playthroughs.length === 0) {
    delete campaigns[campaign.id];
  } else {
    campaigns[campaign.id] = {
      activeId:
        activeId === playthroughId
          ? mostRecentlyPlayed(playthroughs).id
          : activeId,
      playthroughs,
    };
  }
  return { ...kept, campaigns };
}

/**
 * Which replays a mission's battle history lists: the active playthrough's
 * attempts, and those recorded before replays carried a playthrough id.
 */
export function missionAttempt(
  campaignId: string,
  missionId: string,
  playthroughId: string | undefined,
): (p: ReplayProvenance) => boolean {
  return (p) =>
    p.mode === "campaign" &&
    p.campaignId === campaignId &&
    p.missionId === missionId &&
    (p.playthroughId === undefined || p.playthroughId === playthroughId);
}
