import { t } from "@lingui/core/macro";
import { isReady } from "../scenario/release";
import type {
  Campaign,
  CampaignProgress,
  CampaignRuns,
  Playthrough,
  ProgressFile,
} from "./model";
import { readyMissions } from "./release";

/** The empty progress document, matching the plugin's default. */
export function emptyProgressFile(): ProgressFile {
  return { schemaVersion: 2, campaigns: {}, finished: {} };
}

/**
 * The one parser of the progress file. The plugin stores it without reading it,
 * and reading does not write it back.
 *
 * An entry with `playthroughs` is version 2 whatever the file's version says,
 * because an older build writes `schemaVersion: 1` over an upgraded file. Any
 * other entry is a version 1 record and becomes a single playthrough. Its id is
 * the campaign id, so it is the same on every read until a result saves it.
 *
 * A damaged file throws: text that is not a JSON object, or one holding an entry
 * that cannot be read. Skipping what cannot be read would let the next save
 * replace it (issue #6207).
 */
export function readProgressFile(json: string): ProgressFile {
  const file = emptyProgressFile();
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(t`progress.json is not valid JSON`);
  }
  if (!isRecord(parsed)) {
    throw new Error(t`progress.json is not a JSON object`);
  }
  const { campaigns = {}, finished = {} } = parsed;
  if (!isRecord(campaigns) || !isRecord(finished)) throw damagedEntry();
  file.finished = finished as Record<string, string>;
  for (const [campaignId, entry] of Object.entries(campaigns)) {
    if (!isRecord(entry)) throw damagedEntry();
    if (!Array.isArray(entry.playthroughs)) {
      const record = entry as unknown as CampaignProgress;
      file.campaigns[campaignId] = {
        activeId: campaignId,
        playthroughs: [
          { ...record, id: campaignId, startedAt: record.updatedAt },
        ],
      };
      continue;
    }
    const { activeId, playthroughs } = entry as unknown as CampaignRuns;
    if (!playthroughs.every(isRecord)) throw damagedEntry();
    if (playthroughs.length === 0) continue;
    file.campaigns[campaignId] = {
      activeId: playthroughs.some((p) => p.id === activeId)
        ? activeId
        : mostRecentlyPlayed(playthroughs).id,
      playthroughs,
    };
  }
  return file;
}

function damagedEntry(): Error {
  return new Error(t`progress.json holds an entry that cannot be read`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** By `updatedAt`, reading one that is no date as the oldest. */
export function mostRecentlyPlayed(playthroughs: Playthrough[]): Playthrough {
  const at = (p: Playthrough) => Date.parse(p.updatedAt) || 0;
  return playthroughs.reduce((best, p) => (at(p) > at(best) ? p : best));
}

/** Every playthrough of a campaign, none when it has not been played. */
export function campaignPlaythroughs(
  file: ProgressFile,
  campaignId: string,
): Playthrough[] {
  return file.campaigns[campaignId]?.playthroughs ?? [];
}

/** The playthrough being played, or undefined for an unplayed campaign. */
export function activePlaythrough(
  file: ProgressFile,
  campaignId: string,
): Playthrough | undefined {
  const activeId = file.campaigns[campaignId]?.activeId;
  return campaignPlaythroughs(file, campaignId).find((p) => p.id === activeId);
}

/**
 * The mission to resume for a campaign (issue #374's "continue playing"
 * affordance), or `undefined` if there's nothing to resume: no progress yet,
 * the last-played mission was itself already completed (nothing left hanging
 * mid-attempt), or it references a mission the campaign no longer has (an
 * authored mission removed after it was played) or one that is not Ready.
 */
export function resumeMissionId(
  campaign: Campaign,
  progress: CampaignProgress | undefined,
): string | undefined {
  const missionId = progress?.lastPlayedMissionId;
  if (!missionId) return undefined;
  if (progress.completedMissionIds.includes(missionId)) return undefined;
  if (!readyMissions(campaign).some((m) => m.id === missionId))
    return undefined;
  return missionId;
}

/** A mission's play state, derived from the campaign order and saved progress. */
export type MissionState = "locked" | "available" | "complete";

/**
 * Derive every mission's play state for a campaign given its saved progress.
 *
 * v1 (linear) rule, walking the array in play order:
 *   - complete  — the mission's id is in `completedMissionIds`.
 *   - available — it's the first mission, OR the previous mission is complete, OR
 *     the mission is skippable and the previous mission is itself available.
 *   - locked    — otherwise.
 *
 * A mission that is not Ready is locked, even one won before, and the rules
 * above walk past it (issue #6214).
 *
 * The skippable clause lets a run advance past an optional mission the player
 * hasn't finished: a skippable mission whose predecessor is merely *available*
 * (reached but not beaten) is itself available, so the chain doesn't dead-end.
 */
export function missionStates(
  campaign: Campaign,
  progress: CampaignProgress | undefined,
): Map<string, MissionState> {
  const completed = new Set(progress?.completedMissionIds ?? []);
  const states = new Map<string, MissionState>();

  let prevState: MissionState | undefined;
  for (const mission of campaign.missions) {
    if (!isReady(mission)) {
      states.set(mission.id, "locked");
      continue;
    }
    let state: MissionState;
    if (completed.has(mission.id)) {
      state = "complete";
    } else if (
      prevState === undefined ||
      prevState === "complete" ||
      (mission.skippable && prevState === "available")
    ) {
      state = "available";
    } else {
      state = "locked";
    }
    states.set(mission.id, state);
    prevState = state;
  }

  return states;
}
