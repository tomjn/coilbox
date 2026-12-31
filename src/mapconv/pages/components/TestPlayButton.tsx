/**
 * Test play in the Compile page's action bar (issue #6098): compiles, writes,
 * packages, installs and scans the map, then starts a match on it. The page
 * supplies the steps that work on its own form.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useSetting } from "@picoframe/frame";
import { ChevronUp, Loader2, Rocket } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useCompatSettings } from "@/content/compatSettings";
import { useUnitsyncScan } from "@/content/config";
import { describeError } from "@/i18n/uiError";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { resolveCompatTarget } from "@/play/compatTarget";
import {
  initialParticipants,
  toBattleConfig,
  useLastAi,
  usePreferredTarget,
  useSkirmishAis,
} from "@/play/config";
import { useSkirmishDraft } from "@/play/drafts";
import { mapMetalAtLaunch } from "@/play/mapMetal";
import { usePlay } from "@/play/PlayProvider";
import { aiKey, aiName, defaultAi } from "@/play/participants";
import { currentScreen } from "@/play/runAbout";
import { withinGameFilter } from "@/profile/gameScope";
import { runSteps, type TestStepId } from "../../testPlay";
import { BarLabel, BarTip } from "./BarTip";
import { type TestPlayStages, useInstallSteps } from "./installSteps";

/** Fixed start positions, so the ones the author set are the ones tested. */
const START_POS_FIXED = 0;

/**
 * Splinter Faction places commanders on spots of its own unless this mod
 * option asks for the start positions. A game that does not read it ignores it.
 */
const TEST_MOD_OPTIONS = { skipplacement: "1" };

export type TestPlayState =
  | { state: "idle" }
  | { state: "running"; step: TestStepId }
  | {
      state: "ended";
      outcome: { exitCode: number | null; signal: number | null };
    }
  | { state: "failed"; step: TestStepId; message: string };

export function TestPlayButton<Compiled>({
  stages,
  state,
  onState,
  ready,
  whyNot,
  blocked,
  primary,
}: {
  stages: TestPlayStages<Compiled>;
  state: TestPlayState;
  onState: (state: TestPlayState) => void;
  /** The form holds enough to compile, and nothing else is running. */
  ready: boolean;
  /** What the author has to do before the map can be compiled. */
  whyNot?: string;
  /** The problems list has an error, which also turns Package off. */
  blocked: boolean;
  primary: boolean;
}) {
  const { t } = useLingui();
  const { target, loading: targetLoading } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const games = useMemo(
    () => withinGameFilter(withoutGeneratedGames(scan.data?.games ?? [])),
    [scan.data],
  );
  const [savedGame, setSavedGame] = useSetting<string>("mapconv.testGame", "");
  const [draft] = useSkirmishDraft();
  const game =
    games.find((g) => g.name === savedGame) ??
    games.find((g) => g.name === draft.gameName) ??
    games[0];
  const {
    ais,
    loaded: aisLoaded,
    failed: aisFailed,
  } = useSkirmishAis(
    target?.enginePath,
    target?.dataDir,
    game?.primaryArchive.name,
  );
  const [lastAi, setLastAi] = useLastAi();
  const ai = defaultAi(lastAi, ais);
  const [alone, setAlone] = useSetting<boolean>("mapconv.testAlone", false);
  const installSteps = useInstallSteps<Compiled>();
  const { running, launch } = usePlay();
  const [compatSettings] = useCompatSettings();
  const [open, setOpen] = useState(false);
  const busy = state.state === "running";

  // A game that is chosen but never picked is still the one saved.
  useEffect(() => {
    if (game && savedGame === "") setSavedGame(game.name);
  }, [game, savedGame, setSavedGame]);

  const gameName = game?.name ?? "";
  const scanError = scan.error;
  const why =
    !targetLoading && !target
      ? t`No engine is installed. Add one from Content to test play.`
      : scan.error
        ? t`The content scan failed: ${scanError}`
        : scan.data && games.length === 0
          ? t`No game is installed. Download one from Content to test play.`
          : whyNot
            ? whyNot
            : blocked
              ? t`Fix the errors in the problems list to test the map.`
              : running && !busy
                ? t`A game is already running.`
                : !alone && aisLoaded && !aisFailed && !ai
                  ? t`${gameName} has no AI. Turn on Look around alone.`
                  : !alone && aisFailed
                    ? t`The AIs of ${gameName} could not be read.`
                    : undefined;
  const loading = !game || (!alone && !ai);
  const disabled = !ready || busy || loading || why !== undefined;

  async function run() {
    if (!target || !game) return;
    const screen = currentScreen();
    const { steps, scanned } = installSteps(stages, target);
    let ended: TestPlayState = { state: "idle" };
    steps.push({
      id: "launch",
      run: async () => {
        const compat = await resolveCompatTarget({
          target,
          game,
          settings: compatSettings,
        });
        if (compat.kind === "blocked") throw new Error(compat.message);
        const [you, opponent] = initialParticipants();
        const participants =
          alone || !ai
            ? [you]
            : [you, { ...opponent, ai, name: aiName(ai, [you]) }];
        const modOptions = await mapMetalAtLaunch(TEST_MOD_OPTIONS, {
          enginePath: target.enginePath,
          dataDir: target.dataDir,
          gameArchive: game.primaryArchive.name,
          mapName: scanned.mapName,
        });
        const outcome = await launch("skirmish", {
          about: { screen, game: game.name },
          config: toBattleConfig({
            participants,
            mapName: scanned.mapName,
            gameType: compat.kind === "use" ? compat.gameType : game.name,
            startPosType: START_POS_FIXED,
            compatBase: compat.kind === "use" ? compat.baseName : undefined,
            modOptions,
          }),
          executable: target.executable,
          dataDir: target.dataDir,
        });
        ended = { state: "ended", outcome };
      },
    });
    setOpen(false);
    // The first step begins by looking for changed source files, and a second
    // press then would start a second match.
    onState({ state: "running", step: "compile" });
    const end = await runSteps(steps, (step) =>
      onState({ state: "running", step }),
    );
    onState(
      end.state === "failed"
        ? {
            state: "failed",
            step: end.step,
            message: describeError(end.error),
          }
        : ended,
    );
  }

  return (
    <ButtonGroup>
      <BarTip tip={why ?? t`Test play`}>
        <Button
          size="sm"
          variant={primary ? "default" : "outline"}
          className="rounded-r-none"
          disabled={disabled}
          onClick={() => void run()}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Rocket />}{" "}
          <BarLabel keep>
            <Trans>Test play</Trans>
          </BarLabel>
        </Button>
      </BarTip>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant={primary ? "default" : "outline"}
            aria-label={t`Test play options`}
            disabled={busy || !target || games.length === 0}
          >
            <ChevronUp />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="end"
          className="flex w-72 flex-col gap-3"
        >
          <Field label={t`Game`}>
            <OptionSelect
              value={game?.name ?? ""}
              onValueChange={setSavedGame}
              options={games.map((g) => ({ value: g.name, label: g.name }))}
            />
          </Field>
          <Field label={t`Against`}>
            <OptionSelect
              value={ai ? aiKey(ai) : ""}
              onValueChange={setLastAi}
              disabled={alone || ais.length === 0}
              options={ais.map((a) => ({
                value: aiKey(a),
                label: a.name || a.shortName,
              }))}
            />
          </Field>
          <CheckField
            label={t`Look around alone`}
            checked={alone}
            onChange={setAlone}
          />
        </PopoverContent>
      </Popover>
    </ButtonGroup>
  );
}
