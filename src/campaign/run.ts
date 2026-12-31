import { t } from "@lingui/core/macro";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { describeError } from "@/i18n/uiError";
import { useCompatSettings } from "../content/compatSettings";
import { useUnitsyncScan } from "../content/config";
import { dependencyBlockReason } from "../content/gameDependencies";
import { loadReplays } from "../content/replayList";
import { useReplayUserState } from "../content/replayUserState";
import { loadLibraries } from "../lego/pack";
import type { BattleConfig } from "../play/bindings";
import { resolveCompatTarget } from "../play/compatTarget";
import { toBattleConfig, usePreferredTarget } from "../play/config";
import {
  type DetectedResult,
  detectBattleResult,
  engineFailureMessage,
} from "../play/detect";
import { missingLaunchDependency } from "../play/launchContent";
import { mapMetalAtLaunch } from "../play/mapMetal";
import { usePlay } from "../play/PlayProvider";
import { type Difficulty, usesDifficulty } from "../scenario/model";
import { launchScenarioForPlayer } from "../scenario/playerLaunch";
import { isReady } from "../scenario/release";
import { useCampaignProgress } from "./campaigns";
import { type MissionNeed, missionNeeds } from "./missionNeeds";
import type { Campaign, CampaignMission } from "./model";
import { launchVars, readReturnedVars } from "./persistentVars";
import { activePlaythrough, campaignPlaythroughs } from "./progress";
import { shownMissions } from "./release";
import {
  applyDefeat,
  applyVictory,
  chooseDifficulty,
  nextAvailableMission,
  recordFinished,
  runDifficulty,
} from "./results";
import { ensureCampaignScenarioMedia } from "./scenarioMedia";
import {
  composeUnits,
  loadUnitCopies,
  missingAtlasPacks,
  writeCarriedCopies,
} from "./units";

/* -------------------------------------------------------------------------- *
 * The mission run hook — install check, launch, automatic result detection from
 * the replay, and the manual result flow as its fallback. Pure progress
 * transitions live in `results.ts`; the pure detection helpers (set-diff,
 * newest-pick, verdict) live in `detect.ts` so they're unit-testable without
 * mocking the Tauri commands used below.
 * -------------------------------------------------------------------------- */

/**
 * The phases the briefing page moves through. Kept here (not a separate route) so
 * the launch promise and its `exitCode` stay in the component that awaits them;
 * the panorama background is continuous across all phases.
 *   briefing → (launch) → checking → result → victory | defeat
 *                              └───────────────↑ (auto-detected, skips `result`)
 * A cancelled launch (`exitCode === null`) returns to `briefing` with no prompt
 * and no detection attempt.
 */
export type MissionRunPhase =
  | "briefing"
  | "checking"
  | "result"
  | "victory"
  | "defeat";

/**
 * What a mission needs installed before it can launch (exact-name match). An
 * atlas is the folder of an atlas pack one of the campaign's units depends on
 * (issue #4517).
 */
export interface MissionRequirement {
  kind: "game" | "map" | "atlas";
  name: string;
}

/**
 * How far a campaign's launch has got: getting ready, waiting on the engine
 * launch, or saving what came back.
 */
export type LaunchStage = "preparing" | "engine" | "finishing";

/**
 * The latest launch of each campaign, held outside the page so that leaving the
 * briefing and coming back does not forget it. The token is the launch's own, so
 * a cancelled one that settles late cannot touch the one started after it.
 */
const launches = new Map<string, { token: symbol; stage: LaunchStage }>();
const launchListeners = new Set<() => void>();

function notifyLaunches() {
  for (const listener of launchListeners) listener();
}

function subscribeLaunches(onChange: () => void): () => void {
  launchListeners.add(onChange);
  return () => {
    launchListeners.delete(onChange);
  };
}

/**
 * Whether this campaign has a launch under way. While the launch itself is
 * pending, `usePlay` decides: the player can give up on one that never settles,
 * and only `usePlay` hears of it.
 */
export function useCampaignLaunching(campaignId: string): boolean {
  const { starting, running } = usePlay();
  const stage = useSyncExternalStore(
    subscribeLaunches,
    () => launches.get(campaignId)?.stage,
  );
  return stage === "engine" ? starting || running : stage !== undefined;
}

/**
 * Whether a launch has been recorded for this campaign and has not ended, read
 * now rather than through a hook. An import asks it after the page that started
 * it has gone, when no hook is left to answer. A launch that never ended only
 * keeps the old copy, which is safe.
 */
export function campaignHasLaunch(campaignId: string): boolean {
  return launches.has(campaignId);
}

/**
 * The atlas packs this campaign's units need and this machine lacks. A copy
 * made here or imported from a file that carried its atlas needs none. Empty
 * while it is being read, and when it cannot be read: a launch then reports
 * the unit that did not load, as it did before.
 */
function useMissingAtlasPacks(campaign: Campaign) {
  const [missing, setMissing] = useState<string[]>([]);
  const [rechecks, setRechecks] = useState(0);
  const hasUnits = (campaign.units?.length ?? 0) > 0;
  // Read through a ref, so a new campaign object alone does not re-run the read.
  const latest = useRef(campaign);
  latest.current = campaign;
  // biome-ignore lint/correctness/useExhaustiveDependencies: rechecks only re-runs the read
  useEffect(() => {
    if (!hasUnits) {
      setMissing([]);
      return;
    }
    let cancelled = false;
    writeCarriedCopies(latest.current)
      .then(() => Promise.all([loadUnitCopies(campaign.id), loadLibraries()]))
      .then(([copies, { all }]) => {
        const installed = new Set(
          all.flatMap((pack) =>
            pack.library.atlases.flatMap(({ file }) =>
              file.folder && !file.shipped ? [file.folder] : [],
            ),
          ),
        );
        if (!cancelled) setMissing(missingAtlasPacks(copies, installed));
      })
      .catch(() => !cancelled && setMissing([]));
    return () => {
      cancelled = true;
    };
  }, [hasUnits, campaign.id, rechecks]);
  return { missing, recheck: () => setRechecks((n) => n + 1) };
}

/**
 * Why a mission cannot be played whatever is installed, or null when its
 * snapshot names both a game and a map (issue #2245).
 *
 * The preset picker offers a preset reading "No game · No map" as readily as a
 * complete one, so an author can leave a mission short of either. That is not a
 * missing install and no download fixes it, which is the distinction the install
 * check below cannot make on its own: nothing is installed under the empty name,
 * so an exact-name match reads an unnamed map as one the machine does not have.
 *
 * The sentence is the campaign list's, from `campaignUnplayableReason` in
 * `listing.ts`, including numbering the mission from one. The list already says
 * "Mission 3 has no map" about this mission and the two must not contradict each
 * other, so `missionGate.test.tsx` pins them together.
 */
export function missionUnfinishedReason(
  campaign: Campaign,
  mission: CampaignMission,
): string | null {
  const noGame = !mission.snapshot?.gameName;
  const noMap = !mission.snapshot?.mapName;
  if (!noGame && !noMap) return null;
  // The number a player's list shows. A hidden mission has none.
  const position =
    shownMissions(campaign).findIndex((m) => m.id === mission.id) + 1;
  if (position === 0) {
    if (noGame && noMap) return t`This mission has no game or map`;
    if (noGame) return t`This mission has no game`;
    return t`This mission has no map`;
  }
  if (noGame && noMap) return t`Mission ${position} has no game or map`;
  if (noGame) return t`Mission ${position} has no game`;
  return t`Mission ${position} has no map`;
}

/**
 * Drive one mission's play flow: resolve the launch target, check the mission's
 * game+map are installed, launch through {@link usePlay}, then determine the
 * outcome and persist progress. After a non-cancelled exit the new replay is
 * decoded (see `detect.ts`) to auto-resolve Victory/Defeat; when the replay
 * can't be found or its winner can't be read, the player is asked directly via
 * the manual Victory/Defeat prompt instead.
 *
 * A mission carrying a scenario goes through `launchScenarioForPlayer`, the
 * player's wrapper over `launchScenario`, instead of building the config here,
 * so there is one compile-write-validate path and the campaign gets its
 * refusals for free. Everything after the engine exits is the same either way.
 */
export function useMissionRun(campaign: Campaign, mission: CampaignMission) {
  const {
    target,
    loading: targetLoading,
    refresh: refreshTarget,
  } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const { running, launch } = usePlay();
  const { progress, update } = useCampaignProgress();
  const { setProvenance } = useReplayUserState();
  const [compatSettings] = useCompatSettings();

  const [phase, setPhase] = useState<MissionRunPhase>("briefing");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const launching = useCampaignLaunching(campaign.id);
  const stage = useSyncExternalStore(
    subscribeLaunches,
    () => launches.get(campaign.id)?.stage,
  );
  // Set only when the just-shown victory/defeat was auto-detected from the
  // replay, so the page can show a small "detected, not reported" note.
  const [autoDetected, setAutoDetected] = useState(false);
  // What the last launch left out of the campaign's builder units: weapons it
  // could not carry and builders the base game lacks or never reads a build
  // list for. Kept after the game closes, the way the Test drawer keeps them.
  const [leftOut, setLeftOut] = useState<string[]>([]);
  // What the last launch left its persistent vars at, read back from the file
  // the runtime wrote beside the replay (issue #5294). Only a win saves them,
  // so they wait here until the result is known, automatically or from the
  // player's own Victory.
  const returnedVars = useRef<Record<string, number> | null>(null);
  // The playthrough the last launch was made from, which takes its result
  // however long the game ran and whichever is active by then.
  const launchedId = useRef<string | undefined>(undefined);

  const atlasPacks = useMissingAtlasPacks(campaign);
  const snapshot = mission.snapshot;
  const games = scan.data?.games ?? [];
  const maps = scan.data?.maps ?? [];
  const scanReady = !!scan.data;

  // A mission short of a name is answered before anything is looked for, so the
  // install check below only ever runs on a name worth looking for.
  const unfinished = missionUnfinishedReason(campaign, mission);

  // Exact-name install check (no version substitution): the mission plays the
  // game+map it was authored against, or not at all.
  const missing: MissionRequirement | null =
    unfinished || !scanReady
      ? null
      : !games.some((g) => g.name === snapshot.gameName)
        ? { kind: "game", name: snapshot.gameName }
        : !maps.some((m) => m.name === snapshot.mapName)
          ? { kind: "map", name: snapshot.mapName }
          : atlasPacks.missing.length > 0
            ? { kind: "atlas", name: atlasPacks.missing[0] }
            : null;

  // A game that is installed but lacks an archive it depends on would stop in
  // the engine, so the briefing stops first and names the archive (issue #3489).
  const dependency =
    !unfinished && scanReady
      ? missingLaunchDependency(snapshot.gameName, games)
      : null;
  const dependencyBlock = dependency?.gameName
    ? dependencyBlockReason(dependency.label, dependency.gameName)
    : null;

  // How hard to play it (issue #2220). The level is the run's, held in progress
  // so it carries from one mission to the next, and offered only on a mission
  // whose scenario actually varies by it: a picker that changes nothing about
  // the mission in front of the player is a picker worth leaving out.
  const variesByDifficulty =
    !!mission.scenario && usesDifficulty(mission.scenario);
  // A mission that is not released is only played to test it, so nothing about
  // the attempt reaches progress (issue #6214). A level picked for it is held
  // here, because saving one would start a playthrough.
  const released = isReady(mission);
  const [testDifficulty, setTestDifficulty] = useState<Difficulty>();
  const difficulty =
    (released ? undefined : testDifficulty) ??
    runDifficulty(progress, campaign.id);

  const noEngine = !targetLoading && !target;
  // Everything the briefing's download panel has to get, engine first. `missing`
  // above names only the first thing short, which is all the launch needs.
  const needs: MissionNeed[] = [
    ...missionNeeds({
      unfinished: !!unfinished,
      noEngine,
      scanReady,
      gameName: snapshot.gameName,
      mapName: snapshot.mapName,
      games,
      maps,
    }),
    // After the content a download can fetch. Nothing is asked of the player
    // about a pack until the engine, game and map are in place.
    ...(unfinished || noEngine || !scanReady
      ? []
      : atlasPacks.missing.map(
          (name): MissionNeed => ({ kind: "atlas", name }),
        )),
  ];
  const scanLoading = !!target && !scanReady && scan.loading;
  const canStart =
    !!target &&
    scanReady &&
    !unfinished &&
    !missing &&
    !dependencyBlock &&
    !running &&
    !launching &&
    !scan.loading;

  /** Apply a Victory/Defeat progress transition and land on that phase — shared by
   * the manual buttons and automatic detection (`auto` just toggles the note). */
  const applyResult = useCallback(
    async (outcome: "victory" | "defeat", auto: boolean) => {
      setSaving(true);
      setError(null);
      try {
        const playthroughId = launchedId.current;
        if (released) {
          await update((file) =>
            outcome === "victory"
              ? recordFinished(
                  applyVictory(
                    file,
                    campaign.id,
                    mission.id,
                    undefined,
                    returnedVars.current ?? undefined,
                    playthroughId,
                  ),
                  campaign,
                  undefined,
                  playthroughId,
                )
              : applyDefeat(
                  file,
                  campaign.id,
                  mission.id,
                  undefined,
                  playthroughId,
                ),
          );
        }
        setAutoDetected(auto);
        setPhase(outcome);
      } catch (e) {
        setError(describeError(e));
        // A save failure must not strand the player on "checking" (which has
        // no error display or retry) — fall back to the manual prompt, which
        // shows this error and offers Victory/Defeat again. A no-op when
        // already on "result" (the manual-button path).
        setPhase("result");
      } finally {
        setSaving(false);
      }
    },
    [update, campaign, mission.id, released],
  );

  const start = useCallback(async () => {
    if (!target) return;
    const game = games.find((g) => g.name === snapshot.gameName);
    const map = maps.find((m) => m.name === snapshot.mapName);
    if (!game || !map || dependencyBlock) return;
    setError(null);
    // Chosen now so the replay can be tagged with it. An unplayed campaign has
    // none yet, and its playthrough is only saved with the result, so that a
    // cancelled launch writes no progress.
    launchedId.current =
      activePlaythrough(progress, campaign.id)?.id ?? crypto.randomUUID();
    const token = Symbol();
    launches.set(campaign.id, { token, stage: "preparing" });
    notifyLaunches();
    const reach = (stage: LaunchStage) => {
      if (launches.get(campaign.id)?.token !== token) return false;
      launches.set(campaign.id, { token, stage });
      return true;
    };
    // Snapshot the replay files that exist before the engine runs, so a diff
    // afterwards finds the one this launch just wrote. A failure here (content
    // root unreadable, say) just disables detection for this run — it never
    // blocks the launch itself.
    let beforePaths: Set<string> | null = null;
    try {
      const replays = await loadReplays(target.dataDir, true);
      beforePaths = new Set(replays.map((r) => r.path));
    } catch {
      beforePaths = null;
    }
    const startEngine = async (config: BattleConfig) => {
      const outcome = launch("campaign", {
        config,
        executable: target.executable,
        dataDir: target.dataDir,
        about: {
          screen: `/campaign/${encodeURIComponent(campaign.id)}/${encodeURIComponent(mission.id)}`,
          game: snapshot.gameName,
          map: snapshot.mapName,
          title: mission.title,
        },
      });
      // Not announced: `usePlay` renders next with `starting` set, and telling
      // the page now would draw it once with neither.
      reach("engine");
      try {
        return await outcome;
      } finally {
        if (reach("finishing")) notifyLaunches();
      }
    };
    setLeftOut([]);
    returnedVars.current = null;
    try {
      // The campaign's builder units go in a mutator over whichever game this
      // mission plays, written now because its `depend` names that game
      // exactly (issue #4516). A scenario plays the game its own setup names.
      const unitsBase = mission.scenario
        ? games.find((g) => g.name === mission.scenario?.setup.gameName)
        : game;
      // With that game's compatibility switch on, the mission plays over its
      // mutator, and the units mutator depends on the mutator rather than the
      // game (issue #4664). Off, nothing about the mutator is read. A game that
      // is not installed is left to the scenario launch to refuse.
      const compat = unitsBase
        ? await resolveCompatTarget({
            target,
            game: unitsBase,
            settings: compatSettings,
          })
        : ({ kind: "off" } as const);
      if (compat.kind === "blocked") {
        setError(compat.message);
        return;
      }
      const units = unitsBase
        ? await composeUnits(
            campaign,
            target,
            compat.kind === "use"
              ? { name: compat.gameType, archive: compat.gameArchive }
              : {
                  name: unitsBase.name,
                  archive: unitsBase.primaryArchive.name,
                },
            { game: unitsBase, installed: games },
          )
        : null;
      if (units) setLeftOut(units.leftOut);
      let exitCode: number | null;
      // The start script the engine was actually given. Detection reads the
      // local player's name off it, because that is the name the replay records
      // and there is more than one place a mission's could come from: a
      // scenario mission's config is built inside `launchScenario` from the
      // scenario's own setup, not from the snapshot read here.
      let launched: BattleConfig;
      // The campaign's saved vars for this mission, and a token new to this
      // launch (issue #5294). Undefined for a mission that carries nothing.
      const carried = mission.scenario
        ? launchVars(
            mission.scenario,
            progress,
            campaign.id,
            crypto.randomUUID(),
          )
        : undefined;
      if (mission.scenario) {
        // A bundled campaign's dialogue clips have never been written into the
        // media store, and that store is where the compile step copies them
        // from, so they are materialised here before anything is compiled.
        await ensureCampaignScenarioMedia(campaign.id);
        // A mission that carries a scenario is launched the one way a scenario
        // is ever launched: compiled, written where the game will look for it,
        // and read back before the engine is started. A refusal means nothing
        // ran, so it is shown and no result is looked for.
        const result = await launchScenarioForPlayer({
          scenario: mission.scenario,
          target,
          games,
          disabledUnits: mission.disabledUnits,
          // The run's level, by the one route a scenario's difficulty ever
          // reaches the engine: `launchScenario` writes the `coilbox_difficulty`
          // modoption. Left out for a mission that does not vary by it, and for
          // a run nobody has chosen a level for, so both produce the start
          // script they always did.
          difficulty: variesByDifficulty ? difficulty : undefined,
          campaignVars: carried,
          unitsGame: units?.name,
          compat: compat.kind === "use" ? compat : undefined,
          launch: startEngine,
        });
        if (!result.ok) {
          setError(result.message);
          return;
        }
        launched = result.config;
        exitCode = result.exitCode;
      } else {
        // Build the engine config exactly as the skirmish launcher does, from
        // the snapshot's draft fields (including a preset's start boxes and
        // map options), plus the mission's disabled-unit list. The snapshot
        // holds only the options the author set.
        launched = toBattleConfig({
          participants: snapshot.participants,
          mapName: map.name,
          gameType:
            units?.name ??
            (compat.kind === "use" ? compat.gameType : game.name),
          compatBase: compat.kind === "use" ? compat.baseName : undefined,
          startPosType: snapshot.startPosType,
          startRects: snapshot.startRects,
          mapOptions: snapshot.mapOptionValues,
          modOptions: await mapMetalAtLaunch(snapshot.modOptionValues, {
            enginePath: target.enginePath,
            dataDir: target.dataDir,
            gameArchive: game.primaryArchive.name,
            mapName: map.name,
          }),
          disabledUnits: mission.disabledUnits,
        });
        const res = await startEngine(launched);
        exitCode = res.exitCode;
      }
      // Cancelled before the game started: no outcome to report, no progress
      // written, no detection. Drop straight back to the briefing.
      if (exitCode === null) return;
      if (beforePaths === null) {
        // No baseline to detect a replay against, so a nonzero exit is read
        // the same way as "no replay found" below.
        const failure = engineFailureMessage(exitCode, false);
        if (failure) {
          setError(failure);
          return;
        }
        setPhase("result");
        return;
      }
      setPhase("checking");
      // detectBattleResult already resolves internal failures to "ambiguous"
      // rather than throwing. This catch is a last-resort safety net so an
      // unexpected throw still falls through to the manual prompt instead of
      // stranding the player on the "checking" screen.
      const { outcome, replay } = await detectBattleResult({
        target,
        beforePaths,
        playerName: launched.myPlayerName,
      }).catch((): { outcome: DetectedResult; replay: null } => ({
        outcome: "ambiguous",
        replay: null,
      }));
      if (replay && carried && mission.scenario) {
        returnedVars.current = await readReturnedVars(
          carried,
          mission.scenario,
          replay.path,
        );
      }
      if (replay) {
        setProvenance(replay.filename, {
          mode: "campaign",
          campaignId: campaign.id,
          missionId: mission.id,
          playthroughId: launchedId.current,
        });
      }
      // A nonzero exit with no new replay is stronger than either signal
      // alone: the engine died before anything was recorded, so this says so
      // directly rather than asking the player to guess how the mission
      // ended. A nonzero exit alongside a replay is left to detection below,
      // since the engine can exit nonzero after a completed mission, and
      // that replay is real evidence not to discard.
      const failure = engineFailureMessage(exitCode, replay !== null);
      if (failure) {
        setError(failure);
        setPhase("briefing");
        return;
      }
      if (outcome === "ambiguous") {
        setPhase("result");
      } else {
        await applyResult(outcome, true);
      }
    } catch (e) {
      setError(describeError(e));
    } finally {
      if (launches.get(campaign.id)?.token === token) {
        launches.delete(campaign.id);
        notifyLaunches();
      }
    }
  }, [
    target,
    games,
    maps,
    snapshot,
    mission.disabledUnits,
    mission.scenario,
    launch,
    applyResult,
    campaign,
    mission.id,
    mission.title,
    setProvenance,
    variesByDifficulty,
    difficulty,
    dependencyBlock,
    compatSettings,
    progress,
  ]);

  /**
   * Set the difficulty for this campaign run. It is the run's rather than this
   * mission's, so it holds for every mission after this one until it is changed
   * again, which is what lets a player stuck on mission 4 drop the level and
   * carry on.
   *
   * Ignored during a launch. On an unplayed campaign the choice would start a
   * second playthrough beside the one that is going to take the result.
   */
  const setDifficulty = useCallback(
    async (level: Difficulty) => {
      if (launching) return;
      setError(null);
      if (!released) {
        setTestDifficulty(level);
        return;
      }
      try {
        await update((file) => chooseDifficulty(file, campaign.id, level));
      } catch (e) {
        setError(describeError(e));
      }
    },
    [update, campaign.id, launching, released],
  );

  const recordVictory = useCallback(
    () => applyResult("victory", false),
    [applyResult],
  );

  const recordDefeat = useCallback(
    () => applyResult("defeat", false),
    [applyResult],
  );

  /** Back to the briefing (for a retry after defeat, or to launch again). */
  const reset = useCallback(() => {
    setError(null);
    setAutoDetected(false);
    setPhase("briefing");
  }, []);

  // Computed from the (now-updated) progress after a win, so the victory screen's
  // Continue button points at the right next mission — or `null` when the
  // campaign is complete. Read from the launched playthrough, which took the
  // win even if another is active by now.
  const nextMission = released
    ? nextAvailableMission(
        campaign,
        campaignPlaythroughs(progress, campaign.id).find(
          (p) => p.id === launchedId.current,
        ) ?? activePlaythrough(progress, campaign.id),
        mission.id,
      )
    : null;

  return {
    phase,
    error,
    canStart,
    missing,
    /** The dependency archive the mission's game lacks, worded, else null. */
    dependencyBlock,
    /** Why the mission cannot be played at all, whatever is installed. */
    unfinished,
    noEngine,
    /** What the download panel offers: the engine, game and map still short. */
    needs,
    scanLoading,
    /** The engine's reason when the content scan failed, else null. */
    scanError: scan.error ?? null,
    running,
    /** True from Start until the launch ends or the player gives up on it. */
    launching,
    /** How far the launch has got, or undefined when none is recorded. */
    stage,
    saving,
    autoDetected,
    /** What the campaign's builder units lost on the last launch, as lines. */
    leftOut,
    nextMission,
    /** Whether this mission plays differently at different difficulties. */
    variesByDifficulty,
    /** The run's chosen level, or undefined when nobody has chosen one. */
    difficulty,
    setDifficulty,
    start,
    recordVictory,
    recordDefeat,
    reset,
    /** Read the installed engines again, after one was downloaded. */
    refreshTarget,
    /** Force a rescan so a just-installed game/map clears `missing` (install gate). */
    recheck: async () => {
      atlasPacks.recheck();
      await scan.run(true);
    },
  };
}
