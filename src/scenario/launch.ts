/**
 * Putting a scenario in front of the engine.
 *
 * A scenario is a skirmish the mission runtime takes over, so launching one is
 * the ordinary skirmish launch plus two things:
 *
 * - the compiled mission written where the game will look for it, and
 * - `coilbox_mission = <scenario id>` in the start script's modoptions, which is
 *   the only signal the runtime's gadget has. Without it the gadget returns
 *   false and the game plays normally.
 *
 * Where the mission is written depends on the game. One that has vendored the
 * runtime gets it in its own `missions/` folder and is launched as itself. One
 * that has not is played through the generated test mutator, which brings
 * coilbox's runtime and depends on the game for everything else. A game that
 * ships the mission in its own archive is launched as itself and normally has
 * nothing written into it, which is the one route a packaged `.sd7`/`.sdz` can
 * take, since it cannot be written into. The exception is a loose game whose
 * shipped mission no longer matches the document beside it, which is recompiled
 * in place before it plays. See {@link scenarioRoute} and `drift.ts`.
 *
 * Either way the mission is compiled, written and read back before the engine is
 * started, and a scenario that does not validate is not launched. The engine's
 * answer to a bad id is silence, so the refusal has to come first.
 */

import { t } from "@lingui/core/macro";
import { describeError } from "@/i18n/uiError";
import type { GameItem } from "../content/bindings";
import { isSdd } from "../content/format";
import { dependencyBlockReason } from "../content/gameDependencies";
import { isMutatorArchive } from "../lib/generatedGames";
import type { BattleConfig } from "../play/bindings";
import type { CompatTarget } from "../play/compatTarget";
import { missingLaunchDependency } from "../play/launchContent";
import { mapMetalAtLaunch } from "../play/mapMetal";
import { applyRestrictions, toBattleConfig } from "../play/participants";
import {
  scenarioGameMissionFile,
  scenarioGameRuntime,
  scenarioMediaWrite,
  scenarioRuntimeStatus,
  scenarioWriteGameMission,
  scenarioWriteMission,
} from "./bindings";
import { compileScenario, missionPath } from "./compile";
import { missionDrifted } from "./drift";
import type { MapRooms } from "./mapRooms";
import type { Difficulty, Scenario } from "./model";
import { writeTestMutator } from "./mutator";
import type { GameOrigin } from "./storage";
import { scenarioMediaFiles } from "./transfer";
import {
  describeIssue,
  isBlocking,
  type MapExtent,
  type MissionIssue,
  validateCompiledMission,
  validateCompiledMissionText,
} from "./validate";
import {
  adoptedGameRoute,
  coilboxTooOld,
  gameNotInstalled,
  gameOwnMissionRoute,
  mapNotInstalled,
  missionDriftedFromDocument,
  missionProblems,
  olderRuntimeRoute,
  packagedGameRoute,
  type ScenarioReader,
  setupNotFound,
  unadoptedGameRoute,
} from "./wording";

/**
 * The modoption that turns a game into a mission. Its value is the folder the
 * runtime includes the compiled mission from: the scenario id for a mission
 * coilbox wrote, and the game's own folder name for one the game ships.
 */
export const MISSION_MODOPTION = "coilbox_mission";

/**
 * The modoption that says how hard to play it (issue #2164).
 *
 * A modoption rather than something in the compiled mission, for the reason the
 * mission id is one: it is a property of this launch, not of the document. One
 * scenario is meant to be played at every difficulty, and a mission a game ships
 * in a packaged `.sd7`/`.sdz` cannot be written into at all, so a level compiled
 * in would be a level that mission could never change.
 *
 * Written only when the caller picked one, so a scenario that gates nothing
 * produces exactly the start script it always did.
 */
export const DIFFICULTY_MODOPTION = "coilbox_difficulty";

/**
 * The modoptions that carry a campaign's persistent vars in and out of a
 * mission (issue #5294). Modoptions for the reason difficulty is one: a mission
 * a game ships in a packaged archive cannot be rewritten per launch.
 *
 * `coilbox_campaign_run` is a token new to each launch. It is what tells the
 * runtime this is a campaign mission at all, so it writes the vars back, and
 * the runtime copies it into the file it writes, so coilbox can tell that file
 * from one an earlier launch left behind.
 *
 * `coilbox_campaign_vars` is the saved values, as {@link encodeCampaignVars}
 * writes them. Left out when nothing is saved yet.
 */
export const CAMPAIGN_RUN_MODOPTION = "coilbox_campaign_run";
export const CAMPAIGN_VARS_MODOPTION = "coilbox_campaign_vars";

/**
 * Saved var values as one modoption value: `name=value` pairs joined by commas,
 * each name percent-encoded. A start script line ends at the first `;` and a
 * var name is whatever the author typed, so the name is encoded, and
 * `encodeURIComponent` also encodes the `,` and `=` this format splits on.
 * Sorted by name so the same values always make the same start script.
 */
export function encodeCampaignVars(values: Record<string, number>): string {
  return Object.keys(values)
    .sort()
    .filter((name) => Number.isFinite(values[name]))
    .map((name) => `${encodeURIComponent(name)}=${String(values[name])}`)
    .join(",");
}

/** What a campaign hands one launch of its mission (issue #5294). */
export interface CampaignVarsLaunch {
  /** A token new to this launch, see {@link CAMPAIGN_RUN_MODOPTION}. */
  run: string;
  /** The saved value of each persistent var that has one. */
  values: Record<string, number>;
}

/** The two campaign modoptions for one launch, or none outside a campaign. */
function campaignModOptions(
  campaignVars: CampaignVarsLaunch | undefined,
): Record<string, string> {
  if (!campaignVars) return {};
  const encoded = encodeCampaignVars(campaignVars.values);
  return {
    [CAMPAIGN_RUN_MODOPTION]: campaignVars.run,
    ...(encoded ? { [CAMPAIGN_VARS_MODOPTION]: encoded } : {}),
  };
}

/** How a scenario reaches the engine. */
export type ScenarioRoute = "adopted" | "mutator";

/** The route a game gives a scenario, and why. */
export interface RouteChoice {
  route: ScenarioRoute;
  /** Why this route, in a sentence a player can act on. */
  reason: string;
}

/**
 * Which route a game gives a scenario.
 *
 * The adopted route is the real one. The game vendors the runtime, the mission
 * goes in its own `missions/` folder, and the start script names the game
 * itself. Everything else falls back to the test mutator, which is a test route
 * and never a distribution one.
 *
 * `installed` is the runtime version the game vendors, or null when it has none.
 * A game whose runtime is older than the scenario needs would ignore the
 * triggers it does not know and play a quietly broken mission, so it is treated
 * the same as a game with no runtime at all.
 *
 * `missionInGame` is the game already carrying this mission in its own archive,
 * which is the one case a packaged `.sd7`/`.sdz` can be adopted in: there is
 * nothing for coilbox to write, so being unwritable does not matter (issue
 * #2160). It defaults to false, which is a caller saying "coilbox would have to
 * write this one".
 *
 * `reader` decides how much of that a sentence says: see `wording.ts`.
 */
export function scenarioRoute(opts: {
  game: GameItem;
  installed: number | null;
  /** The lowest runtime version that can play the scenario. */
  required: number;
  reader: ScenarioReader;
  /** True when the game already ships this mission. See above. */
  missionInGame?: boolean;
}): RouteChoice {
  const { game, installed, required, reader, missionInGame } = opts;
  const mutator = (reason: string): RouteChoice => ({
    route: "mutator",
    reason,
  });

  // The runtime question comes first. A packaged game with no runtime hears
  // that it has not adopted one rather than that it is packaged: both are true,
  // and adopting the runtime is the one a maintainer can act on.
  if (installed === null) {
    return mutator(unadoptedGameRoute(reader, game.name));
  }
  if (installed < required) {
    return mutator(olderRuntimeRoute(reader, game.name, installed, required));
  }
  // The `.sdd` test is "can coilbox write the mission?", which only comes up
  // when the mission is not in the game already.
  if (
    !missionInGame &&
    (!isSdd(game.primaryArchive) || !game.primaryArchive.path)
  ) {
    return mutator(packagedGameRoute(reader, game.name));
  }
  return {
    route: "adopted",
    reason: missionInGame
      ? gameOwnMissionRoute(reader, game.name)
      : adoptedGameRoute(reader, game.name, installed),
  };
}

/** The lead-in to a refusal: how much is wrong, and that nothing was played. */
export function missionIssueSummary(
  reader: ScenarioReader,
  issues: MissionIssue[],
): string {
  return missionProblems(reader, issues.length);
}

/**
 * What a refusal says when the compiled mission did not validate, in one line.
 * A caller with room for the whole list shows {@link missionIssueSummary} over
 * every issue instead.
 */
export function missionIssueMessage(
  reader: ScenarioReader,
  issues: MissionIssue[],
): string {
  const [first] = issues;
  if (!first) return "";
  const more = issues.length - 1;
  const lead = `${missionIssueSummary(reader, issues)} ${describeIssue(first)}`;
  if (more <= 0) return lead;
  return t`${lead} (and ${more} more)`;
}

/**
 * Why a scenario cannot be put in front of the engine at all, before any of it
 * is compiled. Null when it can be tried.
 *
 * This is the button's own reason for being disabled, so it is the things the
 * author has to go and fix elsewhere: no engine, no setup, a game or map they have
 * not installed, a game already running. Everything wrong *inside* the scenario is
 * {@link launchScenario}'s answer, because it takes compiling to find out.
 *
 * `games` and `maps` are null until the content scan has answered, which is not a blocker:
 * a scenario is not stopped from being tested because a read is in flight.
 */
export function scenarioLaunchBlocker(opts: {
  scenario: Scenario;
  hasEngine: boolean;
  games: GameItem[] | null;
  maps?: { name: string }[] | null;
  running: boolean;
  reader: ScenarioReader;
}): string | null {
  return scenarioLaunchBlock(opts)?.reason ?? null;
}

/** What a download can put right for a blocked scenario. */
export interface ScenarioMissingContent {
  /** No engine is installed. */
  engine?: true;
  /** The scenario's game, when it is not installed. */
  game?: string;
  /** The scenario's map, when it is not installed. */
  map?: string;
}

/**
 * A reason a scenario cannot start, sorted by whether a download can fix it.
 * `download` names what to fetch. `text` is a reason only the player can act
 * on, so the row says it and offers nothing.
 */
export type ScenarioLaunchBlock =
  | { kind: "download"; reason: string; needs: ScenarioMissingContent }
  | { kind: "text"; reason: string };

export function scenarioLaunchBlock(opts: {
  scenario: Scenario;
  hasEngine: boolean;
  games: GameItem[] | null;
  maps?: { name: string }[] | null;
  running: boolean;
  reader: ScenarioReader;
  /** A content scan that failed. Nothing is known about what is installed. */
  scanError?: string | null;
}): ScenarioLaunchBlock | null {
  const { scenario, hasEngine, games, maps, running, reader, scanError } = opts;
  const { gameName, mapName } = scenario.setup;
  const text = (reason: string): ScenarioLaunchBlock => ({
    kind: "text",
    reason,
  });
  if (scanError) return text(t`The content scan failed: ${scanError}`);
  if (!hasEngine) {
    return {
      kind: "download",
      reason:
        reader === "player"
          ? t`No engine is installed. Add one from Content before playing a scenario.`
          : t`No engine is installed. Add one from Content before testing a scenario.`,
      needs: { engine: true },
    };
  }
  if (!gameName || !mapName) {
    return text(
      t`This scenario has no game and map yet. Set it up from a preset first.`,
    );
  }
  // A scan that has not answered is not a reason to stop, and it names nothing
  // to fetch either.
  const gameMissing = !!games && !games.some((g) => g.name === gameName);
  const mapMissing = !!maps && !maps.some((m) => m.name === mapName);
  if (gameMissing || mapMissing) {
    return {
      kind: "download",
      reason: gameMissing
        ? gameNotInstalled(reader, gameName)
        : mapNotInstalled(reader, mapName),
      needs: {
        ...(gameMissing ? { game: gameName } : {}),
        ...(mapMissing ? { map: mapName } : {}),
      },
    };
  }
  const dependency = games ? missingLaunchDependency(gameName, games) : null;
  if (dependency?.gameName) {
    return text(dependencyBlockReason(dependency.label, dependency.gameName));
  }
  if (running) return text(t`A game is already running.`);
  return null;
}

export interface ScenarioLaunchInput {
  scenario: Scenario;
  /** Who is being told when this refuses. See `wording.ts`. */
  reader: ScenarioReader;
  /** The content root the engine is run against. */
  dataDir: string;
  /**
   * The engine the scenario is played on. With it, a map with rooms plays with
   * its own metal spots in a game that would scatter them (issue #7528).
   */
  enginePath?: string;
  /** The installed games, from the current content scan. */
  games: GameItem[];
  /**
   * Force a fresh unitsync scan and hand back the games it found. The engine
   * takes its game list from the same archive cache unitsync writes, so a
   * generated mutator is only launchable once one has run.
   */
  rescan: () => Promise<GameItem[]>;
  /** Start the engine. Called only once the mission has validated. */
  launch: (config: BattleConfig) => Promise<{ exitCode: number | null }>;
  /**
   * Extra units to forbid outright, added to the engine `[RESTRICT]` block. A
   * campaign mission's own restriction list, which is authored around the
   * scenario rather than inside it, so it is on top of whatever
   * `scenario.setup.restrictions` already forbids.
   *
   * Neither of those is the scenario's own `restrictions` field, which is what
   * the player may build and do, enforced by the runtime and liftable
   * mid-mission.
   */
  disabledUnits?: string[];
  /**
   * The extent of the map the scenario is set on, when the caller has read it.
   * Only a caller with an engine to ask unitsync with can, so it is optional,
   * and without it a position is checked against the near edge only.
   */
  map?: MapExtent;
  /**
   * The units the scenario's game has, when the caller has read them. Optional
   * for the same reason `map` is, and without it a unit def the game does not
   * have goes unreported. A caller that read the list and got nothing back
   * passes the empty list, which the validator says so about rather than
   * treating as a mission with nothing wrong.
   */
  units?: { name: string }[];
  /**
   * The feature types the scenario's game and map have. With them, a placed
   * feature they do not have stops the launch (issue #6842). Only the editor's
   * test passes them. A player is not refused a mission over a missing rock.
   */
  features?: { name: string }[];
  /**
   * The rooms and doors of the map, or null for a map with none (issue #7510). Only the editor's
   * test passes them, for the reason that `features` has.
   */
  rooms?: MapRooms | null;
  /**
   * Where the scenario came from, when it is one of a game's own missions. The
   * game already holds the compiled mission, so that one is read out of the
   * archive rather than written into it, and the runtime is armed with the
   * game's own folder name. Absent for a scenario coilbox stored.
   */
  origin?: GameOrigin;
  /**
   * How hard to play it, when the player was offered the choice (issue #2164).
   *
   * Absent leaves the modoption out and the runtime plays at its own default,
   * which is what every launch of a scenario that gates nothing does. The offer
   * is `usesDifficulty`'s question, asked by the caller: a picker that changes
   * nothing about the mission is a picker worth leaving out.
   */
  difficulty?: Difficulty;
  /**
   * The campaign's saved vars and this launch's token, for a mission played
   * from a campaign (issue #5294). Absent for every other launch, which then
   * writes neither modoption and leaves no file behind.
   */
  campaignVars?: CampaignVarsLaunch;
  /**
   * A generated game carrying units from the unit builder, which depends on
   * the scenario's game (issue #4516). The scenario plays on top of it: an
   * adopted game launches as this one, and the test mutator depends on it
   * rather than on the game directly.
   */
  unitsGame?: string;
  /**
   * The scenario's game's compatibility mode mutator, when its switch is on and
   * the mutator is fresh (issue #4664). The scenario plays on top of it: an
   * adopted game launches as the mutator, and the test mutator depends on it
   * rather than on the game directly. `unitsGame` already depends on it, so it
   * takes precedence where both are given.
   */
  compat?: Extract<CompatTarget, { kind: "use" }>;
}

export type ScenarioLaunchResult =
  | {
      ok: true;
      route: ScenarioRoute;
      /** Why that route, worth showing beside the launch. */
      reason: string;
      /** The game folder the engine loads the mission out of. */
      dir: string;
      /** The compiled mission's path inside that folder. */
      mission: string;
      /** The game name the start script asks for. */
      gameType: string;
      config: BattleConfig;
      exitCode: number | null;
      /**
       * What validated as a warning: the mission played, and the player saw
       * something in it that reads as a bug. Shown after the launch rather than
       * instead of it.
       */
      warnings: MissionIssue[];
    }
  | { ok: false; message: string; issues: MissionIssue[] };

const refuse = (
  message: string,
  issues: MissionIssue[] = [],
): ScenarioLaunchResult => ({ ok: false, message, issues });

/**
 * A game's vendored runtime version, or null when it has none to read.
 *
 * A loose game is asked through `scenario_runtime_status`, which also reads the
 * things only a folder has. A packaged `.sd7`/`.sdz` has no folder to root that
 * read at, so its marker comes out of the archive instead.
 */
export async function installedRuntime(
  root: string,
  loose: boolean,
): Promise<number | null> {
  try {
    if (!loose) {
      const { installed } = await scenarioGameRuntime({ root });
      return installed.version;
    }
    const { installed } = await scenarioRuntimeStatus({ root });
    return installed ? installed.version : null;
  } catch {
    return null;
  }
}

/** One of a game's own mission files as text. */
async function missionFileText(
  origin: GameOrigin,
  file: string,
): Promise<string> {
  const { base64 } = await scenarioGameMissionFile({
    root: origin.archivePath,
    folder: origin.folder,
    file,
  });
  const binary = atob(base64);
  return new TextDecoder().decode(
    Uint8Array.from(binary, (c) => c.charCodeAt(0)),
  );
}

/**
 * Copy a game's own dialogue clips into coilbox's media store, before its
 * mission is carried into the test mutator.
 *
 * The mutator builds a mission folder out of two things: the compiled mission it
 * is handed, and the clips it copies out of the store under the scenario's id. A
 * game's mission keeps its clips inside the game's own archive, so that store
 * holds nothing for it and the mutator would write a mission whose only symptom
 * is that nobody speaks.
 *
 * `ensureBundledScenarioMedia` (`storage.ts`) is the same move for a bundled
 * scenario, and for the same reason: the store is the one place the write step
 * reads clips from. Read fresh every launch rather than cached for the session,
 * because a loose game's clips can change between two launches and a wrong
 * portrait is worse than a repeated read.
 *
 * A clip that will not come out is warned about and skipped. It costs a line its
 * picture, which is never a reason to refuse the launch.
 */
async function carryGameMissionMedia(
  origin: GameOrigin,
  scenario: Scenario,
): Promise<void> {
  for (const file of scenarioMediaFiles(scenario)) {
    try {
      const { base64 } = await scenarioGameMissionFile({
        root: origin.archivePath,
        folder: origin.folder,
        file,
      });
      await scenarioMediaWrite({
        scenarioId: scenario.id,
        file,
        // The clip is stored under the name the document already uses, and the
        // engine picks its loader by that extension, so the content type here
        // is never read by anything.
        dataUri: `data:application/octet-stream;base64,${base64}`,
      });
    } catch (e) {
      console.warn(
        "skipping a game mission's unreadable dialogue clip",
        file,
        e,
      );
    }
  }
}

/**
 * Read a mission the game ships and validate it.
 *
 * The adopted route's other half. A game carrying its own mission is already
 * holding what the engine will load, so the usual thing left to do is the read
 * back every launch does: nothing reaches the engine unvalidated, whoever
 * compiled it.
 *
 * The exception is drift. A game ships the document beside the compiled mission,
 * and the two can fall out of step, so `scenario` here is the document the game
 * carries (`gameScenarios` lists a mission only when it has one). What happens
 * then is decided by whether coilbox can write into the game:
 *
 * - a loose `.sdd` is corrected. The document is the source, so it is recompiled
 *   and written back, and that file is what validates and what plays.
 * - a packaged `.sd7`/`.sdz` cannot be written into, so the mission it ships is
 *   the one that plays, and the mismatch comes back as a warning. An author is
 *   told. A player is not, because they can do nothing about it.
 */
async function readFromGame(
  origin: GameOrigin,
  scenario: Scenario,
  reader: ScenarioReader,
  map?: MapExtent,
  units?: { name: string }[],
  features?: { name: string }[],
  rooms?: MapRooms | null,
): Promise<{ mission: string; issues: MissionIssue[] }> {
  const path = missionPath(origin.folder);
  let source: string;
  try {
    source = await missionFileText(origin, "mission.lua");
  } catch (err) {
    const message = describeError(err);
    return { mission: path, issues: [{ path, message }] };
  }

  if (!missionDrifted(scenario, source)) {
    return {
      mission: path,
      issues: await validateCompiledMissionText(
        source,
        map,
        units,
        features,
        rooms,
      ),
    };
  }

  if (origin.loose) {
    // The document goes back with the mission because the write command takes
    // the pair, which also settles any difference between the bytes on disk and
    // the document as coilbox reads it.
    try {
      await scenarioWriteGameMission({
        root: origin.archivePath,
        folder: origin.folder,
        document: JSON.stringify(scenario),
        mission: compileScenario(scenario),
      });
    } catch (err) {
      // Nothing was corrected, so playing on would play the stale mission the
      // author has already moved past. Refuse and say why.
      const message = describeError(err);
      return { mission: path, issues: [{ path, message }] };
    }
    return {
      mission: path,
      issues: await validateCompiledMission(
        origin.archivePath,
        origin.folder,
        map,
        units,
        features,
        rooms,
      ),
    };
  }

  const issues = await validateCompiledMissionText(
    source,
    map,
    units,
    features,
    rooms,
  );
  const drifted = missionDriftedFromDocument(reader, origin.gameName);
  return {
    mission: path,
    issues: drifted
      ? [...issues, { path, message: drifted, severity: "warning" as const }]
      : issues,
  };
}

/**
 * Compile a scenario into a game that has adopted the runtime, then read it back
 * out. The same three steps the test mutator takes, against the game's own
 * folder: compile, write, validate.
 */
async function writeIntoGame(
  root: string,
  scenario: Scenario,
  map?: MapExtent,
  units?: { name: string }[],
  features?: { name: string }[],
  rooms?: MapRooms | null,
): Promise<{ mission: string; issues: MissionIssue[] }> {
  await scenarioWriteMission({
    root,
    scenarioId: scenario.id,
    mission: compileScenario(scenario),
  });
  return {
    mission: missionPath(scenario.id),
    issues: await validateCompiledMission(
      root,
      scenario.id,
      map,
      units,
      features,
      rooms,
    ),
  };
}

/**
 * Compile, write, validate, then launch. The engine is started only on a clean
 * validation. Everything else comes back as a refusal with a message rather than
 * a thrown error, because every one of them is something the author has to be
 * told about.
 */
export async function launchScenario(
  input: ScenarioLaunchInput,
): Promise<ScenarioLaunchResult> {
  const {
    scenario,
    reader,
    dataDir,
    enginePath,
    games,
    rescan,
    launch,
    disabledUnits,
    map,
    units,
    features,
    rooms,
    origin,
    difficulty,
    campaignVars,
    unitsGame,
    compat,
  } = input;
  // What the scenario's game is launched as: the units game over it, else its
  // compatibility mutator, else the game itself.
  const baseType = unitsGame ?? compat?.gameType;
  const wanted = scenario.setup.gameName;
  const game = games.find((g) => g.name === wanted);
  if (!game) {
    return refuse(gameNotInstalled(reader, wanted));
  }

  // The mission is in the game only when the document came out of this very
  // game. A scenario merely set in it is still coilbox's to write.
  const inGame = origin?.gameName === game.name ? origin : undefined;
  const root = game.primaryArchive.path;
  const installed = root
    ? await installedRuntime(root, isSdd(game.primaryArchive))
    : null;
  const { route, reason } = scenarioRoute({
    game,
    installed,
    required: scenario.runtimeVersion,
    reader,
    missionInGame: inGame !== undefined,
  });

  // The game already holds this mission, so the adopted route reads it rather
  // than writing it. This is the one adopted case a packaged archive reaches.
  const shipped = route === "adopted" ? inGame : undefined;
  // Everything else on the adopted route is written, and `scenarioRoute` only
  // picks it for a write when the game has a folder to write into.
  const adopted = route === "adopted" && !shipped ? root : undefined;

  let dir: string;
  // The folder the runtime is pointed at, which is the game's own name for the
  // mission when the game brought it, and the document id everywhere else.
  let folder = scenario.id;
  let written: { mission: string; issues: MissionIssue[] };

  if (shipped) {
    dir = shipped.archivePath;
    folder = shipped.folder;
    written = await readFromGame(
      shipped,
      scenario,
      reader,
      map,
      units,
      features,
      rooms,
    );
  } else if (adopted) {
    dir = adopted;
    written = await writeIntoGame(
      adopted,
      scenario,
      map,
      units,
      features,
      rooms,
    );
  } else {
    // A game's own mission may have no document to compile from, so on this
    // route it travels as the bytes the archive holds. A read that fails is a
    // refusal rather than a quiet fall back to compiling the document, which
    // would play something the game does not ship.
    let source: string | undefined;
    if (inGame) {
      try {
        source = await missionFileText(inGame, "mission.lua");
      } catch (err) {
        const issues = [
          {
            path: missionPath(inGame.folder),
            message: describeError(err),
          },
        ];
        return refuse(missionIssueMessage(reader, issues), issues);
      }
      // The clips are in the archive beside that mission, and the mutator only
      // knows how to copy them out of coilbox's store.
      await carryGameMissionMedia(inGame, scenario);
    }
    const mutator = await writeTestMutator(
      dataDir,
      scenario,
      map,
      units,
      source,
      baseType,
      features,
      rooms,
    );
    dir = mutator.dir;
    written = { mission: missionPath(scenario.id), issues: mutator.issues };
    if (mutator.version < scenario.runtimeVersion) {
      return refuse(
        coilboxTooOld(reader, scenario.runtimeVersion, mutator.version),
      );
    }
  }

  // Only an error stops the launch. A warning is a mission that plays, so it
  // rides along with the result and is shown once the game has closed.
  const blocking = written.issues.filter(isBlocking);
  if (blocking.length > 0) {
    return refuse(missionIssueMessage(reader, blocking), blocking);
  }
  const warnings = written.issues.filter((issue) => !isBlocking(issue));

  // An adopted game plays the scenario as itself. The mutator has to be found
  // first: the engine reads its game list from the archive cache unitsync
  // writes, so a forced rescan both registers the generated game and tells us
  // the name a start script has to ask for.
  let gameType = baseType ?? game.name;
  if (!adopted && !shipped) {
    const found = (await rescan()).find((g) =>
      isMutatorArchive(g.primaryArchive.name),
    );
    if (!found) {
      return refuse(setupNotFound(reader, game.name));
    }
    gameType = found.name;
  }

  // The setup is a skirmish draft, so it can carry the levers a conquest or
  // warpath preset captured: a shared disabled-unit list, an advantage and an
  // income multiplier. Built the same way `SkirmishPage` builds its own config,
  // so a scenario plays the fight its preset described. This is
  // `setup.restrictions`, the engine `[RESTRICT]` block and the team levers. It
  // is not `scenario.restrictions`, which is the runtime's build and command
  // rules.
  const captured = scenario.setup.restrictions;
  const { mapName, modOptionValues } = scenario.setup;
  const chosen = enginePath
    ? await mapMetalAtLaunch(modOptionValues, {
        enginePath,
        dataDir,
        gameArchive: game.primaryArchive.name,
        mapName,
      })
    : modOptionValues;
  const config = applyRestrictions(
    toBattleConfig({
      participants: scenario.setup.participants,
      mapName,
      gameType,
      compatBase: compat?.baseName,
      startPosType: scenario.setup.startPosType,
      startRects: scenario.setup.startRects,
      mapOptions: scenario.setup.mapOptionValues,
      disabledUnits: [
        ...(captured?.disabledUnits ?? []),
        ...(disabledUnits ?? []),
      ],
      modOptions: {
        ...chosen,
        [MISSION_MODOPTION]: folder,
        ...(difficulty ? { [DIFFICULTY_MODOPTION]: difficulty } : {}),
        ...campaignModOptions(campaignVars),
      },
    }),
    captured,
  );
  const { exitCode } = await launch(config);
  return {
    ok: true,
    route,
    reason,
    dir,
    mission: written.mission,
    gameType,
    config,
    exitCode,
    warnings,
  };
}
