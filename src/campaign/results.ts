import { DIFFICULTIES, type Difficulty } from "../scenario/model";
import {
  type Campaign,
  type CampaignMission,
  type CampaignProgress,
  campaignLineage,
  type ProgressFile,
} from "./model";
import {
  activePlaythrough,
  campaignPlaythroughs,
  missionStates,
} from "./progress";
import { readyMissions } from "./release";

/**
 * Pure progress transitions for the play flow, kept apart from the run hook so the
 * win/loss bookkeeping is directly unit-testable (no React / frame imports).
 * Progress is stored as one opaque document keyed by campaign id (see model.ts);
 * each transition returns a fresh document, never mutating its input.
 */

/**
 * Write `change` to one of the campaign's playthroughs, the active one when
 * `playthroughId` is not given, starting it when there is none. Writing to
 * another one leaves the active one active. The playthrough is spread rather
 * than rebuilt field by field, so what it carries that has nothing to do with
 * winning, its difficulty, survives a win and a loss.
 */
function writeRun(
  file: ProgressFile,
  campaignId: string,
  playthroughId: string | undefined,
  now: string,
  change: (prev: CampaignProgress) => Partial<CampaignProgress>,
): ProgressFile {
  const others = campaignPlaythroughs(file, campaignId);
  const active = activePlaythrough(file, campaignId);
  const id = playthroughId ?? active?.id ?? crypto.randomUUID();
  const prev = others.find((p) => p.id === id) ?? {
    id,
    startedAt: now,
    completedMissionIds: [],
    updatedAt: "",
  };
  const next = { ...prev, ...change(prev), updatedAt: now };
  return {
    ...file,
    campaigns: {
      ...file.campaigns,
      [campaignId]: {
        activeId: active?.id ?? next.id,
        playthroughs: others.some((p) => p.id === next.id)
          ? others.map((p) => (p.id === next.id ? next : p))
          : [...others, next],
      },
    },
  };
}

/**
 * Record a mission win: add its id to `completedMissionIds` (deduped) and mark it
 * as last-played. Returns a new {@link ProgressFile}.
 *
 * `vars` is what the mission ended with for its persistent vars (issue #5294).
 * Each one replaces the saved value of the same name, and a saved var the
 * mission did not carry is kept, because a later mission may still read it.
 */
export function applyVictory(
  file: ProgressFile,
  campaignId: string,
  missionId: string,
  now: string = new Date().toISOString(),
  vars?: Record<string, number>,
  playthroughId?: string,
): ProgressFile {
  return writeRun(file, campaignId, playthroughId, now, (prev) => {
    const completed = new Set(prev.completedMissionIds);
    completed.add(missionId);
    const carried =
      vars && Object.keys(vars).length > 0
        ? { ...prev.vars, ...vars }
        : prev.vars;
    return {
      completedMissionIds: [...completed],
      lastPlayedMissionId: missionId,
      ...(carried ? { vars: carried } : {}),
    };
  });
}

/**
 * Record a mission loss: update `lastPlayedMissionId` only, leaving completion
 * untouched (a defeat never advances the campaign). It takes no vars: the
 * mission will be played again, and what a failed attempt left its vars at is
 * not where the next attempt should start (issue #5294). Returns a new
 * {@link ProgressFile}.
 */
export function applyDefeat(
  file: ProgressFile,
  campaignId: string,
  missionId: string,
  now: string = new Date().toISOString(),
  playthroughId?: string,
): ProgressFile {
  return writeRun(file, campaignId, playthroughId, now, () => ({
    lastPlayedMissionId: missionId,
  }));
}

/**
 * The difficulty this run is being played at, or undefined when nobody chose
 * (issue #2220).
 *
 * The progress document is stored as opaque JSON and read back without
 * validation, so the narrowing happens here: a level this build cannot rank is
 * read as no choice rather than passed on to the engine, where it would become a
 * modoption the runtime warns about and then ignores.
 */
export function runDifficulty(
  file: ProgressFile,
  campaignId: string,
): Difficulty | undefined {
  const said = activePlaythrough(file, campaignId)?.difficulty;
  return DIFFICULTIES.find((level) => level === said);
}

/**
 * Record the difficulty for a campaign run, leaving its completions alone.
 *
 * Changeable at any point in the run, which is the whole reason the choice is
 * worth having: a player who finds mission 4 too hard drops the level and plays
 * mission 4 again. The missions already beaten stay beaten, because they were.
 */
export function chooseDifficulty(
  file: ProgressFile,
  campaignId: string,
  difficulty: Difficulty,
  now: string = new Date().toISOString(),
): ProgressFile {
  return writeRun(file, campaignId, undefined, now, () => ({ difficulty }));
}

/**
 * Whether a run has finished the campaign: every Ready mission that is not
 * skippable is complete. A campaign with no such mission is never finished.
 */
export function campaignFinished(
  campaign: Campaign,
  progress: CampaignProgress | undefined,
): boolean {
  const required = readyMissions(campaign).filter((m) => !m.skippable);
  if (required.length === 0) return false;
  const completed = new Set(progress?.completedMissionIds ?? []);
  return required.every((m) => completed.has(m.id));
}

/**
 * Note the first time the campaign is finished in the file's `finished`
 * record, by lineage. Call after {@link applyVictory}, with the playthrough it
 * wrote to when that may not be the active one. The entry is written once and
 * never changed or removed, so what a player unlocked stays unlocked.
 */
export function recordFinished(
  file: ProgressFile,
  campaign: Campaign,
  now: string = new Date().toISOString(),
  playthroughId?: string,
): ProgressFile {
  const lineage = campaignLineage(campaign);
  if (file.finished[lineage]) return file;
  const played = playthroughId
    ? campaignPlaythroughs(file, campaign.id).find(
        (p) => p.id === playthroughId,
      )
    : activePlaythrough(file, campaign.id);
  if (!campaignFinished(campaign, played)) return file;
  return { ...file, finished: { ...file.finished, [lineage]: now } };
}

/**
 * Record the finishes of every playthrough, for wins saved before `finished`
 * existed. Without an entry, what such a player unlocked locks again when the
 * campaign gains a Ready mission (issue #6214). Returns `file` itself when
 * nothing changes.
 */
export function recordEarlierFinishes(
  file: ProgressFile,
  campaigns: readonly Campaign[],
  now: string = new Date().toISOString(),
): ProgressFile {
  let next = file;
  for (const campaign of campaigns) {
    for (const { id } of campaignPlaythroughs(file, campaign.id)) {
      next = recordFinished(next, campaign, now, id);
    }
  }
  return next;
}

/**
 * The next mission to offer after finishing `afterId`: the first mission *later
 * in play order* that is now available, or `null` when there's none (the last
 * mission, or a locked gap) — which the UI reads as "campaign complete".
 */
export function nextAvailableMission(
  campaign: Campaign,
  progress: CampaignProgress | undefined,
  afterId: string,
): CampaignMission | null {
  const states = missionStates(campaign, progress);
  const from = campaign.missions.findIndex((m) => m.id === afterId);
  for (let i = from + 1; i < campaign.missions.length; i++) {
    const m = campaign.missions[i];
    if (states.get(m.id) === "available") return m;
  }
  return null;
}
