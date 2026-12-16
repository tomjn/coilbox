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
import { contentRescan } from "@/content/bindings";
import { useCompatSettings } from "@/content/compatSettings";
import { primeScan, useContentPrefs, useUnitsyncScan } from "@/content/config";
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
import { usePlay } from "@/play/PlayProvider";
import { aiKey, aiName, defaultAi } from "@/play/participants";
import { withinGameFilter } from "@/profile/gameScope";
import {
  findInstalledMap,
  runSteps,
  TestPlayStopped,
  type TestStep,
  type TestStepId,
} from "../../testPlay";

/** Fixed start positions, so the ones the author set are the ones tested. */
const START_POS_FIXED = 0;

/**
 * Splinter Faction places commanders on spots of its own unless this mod
 * option asks for the start positions. A game that does not read it ignores it.
 */
const TEST_MOD_OPTIONS = { skipplacement: "1" };

/** What the page does with its own form. A step that resolves to null has
 *  already put its reason in the output drawer. */
export interface TestPlayStages<Compiled> {
  /** The last compile, or null when anything has changed since. */
  upToDate: () => Promise<Compiled | null>;
  compile: () => Promise<Compiled | null>;
  write: (compiled: Compiled) => Promise<boolean>;
  pack: (compiled: Compiled) => Promise<string | null>;
  /** Null when the author declined to replace an installed archive. */
  install: (
    archive: string,
    replaceable: (path: string) => boolean,
  ) => Promise<string | null>;
  /** The engine has scanned the installed archive. */
  scanned: () => void;
}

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
  blocked,
  primary,
}: {
  stages: TestPlayStages<Compiled>;
  state: TestPlayState;
  onState: (state: TestPlayState) => void;
  /** The form holds enough to compile, and nothing else is running. */
  ready: boolean;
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
  const [installs, setInstalls] = useSetting<string[]>(
    "mapconv.testInstalls",
    [],
  );
  const { running, launch } = usePlay();
  const [compatSettings] = useCompatSettings();
  const [contentPrefs] = useContentPrefs();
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
    let compiled: Compiled | null = null;
    let archive = "";
    let installed = "";
    const need = <T,>(value: T | null): T => {
      // The step's own line in the drawer says why.
      if (value === null) throw new Error("");
      return value;
    };
    const steps: TestStep[] = [
      {
        id: "compile",
        needed: async () => {
          compiled = await stages.upToDate();
          return compiled === null;
        },
        run: async () => {
          compiled = need(await stages.compile());
        },
      },
      {
        id: "write",
        run: async () => {
          if (!(await stages.write(need(compiled)))) throw new Error("");
        },
      },
      {
        id: "package",
        run: async () => {
          archive = need(await stages.pack(need(compiled)));
        },
      },
      {
        id: "install",
        run: async () => {
          const path = await stages.install(archive, (p) =>
            installs.includes(p),
          );
          if (path === null) throw new TestPlayStopped();
          installed = path;
          if (!installs.includes(path)) setInstalls([...installs, path]);
        },
      },
    ];
    let mapName = "";
    let ended: TestPlayState = { state: "idle" };
    steps.push(
      {
        id: "scan",
        run: async () => {
          // Without the Zero-K preference a rescan drops that folder.
          await contentRescan({
            withCounts: true,
            includeZerok: contentPrefs.probeZeroK,
          });
          const found = await primeScan(
            target.enginePath,
            target.dataDir,
            true,
          );
          const { map, elsewhere } = findInstalledMap(found.maps, installed);
          if (!map) {
            throw new Error(
              elsewhere
                ? t`The engine reads ${elsewhere} in place of ${installed}. Remove one of them.`
                : t`The engine did not find a map in ${installed}.`,
            );
          }
          mapName = map.name;
          stages.scanned();
        },
      },
      {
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
          const outcome = await launch("skirmish", {
            config: toBattleConfig({
              participants,
              mapName,
              gameType: compat.kind === "use" ? compat.gameType : game.name,
              startPosType: START_POS_FIXED,
              compatBase: compat.kind === "use" ? compat.baseName : undefined,
              modOptions: TEST_MOD_OPTIONS,
            }),
            executable: target.executable,
            dataDir: target.dataDir,
          });
          ended = { state: "ended", outcome };
        },
      },
    );
    setOpen(false);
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
    // A disabled button takes no pointer, so the reason goes on what holds it.
    <span title={why}>
      <ButtonGroup>
        <Button
          size="sm"
          variant={primary ? "default" : "outline"}
          disabled={disabled}
          onClick={() => void run()}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Rocket />}{" "}
          <Trans>Test play</Trans>
        </Button>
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
    </span>
  );
}
