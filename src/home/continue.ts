import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";
import type { LucideIcon } from "lucide-react";
import {
  CircleArrowUp,
  Flag,
  Gamepad2,
  Milestone,
  Orbit,
  Rocket,
  Save,
  Swords,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useCampaignProgress, useCampaigns } from "../campaign/campaigns";
import type { MissionNeed } from "../campaign/missionNeeds";
import type {
  Campaign,
  CampaignMission,
  ProgressFile,
} from "../campaign/model";
import { activePlaythrough, resumeMissionId } from "../campaign/progress";
import { stripVersion } from "../career/games";
import { useConquestState, useGalaxies } from "../conquest/conquests";
import { listedHandmadeMaps } from "../conquest/handmade/conquest";
import { useHandmadeMaps } from "../conquest/handmade/useHandmadeMaps";
import type { ConquestStateFile } from "../conquest/model";
import { conquestTitle, type TitledGalaxy } from "../conquest/rules";
import type { SaveFile } from "../content/bindings";
import { mostRecentOpen } from "../lib/recency";
import { useInBattleKey } from "../multiplayer/battle/useBattleRoomKey";
import type { Battle, LobbyState } from "../multiplayer/bindings";
import { isOaBattle } from "../multiplayer/oaHost";
import { initialMirror, useConnection } from "../multiplayer/store";
import type { StoredSkirmishDraft } from "../play/drafts";
import { useSkirmishDraft } from "../play/drafts";
import type { SkirmishPreset } from "../play/presets";
import { useSkirmishPresets } from "../play/presets";
import { savedAt, saveLine } from "../play/saveFacts";
import type { SaveResume } from "../play/saveResume";
import { writeSaveKey } from "../play/saveSelection";
import type { SaveCard, SaveListing } from "../play/saves";
import { useSaveCards } from "../play/useSaveCards";
import { useSaveResume } from "../play/useSaveResume";
import { getGameMatcher, getProfile } from "../profile/profile";
import {
  resolveStart,
  type StartResolution,
  type StartScenario,
} from "../profile/start";
import type { RunStatus } from "../runlite/model";
import { useRuns } from "../runlite/runs";
import type { Scenario } from "../scenario/model";
import { scenarioRoute, storedScenarios } from "../scenario/scenarios";
import { type ScenarioWins, useScenarioWins } from "../scenario/wins";
import { useAvailableUpdate } from "../updater/UpdaterProvider";

/** Which part of Coilbox a resume candidate came from. */
export type ResumeKind =
  | "battle"
  | "warpath"
  | "conquest"
  | "campaign"
  | "skirmish"
  | "save"
  | "update"
  | "start";

/**
 * One thing the player could pick up again.
 *
 * The wording lives here rather than in the zones so the Continue hero and the
 * resume rail describe the same run identically, and so a card's copy is decided
 * once whichever slot it lands in.
 */
export interface ResumeCandidate {
  /** Unique across kinds, so a React list can key on it. */
  id: string;
  kind: ResumeKind;
  /** The thing itself: a sector name, a campaign, a battle. */
  title: string;
  /** One line of where you got to. */
  detail: string;
  /** Router path the card goes to. */
  to: string;
  /** When it was last touched, in ms since the epoch. Always finite. */
  touchedAt: number;
  /**
   * When this stops being resumable.
   *
   * Absent means it waits indefinitely, which is true of everything saved to
   * disk. A number is a deadline in ms since the epoch. `"soon"` says the window
   * closes on an event nobody can put a clock on, which is the rejoinable battle:
   * the only signal is the host leaving the match, and no source records when
   * that will be.
   */
  expiresAt?: number | "soon";
  /**
   * The mission a `start` candidate opens, and the campaign it belongs to. Only
   * that kind carries it. The hero reads the campaign's art from it and checks
   * whether the mission's game and map are installed.
   */
  start?: { campaign: Campaign; mission: CampaignMission };
  /**
   * The scenario a `start` candidate opens, when the profile names one bundled
   * on its own instead of a campaign mission (issue #3549). The hero checks
   * whether its game and map are installed.
   */
  startScenario?: Scenario;
  /**
   * The map a `skirmish` or `save` candidate plays on. The hero draws its
   * minimap, since the card's title alone does not say whether it names a map
   * (#5080).
   */
  mapName?: string;
  /**
   * The title is still being read, so `title` is empty and the card shows a
   * placeholder in its place. Only a conquest sets it, while the galaxies a
   * game carries are still being listed (#5080).
   */
  titlePending?: boolean;
}

/** What a card calls a kind of thing, and what its action offers to do. */
export interface ResumeKindCopy {
  /** The line above the title, saying what sort of thing this is. */
  label: MessageDescriptor;
  /** The action's own words. Says where it takes you, not just "go". */
  action: MessageDescriptor;
}

/**
 * The words that depend on the kind rather than on the run.
 *
 * Here for the same reason `title` and `detail` are: the Continue hero (#993) and
 * the resume rail (#994) must not each invent their own name for a Warpath run.
 * The per-run wording is built by the candidate functions above. This is the
 * per-kind wording, which is fixed, so it is a table rather than a function.
 *
 * The battle is the one that says "Rejoin", because a match already running is
 * the only thing here you left mid-flight rather than saved. The skirmish says
 * "Open setup" because {@link skirmishCandidate} points at the setup screen and
 * does not load the preset for you.
 */
export const RESUME_KIND_COPY: Record<ResumeKind, ResumeKindCopy> = {
  battle: { label: msg`Multiplayer battle`, action: msg`Rejoin battle` },
  warpath: { label: msg`Warpath run`, action: msg`Resume run` },
  conquest: { label: msg`Conquest`, action: msg`Resume conquest` },
  campaign: { label: msg`Campaign`, action: msg`Resume mission` },
  skirmish: { label: msg`Skirmish setup`, action: msg`Open setup` },
  // The action opens the Save games page on the save, as the skirmish's opens
  // its setup. Home never starts the engine.
  save: { label: msg`Saved game`, action: msg`Resume` },
  // Not a thing you left, unlike everything above it, but it competes for the
  // same slots on the same rule. The action goes to the updates page rather
  // than installing from the card: an update is a restart, so it is not
  // something to set off with one click from the welcome screen.
  update: { label: msg`Coilbox update`, action: msg`Update Coilbox` },
  // The one card here that is not a thing you left. A distribution's profile
  // names it as where a new player begins (issue #3378).
  start: { label: msg`Start here`, action: msg`Start mission` },
};

/**
 * The icon for each kind, matching the sidebar item that kind lives under.
 *
 * Beside {@link RESUME_KIND_COPY} for the same reason: the Continue hero (#993)
 * and the resume rail (#994) both draw it, and the same run must not be a rocket
 * in one and something else in the other. Hardcoded rather than read off the nav,
 * because a profile can hide a nav item (`useVisible`) and the card still has to
 * draw something.
 */
export const RESUME_KIND_ICON: Record<ResumeKind, LucideIcon> = {
  battle: Gamepad2,
  warpath: Rocket,
  conquest: Orbit,
  campaign: Milestone,
  skirmish: Swords,
  save: Save,
  update: CircleArrowUp,
  start: Flag,
};

/** Whether the window is still open at `now`. `"soon"` has not closed yet. */
function stillOpen(c: ResumeCandidate, now: number): boolean {
  return typeof c.expiresAt !== "number" || c.expiresAt > now;
}

/** Whether the window closes at all. Anything with an `expiresAt` pre-empts. */
function timeCritical(c: ResumeCandidate): boolean {
  return c.expiresAt !== undefined;
}

/**
 * Order resume candidates best-first.
 *
 * Two rules:
 *
 * 1. Most recently touched wins, whatever its type. Coming back to Coilbox, the
 *    thing you were doing last is the thing you most likely want.
 * 2. Except that an entry whose window closes pre-empts one that waits. A battle
 *    you can still rejoin beats a Warpath run you touched an hour ago, because
 *    the rejoin window shuts and the run does not.
 *
 * Anything whose window has already shut is dropped rather than sorted, so a
 * closed rejoin cannot be promoted by rule 2 into a slot it no longer deserves.
 * So is anything with an unreadable timestamp, because a `NaN` comparison would
 * put the page in an arbitrary order (campaign progress can carry an empty
 * `updatedAt`, which parses to `NaN`).
 *
 * Equal timestamps keep the order they arrived in. `Array.prototype.sort` is
 * stable, so ties resolve to the fixed order {@link collectCandidates} builds,
 * and the page does not shuffle between renders.
 *
 * Pure, so the ranking is tested without a UI or a mocked hook.
 */
export function rankCandidates(
  candidates: readonly ResumeCandidate[],
  now: number = Date.now(),
): ResumeCandidate[] {
  return candidates
    .filter((c) => Number.isFinite(c.touchedAt) && stillOpen(c, now))
    .sort((a, b) => {
      if (timeCritical(a) !== timeCritical(b)) return timeCritical(a) ? -1 : 1;
      return b.touchedAt - a.touchedAt;
    });
}

/**
 * The fields of a saved run {@link warpathCandidate} reads. A real
 * `RogueliteRun` satisfies it, and a test writes six fields rather than thirty.
 */
export type RunSummary = {
  name: string;
  updatedAt: string;
  settings: { game: { shortname: string } };
  progress: { status: RunStatus; hull: number; maxHull: number };
};

/**
 * The Warpath run to offer: the most recently updated one still in progress.
 *
 * One per source, not one per run. The rail shows at most three runners-up, and
 * three of your own Warpath runs is a worse answer than one of each thing you
 * were doing. The Operations page already opens on exactly one operation for the same reason.
 *
 * Typed against {@link RunSummary}, the handful of fields it reads.
 */
export function warpathCandidate(
  runs: Record<string, RunSummary>,
): ResumeCandidate | undefined {
  const best = mostRecentOpen(
    Object.entries(runs),
    ([, run]) => run.progress.status === "active",
    ([, run]) => Date.parse(run.updatedAt),
  );
  if (!best) return undefined;
  const [id, run] = best;
  const { hull, maxHull } = run.progress;
  const shortname = run.settings.game.shortname;
  return {
    id: `warpath:${id}`,
    kind: "warpath",
    title: run.name,
    // Matches the run card's own subtitle, so the same run reads the same on
    // both screens.
    detail: t`${shortname} · health ${hull}/${maxHull}`,
    to: `/operations/warpath/${encodeURIComponent(id)}`,
    touchedAt: Date.parse(run.updatedAt),
  };
}

/**
 * The campaign mission to offer: the most recently touched campaign that has a
 * mission left hanging mid-attempt, per {@link resumeMissionId}.
 */
export function campaignCandidate(
  campaigns: readonly { campaign: Campaign }[],
  progress: ProgressFile,
): ResumeCandidate | undefined {
  const entries = campaigns.flatMap(({ campaign }) => {
    const saved = activePlaythrough(progress, campaign.id);
    const missionId = resumeMissionId(campaign, saved);
    if (!missionId || !saved) return [];
    const mission = campaign.missions.find((m) => m.id === missionId);
    if (!mission) return [];
    return [{ campaign, mission, touchedAt: Date.parse(saved.updatedAt) }];
  });
  const best = mostRecentOpen(
    entries,
    (e) => Number.isFinite(e.touchedAt),
    (e) => e.touchedAt,
  );
  if (!best) return undefined;
  return {
    id: `campaign:${best.campaign.id}`,
    kind: "campaign",
    title: best.campaign.title,
    detail: best.mission.title,
    to: `/campaign/${encodeURIComponent(best.campaign.id)}/${encodeURIComponent(best.mission.id)}`,
    touchedAt: best.touchedAt,
  };
}

/** A galaxy as the resume list sees it: a hand-made map lists only its title. */
type ListedGalaxy = { id: string } & TitledGalaxy;

/**
 * The conquest to offer: the most recently updated active conquest whose galaxy
 * is listed.
 *
 * Only the galaxy's name is read, so this takes the fields {@link conquestTitle}
 * needs and a real `LoadedGalaxy[]` still satisfies it.
 *
 * `titlesPending` says the galaxy list is not complete yet. The maps a game
 * carries in its archive are listed only once every installed game has been
 * read, one unitsync run each, and that took long enough to hold the whole
 * resume row back (#5080). Everything else this card says comes from the state
 * file, so while the list is pending a conquest with no listed galaxy is still
 * offered, with `titlePending` set for the card to show its title is coming.
 * Once the list is complete, a conquest whose galaxy is not on it is skipped
 * for the next one, as a galaxy that was removed always was.
 */
export function conquestCandidate(
  galaxies: readonly { galaxy: ListedGalaxy }[],
  file: ConquestStateFile,
  titlesPending = false,
): ResumeCandidate | undefined {
  const titles = new Map(
    galaxies.map((g) => [
      g.galaxy.id,
      conquestTitle(g.galaxy, file.conquests[g.galaxy.id]),
    ]),
  );
  const best = mostRecentOpen(
    Object.entries(file.conquests),
    ([id, state]) =>
      state?.status === "active" && (titlesPending || titles.has(id)),
    ([, state]) => Date.parse(state?.updatedAt ?? ""),
  );
  if (!best) return undefined;
  const [id, state] = best;
  if (!state) return undefined;
  const title = titles.get(id);
  const turn = state.turn;
  return {
    id: `conquest:${id}`,
    kind: "conquest",
    title: title ?? "",
    ...(title === undefined && { titlePending: true }),
    detail: t`Turn ${turn}`,
    to: `/operations/conquest/${encodeURIComponent(id)}`,
    touchedAt: Date.parse(state.updatedAt),
  };
}

/**
 * The operation to offer: the conquest or the Warpath run in progress that was
 * played most recently (issue #6366).
 *
 * Conquest and Warpath are one source, so the row never shows one card of each.
 * The card keeps the kind of the one it picked, so its label, icon and words do
 * not change. A tie on the timestamp goes to the run, as it did when each had a
 * candidate of its own.
 */
export function operationCandidate(
  runs: Record<string, RunSummary>,
  galaxies: readonly { galaxy: ListedGalaxy }[],
  file: ConquestStateFile,
  titlesPending = false,
): ResumeCandidate | undefined {
  const run = warpathCandidate(runs);
  const conquest = conquestCandidate(galaxies, file, titlesPending);
  if (!run || !conquest) return run ?? conquest;
  return conquest.touchedAt > run.touchedAt ? conquest : run;
}

/**
 * The four fields of the lobby mirror {@link battleCandidate} reads. A real
 * `LobbyState` satisfies it, and a test writes four fields rather than forty.
 */
export type LobbySnapshot = Pick<LobbyState, "myUsername" | "currentBattle"> & {
  battles: Record<string, Pick<Battle, "host" | "title" | "engine">>;
  users: Record<string, { status: { ingame: boolean } }>;
};

/**
 * The battle to offer: the one you are in, whose host is in the match.
 *
 * The host going in-game is what starts a match, so a host in-game while you are
 * still in the lobby means the match is running without you and the battle room's
 * Rejoin banner (#979) is what you want. That banner also checks that your own
 * engine has exited and that the map and game are installed, which are questions
 * only the battle room can answer. Those gate the launch rather than the offer,
 * so the card still points you at the room and the room decides.
 *
 * Nothing about this is persisted, so it exists only while the lobby snapshot
 * says so, and it vanishes on its own the moment the host leaves the match.
 */
export function battleCandidate(
  state: LobbySnapshot | null,
  now: number,
): ResumeCandidate | undefined {
  if (!state || state.currentBattle == null) return undefined;
  const battle = state.battles[String(state.currentBattle)];
  if (!battle) return undefined;
  // Open Annihilation started by itself and has no room to go back to.
  if (isOaBattle(battle)) return undefined;
  // Hosting it ourselves means we start the match rather than rejoin it.
  if (battle.host === state.myUsername) return undefined;
  if (!state.users[battle.host]?.status.ingame) return undefined;
  const host = battle.host;
  return {
    id: `battle:${state.currentBattle}`,
    kind: "battle",
    title: battle.title,
    detail: t`Match in progress · hosted by ${host}`,
    to: "/battle",
    // The match is running as we look at it, so "now" is when it was touched.
    // Only ever compared against another closing window, of which there is one.
    touchedAt: now,
    expiresAt: "soon",
  };
}

/**
 * The skirmish setup to offer: the working draft, falling back to the most
 * recently used saved preset.
 *
 * The draft is the truer answer, because it is the setup that was on screen. A
 * match tweaked for ten minutes and never saved is exactly what Continue exists
 * for, and offering the preset you happened to load a week ago instead is a wrong
 * answer rather than a missing one. `SkirmishPage` stamps `touchedAt` on the
 * debounced write that already persists the draft (#1011), so the draft can be
 * ranked against a Warpath run the same way every other source is.
 *
 * The draft wins whenever it is stamped, rather than the two being compared by
 * recency. Loading a preset writes the draft, so the draft is never the staler of
 * the two by anything more than the debounce, and "whichever is newer" would be a
 * second rule to explain for a case that does not arise.
 *
 * An unstamped draft is treated as no candidate, not as epoch zero and not as
 * now. Epoch zero would show a skirmish card claiming a recency it does not have,
 * and now would jump a week-old setup over a run played this morning. Falling
 * back to the presets keeps the old answer for one visit, until the setup screen
 * next writes. A draft naming no game or map is unoffered for the same reason:
 * those two words are the whole card.
 *
 * The game is named without its version (#5080). The draft holds the archive's
 * whole name, which for a test build of Beyond All Reason is a hash longer than
 * the game's own name, and it took most of the hero's width.
 */
export function skirmishCandidate(
  draft: StoredSkirmishDraft,
  presets: readonly SkirmishPreset[],
): ResumeCandidate | undefined {
  const { touchedAt, gameName, mapName } = draft;
  // Singleplayer does not open on a game the filter excludes, so the card does
  // not name one.
  const match = getGameMatcher();
  const offered = (name: string) => !match || match(name);
  if (
    offered(gameName) &&
    touchedAt !== undefined &&
    Number.isFinite(touchedAt) &&
    gameName &&
    mapName
  )
    return {
      id: "skirmish:draft",
      kind: "skirmish",
      title: mapName,
      detail: stripVersion(gameName),
      to: "/play/skirmish",
      touchedAt,
      mapName,
    };
  const best = mostRecentOpen(
    presets,
    (p) => offered(p.gameName) && Number.isFinite(Date.parse(p.lastUsedAt)),
    (p) => Date.parse(p.lastUsedAt),
  );
  if (!best) return undefined;
  const { mapName: presetMap } = best;
  const presetGame = stripVersion(best.gameName);
  return {
    id: `skirmish:${best.id}`,
    kind: "skirmish",
    title: best.name,
    detail: t`${presetGame} on ${presetMap}`,
    to: "/play/skirmish",
    touchedAt: Date.parse(best.lastUsedAt),
    mapName: presetMap || undefined,
  };
}

/** What {@link saveCandidate} reads of a save: the listing and the sides. */
type CandidateSave = SaveListing & Pick<SaveFile, "sides" | "youTeam">;

/**
 * The saved game to offer: the newest card whose save Resume can start now
 * (issue #6383).
 *
 * `resumes` is what the Save games page decides for each card, from
 * `decideResume`, so this card and that page cannot disagree about a save. Only
 * a `ready` save counts. One that needs a download is passed over for the next
 * newest, and so is one still being checked, one needing an engine, and a game
 * the player only watched, none of which Resume can start. The card links to the
 * Save games page on the save and never starts the engine from Home.
 *
 * A save whose file gives no time is skipped, as an unstamped skirmish draft is:
 * it would rank as epoch zero and claim a recency it does not have.
 */
export function saveCandidate<S extends CandidateSave>(
  cards: readonly SaveCard<S>[],
  resumes: ReadonlyMap<string, SaveResume>,
): ResumeCandidate | undefined {
  const best = mostRecentOpen(
    cards,
    (c) => resumes.get(c.key)?.kind === "ready" && c.newest.save.modifiedMs > 0,
    (c) => c.newest.save.modifiedMs,
  );
  if (!best) return undefined;
  const { save, record } = best.newest;
  return {
    id: `save:${best.key}`,
    kind: "save",
    title: best.title,
    detail:
      saveLine(save, record?.seconds).join(" · ") || savedAt(save.modifiedMs),
    to: `/play/savegames?${writeSaveKey(new URLSearchParams(), best.key)}`,
    touchedAt: save.modifiedMs,
    mapName: save.mapName || undefined,
  };
}

/**
 * The fields of an available update {@link updateCandidate} reads. Tauri's
 * `Update` satisfies it, and a test writes two strings rather than a resource
 * handle.
 */
export type UpdateSummary = {
  version: string;
  /** RFC 3339, as `tauri-plugin-updater` reformats the manifest's `pub_date`. */
  date?: string;
};

/**
 * The available update, as a card that competes with the rest.
 *
 * It ranks on the release date, not on when the check found it. Detection time
 * is always this session, which would put the update top of the page every
 * launch until it was installed. The release date makes it what it actually is:
 * something that happened on a day, which a run you played yesterday can
 * outrank and a run you last touched in March cannot.
 *
 * No `expiresAt`. An update waits indefinitely, so it never pre-empts a battle
 * you can still rejoin.
 *
 * A manifest with no `pub_date` gives nothing to rank on, so there is no card.
 * The topbar badge is the surface that always shows an update, and the one this
 * is deliberately not a replacement for.
 */
export function updateCandidate(
  update: UpdateSummary | null,
  installedVersion: string | null,
): ResumeCandidate | undefined {
  if (!update) return undefined;
  const touchedAt = update.date ? Date.parse(update.date) : Number.NaN;
  if (!Number.isFinite(touchedAt)) return undefined;
  return {
    id: `update:${update.version}`,
    kind: "update",
    title: `Coilbox ${update.version}`,
    detail: installedVersion
      ? t`You have ${installedVersion}`
      : t`Ready to install`,
    to: "/settings/updates",
    touchedAt,
  };
}

/**
 * The mission a distribution's profile names as where a new player starts
 * (issue #3378), until the player has finished it.
 *
 * Finished is the campaign progress file's answer, the same list the campaign
 * pages read, so there is no flag of this card's own to fall out of step. With
 * `progress` null, a file that could not be read, a campaign mission has no
 * card, since nothing says it is unfinished (issue #6207). A
 * profile with no `start` key, or one naming a campaign that is not bundled,
 * resolves to no candidate and the page is the page it always was.
 *
 * A scenario bundled on its own has no campaign progress to read, so its card
 * goes when the scenario's id is in `wins`, the record the play drawer writes
 * when the player wins one (issue #3549).
 */
export function startCandidate(
  start: StartResolution,
  progress: ProgressFile | null,
  now: number,
  wins: ScenarioWins = {},
): ResumeCandidate | undefined {
  if (start.status === "scenario") {
    const { scenario } = start;
    if (wins[scenario.id]) return undefined;
    return {
      id: `start:scenario:${scenario.id}`,
      kind: "start",
      title: scenario.name,
      detail: `${scenario.setup.gameName} · ${scenario.setup.mapName}`,
      to: scenarioRoute(scenario.id),
      touchedAt: now,
      startScenario: scenario,
    };
  }
  if (start.status !== "ok" || !progress) return undefined;
  const { campaign, mission } = start;
  const done =
    activePlaythrough(progress, campaign.id)?.completedMissionIds ?? [];
  if (done.includes(mission.id)) return undefined;
  return {
    id: `start:${campaign.id}:${mission.id}`,
    kind: "start",
    title: campaign.title,
    detail: mission.title,
    to: `/campaign/${encodeURIComponent(campaign.id)}/${encodeURIComponent(mission.id)}`,
    touchedAt: now,
    start: { campaign, mission },
  };
}

/**
 * What the start card says when the mission cannot be played yet.
 *
 * `needs` is the briefing page's own list of what is not installed. Empty means
 * the card keeps its usual words, so `detail` is null and the mission's title
 * stays. Otherwise the card names what has to be downloaded, in the order the
 * briefing page will download it.
 */
export function startCopy(needs: readonly MissionNeed[]): {
  action: string;
  detail: string | null;
} {
  if (needs.length === 0)
    return { action: i18n._(RESUME_KIND_COPY.start.action), detail: null };
  const names = needs.map((n) =>
    n.kind === "engine" ? t`the engine` : n.name,
  );
  const last = names.pop() ?? "";
  const earlier = names.join(", ");
  const list = names.length ? t`${earlier} and ${last}` : last;
  return {
    action: t`Download and start`,
    detail: t`Download ${list} first`,
  };
}

/**
 * Put the start card ahead of everything already ranked.
 *
 * It is not ranked with the rest because it is not competing on recency: the
 * distribution said this comes first until it is finished. A campaign candidate
 * for the same mission is dropped, since a player who tried the mission and lost
 * would otherwise be offered it twice, once in the hero and once in the rail.
 *
 * With no start card the ranked list comes back untouched.
 */
export function withStart(
  ranked: ResumeCandidate[],
  start: ResumeCandidate | undefined,
): ResumeCandidate[] {
  if (!start) return ranked;
  return [start, ...ranked.filter((c) => c.to !== start.to)];
}

/**
 * Whether a profile's `start` names a scenario, which is the only case the
 * scenario list is read for. False for no `start` and for a campaign `start`,
 * so both leave the home page reading exactly what it read before.
 */
export function namesStartScenario(start: unknown): boolean {
  if (typeof start !== "object" || start === null) return false;
  return (start as { scenario?: unknown }).scenario !== undefined;
}

/**
 * The scenarios `start` may name, read only for a profile whose `start` names
 * one.
 *
 * Every other profile, and plain coilbox, gets the same empty list on every
 * render with nothing read and nothing to wait for. The read is the stored and
 * bundled documents alone, so the home page does not start a content scan to
 * draw one card.
 */
const NO_SCENARIOS: readonly StartScenario[] = [];
function useStartScenarios(): {
  scenarios: readonly StartScenario[];
  loading: boolean;
} {
  const wanted = namesStartScenario(getProfile().start);
  const [scenarios, setScenarios] = useState<readonly StartScenario[] | null>(
    null,
  );
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    storedScenarios()
      .then((loaded) => {
        if (!cancelled) setScenarios(loaded);
      })
      // An unreadable list resolves `start` to a problem, which draws no card.
      .catch(() => {
        if (!cancelled) setScenarios(NO_SCENARIOS);
      });
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  if (!wanted) return { scenarios: NO_SCENARIOS, loading: false };
  return { scenarios: scenarios ?? NO_SCENARIOS, loading: scenarios === null };
}

export interface ResumeSources {
  runs: Record<string, RunSummary>;
  campaigns: readonly { campaign: Campaign }[];
  progress: ProgressFile;
  galaxies: readonly { galaxy: ListedGalaxy }[];
  conquests: ConquestStateFile;
  /** Whether `galaxies` may still be missing some, see {@link conquestCandidate}. */
  galaxiesPending?: boolean;
  lobby: LobbySnapshot | null;
  draft: StoredSkirmishDraft;
  presets: readonly SkirmishPreset[];
  /** Every save on the Save games page, and what Resume does for each. Absent
   *  until they are read. */
  saves?: readonly SaveCard<CandidateSave>[];
  saveResumes?: ReadonlyMap<string, SaveResume>;
  update: UpdateSummary | null;
  /** The running app version, for the update card's second line. */
  installedVersion: string | null;
}

/**
 * Build one candidate per source, in a fixed order.
 *
 * The order is the tiebreak {@link rankCandidates} falls back on, so it is
 * deliberate: the live battle first, then the saved games of play, then the
 * setup screen. A source with nothing to resume contributes nothing, which is
 * every source on a fresh install.
 *
 * Pure, so "this source is absent" is a unit test rather than a mocked hook.
 */
export function collectCandidates(
  sources: ResumeSources,
  now: number = Date.now(),
): ResumeCandidate[] {
  return [
    battleCandidate(sources.lobby, now),
    operationCandidate(
      sources.runs,
      sources.galaxies,
      sources.conquests,
      sources.galaxiesPending,
    ),
    campaignCandidate(sources.campaigns, sources.progress),
    skirmishCandidate(sources.draft, sources.presets),
    saveCandidate(sources.saves ?? [], sources.saveResumes ?? new Map()),
    // Last in the fixed order, so a tie on the timestamp goes to the thing you
    // were playing.
    updateCandidate(sources.update, sources.installedVersion),
  ].filter((c): c is ResumeCandidate => c !== undefined);
}

/**
 * Everything the player could pick up again, best first.
 *
 * The shared collector for milestone 16's Continue zone (#993), which takes
 * `candidates[0]`, and the resume rail (#994), which takes the next three. The
 * greeting asks it whether there is anything at all. Zones never read each
 * other's state, so they all come through here.
 *
 * `loading` is true until every source stored on disk has answered. A zone that
 * renders on the first frame would otherwise show an empty rail and then fill it.
 *
 * Four sources are deliberately not in that flag, which the audit in #1002
 * asked about:
 *
 * - The saved games. Reading every content folder's saves and what each needs
 *   installed is slow, so the saved game joins the row once it is ready (#6383).
 * - The hand-made maps games carry in their archives. They are listed only once
 *   every installed game has been read, one unitsync run each, and waiting for
 *   them held the whole row back on every launch (#5080). The flag waits for the
 *   saved hand-made maps alone, which are a folder read, and a conquest on a
 *   game's map shows with its title still loading (see {@link conquestCandidate}).
 * - The skirmish draft and the saved presets are settings, and `main.tsx` awaits
 *   the settings cache before it renders anything, so `useSetting` answers from
 *   the first frame and there is no half-read state to wait for.
 * - The lobby is a connection rather than a load. It has no settled point to wait
 *   for, and a battle that becomes rejoinable while the page sits open is new
 *   information rather than a late answer, so it arrives when it arrives.
 *
 * No memo: five candidates and a sort is less work than the bookkeeping, and a
 * dependency array would have to lie about `Date.now()`.
 */
export function useResume(): {
  candidates: ResumeCandidate[];
  loading: boolean;
} {
  const runs = useRuns();
  const campaigns = useCampaigns();
  const progress = useCampaignProgress();
  const galaxies = useGalaxies();
  const handmade = useHandmadeMaps();
  const conquests = useConquestState();
  const { presets } = useSkirmishPresets();
  const [draft] = useSkirmishDraft();
  // Not part of `loading` either: reading every content folder's saves and
  // asking what each needs is slow, and the row shows its other cards while it
  // runs. The saved game joins the row when it is ready (#6383).
  const { cards: saves } = useSaveCards();
  const saveResumes = useSaveResume(saves, undefined);
  // The connection the player is in a battle on, which need not be the focused
  // one (issue #2844). Its battle room opens from a bare `/battle`.
  const mirror = useConnection(useInBattleKey())?.mirror ?? initialMirror;
  // Not part of `loading`: the updater checks over the network after launch, so
  // there is no settled point to wait for, and an update found while the page
  // sits open is new information rather than a late answer. Same reasoning as
  // the lobby.
  const { update, version } = useAvailableUpdate();
  const startScenarios = useStartScenarios();
  const { wins } = useScenarioWins();

  const now = Date.now();
  const ranked = rankCandidates(
    collectCandidates(
      {
        runs: runs.runs,
        campaigns: campaigns.campaigns,
        progress: progress.progress,
        galaxies: [...galaxies.galaxies, ...listedHandmadeMaps(handmade.maps)],
        conquests: conquests.file,
        galaxiesPending: handmade.loading,
        lobby: mirror.state,
        draft,
        presets,
        saves,
        saveResumes,
        update,
        installedVersion: version,
      },
      now,
    ),
    now,
  );
  const candidates = withStart(
    ranked,
    startCandidate(
      resolveStart(
        getProfile().start,
        campaigns.campaigns,
        startScenarios.scenarios,
      ),
      progress.error ? null : progress.progress,
      now,
      wins,
    ),
  );

  const loading =
    runs.loading ||
    campaigns.loading ||
    progress.loading ||
    galaxies.loading ||
    handmade.savedLoading ||
    conquests.loading ||
    startScenarios.loading;

  return { candidates, loading };
}
