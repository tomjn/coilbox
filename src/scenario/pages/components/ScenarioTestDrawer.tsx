/**
 * Put the scenario in front of the engine.
 *
 * Lego's Test in game (`src/lego/pages/components/TestDrawer.tsx`) applied to a
 * mission: one button that writes, lets unitsync find what it wrote, and
 * launches through the same play path the singleplayer screen uses. There are no
 * pickers here because a scenario already names its game, map and participants.
 *
 * Two things are the scenario's own. The route is shown before the launch rather
 * than after, because which game the engine is handed is the difference between
 * testing the mission and testing the mutator. And the launch can be refused:
 * {@link launchScenario} compiles and reads the mission back before starting
 * anything, and a reference that does not resolve stops there, because the
 * engine's answer to a bad id is silence.
 *
 * The Campaigns page opens this same drawer in `play` mode, because a player
 * pressing Play wants exactly the launch an author testing a change wants. The
 * launch is the same and the words are not: the mode picks the reader every
 * sentence is written for, and the parts that are only about coilbox's own
 * plumbing are left out for a player (issue #862). See `wording.ts`.
 */

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Rocket } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCompatSettings } from "@/content/compatSettings";
import { primeScan, useUnitsyncScan } from "@/content/config";
import { loadReplays } from "@/content/replayList";
import { useGameUnits } from "@/content/useGameUnits";
import { describeError } from "@/i18n/uiError";
import { useGameFeatures } from "@/lib/mapFeatures/useGameFeatures";
import { playInfolog } from "@/play/bindings";
import { resolveCompatTarget } from "@/play/compatTarget";
import { usePreferredTarget } from "@/play/config";
import { classifyLine } from "@/play/crash";
import { type DetectedResult, detectBattleResult } from "@/play/detect";
import { usePlay } from "@/play/PlayProvider";
import { currentScreen } from "@/play/runAbout";
import { MUTATOR_FOLDER } from "../../../lib/generatedGames";
import {
  launchScenario,
  missionIssueSummary,
  type ScenarioLaunchResult,
  scenarioLaunchBlocker,
} from "../../launch";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  type Difficulty,
  type Scenario,
  usesDifficulty,
} from "../../model";
import { mutatorOffer } from "../../offer";
import { type RunLog, readRunLog } from "../../runLog";
import { ensureBundledScenarioMedia, type GameOrigin } from "../../storage";
import {
  describeIssue,
  type MissionIssue,
  missionIssueLabels,
} from "../../validate";
import { useScenarioWins } from "../../wins";
import {
  engineRunProblems,
  missionRunLogMissing,
  missionRuntimeProblems,
  missionRuntimeSaidNothing,
  missionWarnings,
  type ScenarioReader,
} from "../../wording";
import { useMapRooms } from "./useMapRooms";
import { useScenarioGate } from "./useScenarioGate";
import { useScenarioMapExtent } from "./useScenarioMapExtent";

type Launched = Extract<ScenarioLaunchResult, { ok: true }>;

type Phase =
  | { state: "idle" }
  | { state: "writing" }
  | { state: "scanning" }
  | { state: "playing" }
  | { state: "done"; result: Launched }
  | { state: "failed"; message: string; issues: MissionIssue[] };

const BUSY_LABEL: Record<string, MessageDescriptor> = {
  writing: msg`Compiling the mission`,
  scanning: msg`Letting the engine find it`,
  playing: msg`Game running`,
};

/**
 * How much of the engine's log to read back after a run.
 *
 * A crash puts what killed it at the very end of the file, so a short tail
 * finds it. A refused spawn happens as the
 * mission starts and then the whole game is logged on top of it, so the line
 * being looked for is the oldest one that matters rather than the newest. The
 * tail is filtered down to error and warning lines before anything is shown, so
 * reading more of it costs nothing on screen.
 */
const TAIL_LINES = 500;

/**
 * The log's error and warning lines, each in the colour of its own level.
 *
 * Only the lines the runtime and the engine flagged, never a slice of the file,
 * so there is no truncation to report and no normal lines to grey out.
 */
function LogLines({ lines }: { lines: string[] }) {
  // Classified once per list rather than once per render, and carrying its own
  // key: a log repeats lines verbatim, so position has to be part of the key.
  const rows = useMemo(
    () =>
      lines.map((text, i) => ({
        key: `${i}-${text}`,
        text,
        error: classifyLine(text) === "error",
      })),
    [lines],
  );

  return (
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded border border-border/60 bg-muted/30 p-2 font-mono text-[11px] leading-relaxed">
      {rows.map((row) => (
        <span
          key={row.key}
          className={
            row.error ? "block text-destructive" : "block text-amber-500"
          }
        >
          {row.text}
        </span>
      ))}
    </pre>
  );
}

/** How each difficulty is written on its button. */
const DIFFICULTY_LABEL: Record<Difficulty, MessageDescriptor> = {
  easy: msg`Easy`,
  normal: msg`Normal`,
  hard: msg`Hard`,
};

export function ScenarioTestDrawer({
  scenario,
  /**
   * Where the document came from, when it is one of a game's own missions. It
   * decides both the sentence above the button and the route the launch takes:
   * a game that ships this mission plays it itself, packaged or loose, rather
   * than having it written in (issue #2160). Absent for every other scenario,
   * which is coilbox's to write.
   */
  origin,
  /**
   * Who pressed the button. The launch is identical either way. What changes is
   * the wording and how much of the result is worth showing, because a player
   * is not testing anything and the folder the mission was written into is the
   * author's business rather than theirs.
   */
  mode = "test",
}: {
  scenario: Scenario;
  origin?: GameOrigin;
  mode?: "test" | "play";
}) {
  const { t, i18n } = useLingui();
  const testing = mode === "test";
  const { target, loading: targetLoading } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const [compatSettings] = useCompatSettings();
  // How big the map is, so the validator can say a position is past its far edge
  // as well as before its near one. A map that has not answered yet leaves the
  // extent out rather than blocking the launch, which drops the far-edge half of
  // the check for that run.
  const mapExtent = useScenarioMapExtent(scenario.setup.mapName);
  // The game's own units, so a unit def it does not have is refused rather than
  // spawning nothing in silence. The same cached read the editor's pickers make.
  // A read that has not answered leaves the list empty, which the validator says
  // it could not check rather than passing over.
  const gameUnits = useGameUnits(scenario.setup.gameName);
  // The game's and the map's feature types, so an author's test is refused over
  // a feature they do not have, as the editor's problems list says (issue
  // #6842). A player's launch is not, so nothing is read for one.
  const checkFeatures = testing && (scenario.features?.length ?? 0) > 0;
  const gameFeatures = useGameFeatures(
    scenario.setup.gameName,
    scenario.setup.mapName,
    checkFeatures,
  );
  // Nor over a door that the map does not have (issue #7510).
  const map = useMapRooms(testing ? scenario.setup.mapName : undefined);
  const play = usePlay();
  const reader: ScenarioReader = testing ? "author" : "player";
  const { route, reason, available } = useScenarioGate(
    scenario,
    reader,
    origin,
  );
  // How hard to play it (issue #2164). Offered only for a scenario that
  // actually varies by it: three buttons that change nothing about the mission
  // are three buttons worth leaving out, and every scenario written before
  // difficulty existed is one of those.
  const varies = useMemo(() => usesDifficulty(scenario), [scenario]);
  // The author's own name for everything a problem below can point at, so a
  // refusal names the row rather than the id in the compiled file (issue
  // #2249). A player reads these sentences too, and they are the scenario's own
  // faults either way, so there is nothing reader-specific in them.
  const labels = useMemo(() => missionIssueLabels(scenario), [scenario]);
  const [difficulty, setDifficulty] = useState<Difficulty>(DEFAULT_DIFFICULTY);
  const [phase, setPhase] = useState<Phase>({ state: "idle" });
  // What the engine's log said about the run that just finished (issue #2165).
  // Its own state rather than part of the `done` phase, because the read happens
  // after the phase is set: the author is told the game closed at once, and this
  // fills in behind it. Null until the read answers, and `{ log: null }` once it
  // has answered with nothing this run can use.
  const [runLog, setRunLog] = useState<{ log: RunLog | null } | null>(null);
  // How a player's run ended, read from the replay it wrote (issue #3549). Null
  // until that read answers, and for an author's test, which is not a result
  // anybody is keeping. A win is recorded so a distribution's start card for
  // this scenario knows to go away.
  const [outcome, setOutcome] = useState<DetectedResult | null>(null);
  const { recordWin } = useScenarioWins();

  const busy =
    phase.state === "writing" ||
    phase.state === "scanning" ||
    phase.state === "playing";

  // Launching on a scan that has not answered would hand `launchScenario` an
  // empty game list, and it would refuse with "that game is not installed" over
  // a game that is. So the read is waited for rather than blocked on.
  // The features and the doors are waited for too, or a quick press would skip
  // their check.
  const waiting =
    targetLoading ||
    (!!target && !scan.data && !scan.error) ||
    (checkFeatures && gameFeatures.loading) ||
    (map.reading && (scenario.doors?.length ?? 0) > 0);

  const scanError = scan.error;
  const blocker = scanError
    ? t`The content scan failed: ${scanError}`
    : scenarioLaunchBlocker({
        scenario,
        hasEngine: targetLoading || !!target,
        games: scan.data?.games ?? null,
        maps: scan.data?.maps ?? null,
        running: play.running && !busy,
        reader,
      });

  // The mutator writes a game folder the author should know about before it
  // appears, and it is the same offer a packaged game's own page makes. Author
  // only: it is about a folder in the player's content root that they did not
  // ask for and cannot act on, and it names coilbox's own plumbing throughout.
  const offer =
    testing && route === "mutator"
      ? mutatorOffer(scenario.setup.gameName, available)
      : null;

  async function run() {
    if (!target) return;
    const screen = currentScreen();
    setPhase({ state: "writing" });
    setRunLog(null);
    setOutcome(null);
    // When the engine actually started, which is the only thing that tells this
    // run's log from the one before it. Set again inside `launch` because
    // compiling the mission and rescanning both happen before the engine does,
    // and a log written in between is not this run's.
    let startedAtMs = Date.now();
    // The replays that exist before the engine runs, so the one this run writes
    // can be told from them. The campaign mission run does the same. A failure
    // leaves the result to the player to report and never blocks the launch.
    let beforePaths: Set<string> | null = null;
    if (!testing) {
      try {
        const replays = await loadReplays(target.dataDir, true);
        beforePaths = new Set(replays.map((r) => r.path));
      } catch {
        beforePaths = null;
      }
    }
    try {
      // A bundled scenario's dialogue clips have never been written into the
      // media store, and that store is where the compile step copies them from,
      // so they are materialised before anything is compiled. A no-op for every
      // scenario that came from anywhere else.
      await ensureBundledScenarioMedia(scenario.id);
      // With the scenario's game's compatibility switch on, it plays over that
      // game's mutator (issue #4664). Off, nothing about the mutator is read. A
      // game that is not installed is left to `launchScenario` to refuse.
      const wanted = scan.data?.games.find(
        (g) => g.name === scenario.setup.gameName,
      );
      const compat = wanted
        ? await resolveCompatTarget({
            target,
            game: wanted,
            settings: compatSettings,
          })
        : ({ kind: "off" } as const);
      if (compat.kind === "blocked") {
        setPhase({ state: "failed", message: compat.message, issues: [] });
        return;
      }
      const result = await launchScenario({
        scenario,
        origin,
        reader,
        dataDir: target.dataDir,
        enginePath: target.enginePath,
        games: scan.data?.games ?? [],
        map: mapExtent,
        units: gameUnits.units,
        features: checkFeatures ? gameFeatures.features : undefined,
        rooms: map.rooms,
        // Left out for a scenario that does not vary by it, so its start script
        // is the one it has always been.
        difficulty: varies ? difficulty : undefined,
        compat: compat.kind === "use" ? compat : undefined,
        rescan: async () => {
          setPhase({ state: "scanning" });
          const rescanned = await primeScan(
            target.enginePath,
            target.dataDir,
            true,
          );
          return rescanned.games;
        },
        launch: (config) => {
          setPhase({ state: "playing" });
          startedAtMs = Date.now();
          return play.launch("skirmish", {
            about: {
              screen,
              game: scenario.setup.gameName,
              map: scenario.setup.mapName,
            },
            config,
            executable: target.executable,
            dataDir: target.dataDir,
          });
        },
      });
      if (!result.ok) {
        setPhase({
          state: "failed",
          message: result.message,
          issues: result.issues,
        });
        return;
      }
      setPhase({ state: "done", result });

      // What the engine wrote while it played. Author only: a player who has
      // just finished a mission has no use for a log, and reading one for them
      // would be work done for a panel that is never rendered.
      //
      // Not gated on the exit code, unlike the crash drawer. A mission that
      // spawned nothing exits with code 0, and that is the run this is for.
      // A read that fails is not reported as its own error: the run is the news
      // and it has already been shown.
      if (!testing) {
        // A launch cancelled before the game started has no result to read.
        if (result.exitCode === null) return;
        const detected = beforePaths
          ? (
              await detectBattleResult({
                target,
                beforePaths,
                playerName: result.config.myPlayerName,
              })
            ).outcome
          : "ambiguous";
        if (detected === "victory") recordWin(scenario.id);
        setOutcome(detected);
        return;
      }
      try {
        const { log } = await playInfolog({
          dataDir: target.dataDir,
          maxLines: TAIL_LINES,
        });
        setRunLog({ log: readRunLog(log, startedAtMs) });
      } catch {
        setRunLog({ log: null });
      }
    } catch (error) {
      setPhase({
        state: "failed",
        message: describeError(error),
        issues: [],
      });
    }
  }

  // Named locals so the catalog carries {exitCode} and not {0}.
  const done = phase.state === "done" ? phase.result : null;
  const exitCode = done?.exitCode;
  const gameType = done?.gameType;
  const mission = done?.mission;

  return (
    <div className="flex flex-col gap-5">
      {/* Why a launch can stop before it starts. Author wording, and only an
          author has anything to do about it: a player is told the same thing
          in their own words if it actually happens. */}
      {testing ? (
        <p className="text-xs text-muted-foreground">
          <Trans>
            The scenario is compiled and read back before the engine is started,
            so a reference that does not resolve stops here rather than playing
            as a trigger that never fires.
          </Trans>
        </p>
      ) : null}

      {reason ? <p className="text-sm">{reason}</p> : null}

      {offer ? (
        <div className="flex flex-col gap-2 rounded border border-border/60 px-3 py-2 text-xs text-muted-foreground">
          <p>{offer.offer}</p>
          {offer.limit ? <p>{offer.limit}</p> : null}
        </div>
      ) : null}

      {/* Only for a scenario that varies by it. The wording is the same for
          both readers: an author testing the hard version and a player picking
          it want the identical choice. */}
      {varies ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm" id="scenario-difficulty-label">
            <Trans>How hard should it be?</Trans>
          </p>
          <ToggleGroup
            type="single"
            value={difficulty}
            onValueChange={(v) => v && setDifficulty(v as Difficulty)}
            aria-labelledby="scenario-difficulty-label"
            className="justify-start gap-2"
            disabled={busy}
          >
            {DIFFICULTIES.map((level) => (
              <ToggleGroupItem
                key={level}
                value={level}
                className="rounded-md border border-border/60 px-4 data-[state=on]:border-primary data-[state=on]:bg-primary/10"
              >
                {i18n._(DIFFICULTY_LABEL[level])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
        <Button
          onClick={() => void run()}
          disabled={busy || waiting || !!blocker}
        >
          <Rocket className="size-4" />
          {busy
            ? i18n._(BUSY_LABEL[phase.state])
            : waiting
              ? t`Reading your installed games`
              : testing
                ? t`Test in game`
                : t`Play`}
        </Button>
      </div>

      {blocker ? <p className="text-xs text-destructive">{blocker}</p> : null}

      {/* Every problem at once, not the first one at a time: an author fixing
          one typo per launch is the failure the read-back validator exists to
          avoid. A refusal with no issue list has nothing to enumerate. */}
      {phase.state === "failed" ? (
        <div className="flex flex-col gap-2 text-xs text-destructive">
          <p>
            {phase.issues.length > 0
              ? missionIssueSummary(reader, phase.issues)
              : phase.message}
          </p>
          {phase.issues.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {phase.issues.map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>
                  {describeIssue(issue, labels)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* What validated as a warning: the mission played, and the player read
          something in it as a bug. Said after the launch because it is not a
          reason to refuse one. */}
      {phase.state === "done" && phase.result.warnings.length > 0 ? (
        <div className="flex flex-col gap-2 text-xs text-amber-300">
          <p>{missionWarnings(reader, phase.result.warnings.length)}</p>
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {phase.result.warnings.map((issue) => (
              <li key={`${issue.path}:${issue.message}`}>
                {describeIssue(issue, labels)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {phase.state === "done" ? (
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          <p>
            {phase.result.exitCode !== null && phase.result.exitCode !== 0
              ? t`The engine exited with code ${exitCode}. Its infolog says why.`
              : testing
                ? t`The game has closed. Test again to play a change.`
                : outcome === "victory"
                  ? t`You won. Play it again from here.`
                  : t`The game has closed. Play it again from here.`}
          </p>
          {/* The replay did not say who won, so the player is asked, as a
              campaign mission asks. Only after a clean exit: an engine that
              died has no result to report. */}
          {outcome === "ambiguous" && phase.result.exitCode === 0 ? (
            <div className="flex items-center gap-3">
              <p>
                <Trans>Coilbox could not tell how that ended.</Trans>
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  recordWin(scenario.id);
                  setOutcome("victory");
                }}
              >
                <Trans>I won</Trans>
              </Button>
            </div>
          ) : null}
          {/* Where the mission was written is the author's problem to debug, so
              a player is not shown paths they have no use for. */}
          {testing ? (
            <>
              <p>
                <Trans>
                  Played as <code>{gameType}</code>, from{" "}
                  <code className="break-all">{mission}</code>.
                </Trans>
              </p>
              <p className="break-all">
                <code>{phase.result.dir}</code>
              </p>
              {phase.result.route === "mutator" ? (
                <p>
                  <Trans>
                    Deleting <code>{MUTATOR_FOLDER}</code> undoes everything
                    this wrote.
                  </Trans>
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {/* What the runtime said while it played (issue #2165). The one thing
          that tells a mission which placed nothing from a mission whose units
          did not arrive, because both exit cleanly and look the same from here.
          Absent until the read answers, rather than flashing an empty panel. */}
      {testing && phase.state === "done" && runLog ? (
        <div className="flex flex-col gap-2 border-t border-border/60 pt-4 text-xs">
          {runLog.log === null ? (
            <p className="text-muted-foreground">{missionRunLogMissing()}</p>
          ) : (
            <>
              {runLog.log.mission.length > 0 ? (
                <>
                  <p className="text-destructive">
                    {missionRuntimeProblems(runLog.log.mission.length)}
                  </p>
                  <LogLines lines={runLog.log.mission} />
                </>
              ) : (
                <p className="text-muted-foreground">
                  {missionRuntimeSaidNothing()}
                </p>
              )}

              {/* Folded away. The engine logs its own deprecated config keys and
                  missing textures at these levels on every run, and a list of
                  them above the runtime's own would bury the thing being looked
                  for. */}
              {runLog.log.engine.length > 0 ? (
                <Collapsible>
                  <CollapsibleTrigger className="text-left text-muted-foreground underline-offset-4 hover:underline">
                    {engineRunProblems(runLog.log.engine.length)}
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <LogLines lines={runLog.log.engine} />
                  </CollapsibleContent>
                </Collapsible>
              ) : null}

              <p className="break-all text-muted-foreground">
                <code>{runLog.log.path}</code>
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
