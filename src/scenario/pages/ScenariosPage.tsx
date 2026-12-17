import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Download, Loader2, Play } from "lucide-react";
import { useEffect, useRef } from "react";
import { ReleaseBadge } from "@/campaign/pages/components/ReleaseBadge";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { useImportParam } from "@/deeplink/useImportParam";
import { useOneShotParam } from "@/deeplink/useOneShotParam";
import { useRecordHubImport } from "@/hub/imports";
import { notify } from "@/notify/notify";
import {
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import { addressProblem } from "../addressProblem";
import { isSetUp, scenarioContents } from "../listing";
import type { Scenario } from "../model";
import { scenarioRoute } from "../scenarios";
import { useListedScenarios } from "../useListedScenarios";
import { type ScenarioDownload, useScenarioPlay } from "../useScenarioPlay";
import { ScenarioImportButton } from "./components/ScenarioImportButton";

/**
 * The player-facing list of standalone scenarios: every released one that is set
 * up and that no campaign uses, each played bare, with no briefing around it.
 *
 * It sits in the Play group beside Campaigns, and it plays through the same
 * drawer the editor's Test in game uses, because a player pressing Play and an
 * author testing a change want the identical compile, write, read back, launch.
 * Only the wording differs.
 *
 * Drafts with no game or map are left to the builder. So is one that is not
 * released, except that its author sees a Locked one with its label and no Play
 * button ({@link useListedScenarios}).
 * A scenario that is set up but cannot be launched right now stays in the list
 * and says why, since "install that game" is something the player can act on.
 *
 * Import is here as well as on the builder (issue #861). A player handed a
 * scenario file or code has nowhere else to take it, because the builder is
 * advanced-only, which is also why a scenario deep link routes here.
 */
export default function ScenariosPage() {
  const { t } = useLingui();
  // A bundled scenario is played exactly as a local one is, so where one came
  // from does not decide whether it is listed. It is carried along rather than
  // dropped, because a game's own mission is badged with the game and plays out
  // of that game's archive (issue #2160).
  const { scenarios, listed, loading, error } = useListedScenarios();
  const { check, openPlay } = useScenarioPlay();
  // A confirmed `coilbox://import` deep link carrying a scenario code lands
  // here, because this page is not advanced-gated and the builder is. It names
  // the hub item it came from when the hub browse screen started it (#1368).
  const { code: importCode, hubItemId } = useImportParam();
  const recordHubImport = useRecordHubImport();

  // An imported scenario lands in the list behind the toast. One that cannot be
  // played may not be listed here at all, so say why rather than leave the
  // player looking for a row that never arrives.
  const imported = (scenario: Scenario) => {
    recordHubImport(hubItemId, [scenario.id], scenarioRoute(scenario.id));
    const name = scenario.name;
    if (scenario.release) {
      void notify({
        title: t`${name} was imported, but it is not released yet.`,
        level: "warning",
      });
    } else if (isSetUp(scenario)) {
      void notify({
        title: t`${name} is ready to play.`,
        level: "success",
      });
    } else {
      void notify({
        title: t`${name} was imported, but it names no game and map, so there is nothing to play yet.`,
        level: "warning",
      });
    }
  };

  // Opening one scenario by address (issue #1372, `scenarioRoute`): the same
  // drawer its row's Play button opens, so a link and the row end in the same
  // place. Waits for the list, and says what happened when the id names a
  // scenario that is not here, not released, or stored without a game and map,
  // any of which would otherwise leave the player with nothing opening.
  const openScenarioId = useOneShotParam("scenario");
  const opened = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per id, guarded by the ref rather than by the drawer's identity
  useEffect(() => {
    if (!openScenarioId || loading) return;
    if (opened.current === openScenarioId) return;
    opened.current = openScenarioId;
    const problem = addressProblem(scenarios, openScenarioId);
    if (problem) {
      void notify({ title: problem, level: "warning" });
      return;
    }
    const found = scenarios.find((l) => l.scenario.id === openScenarioId);
    if (found) void openPlay(found);
  }, [openScenarioId, loading, scenarios]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader
        title={t`Scenarios`}
        description={t`Standalone missions: a map, a starting force and something to do. Play one on its own, without a campaign around it.`}
        actions={
          <ScenarioImportButton
            initialCode={importCode}
            onImported={imported}
          />
        }
      />

      {error && <ErrorBanner message={error} />}

      {loading ? (
        <SkeletonList />
      ) : listed.length === 0 ? (
        <EmptyState
          label={t`No scenarios are ready to play yet. Import one someone shared with you.`}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {listed.map((loaded) => {
            const { blocker, download } = check(loaded.scenario);
            return (
              <li key={loaded.scenario.id}>
                <ScenarioCard
                  scenario={loaded.scenario}
                  fromGame={
                    loaded.source === "game"
                      ? loaded.origin?.gameName
                      : undefined
                  }
                  blocker={blocker}
                  download={download}
                  onPlay={() => openPlay(loaded)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ScenarioCard({
  scenario,
  fromGame,
  blocker,
  download,
  onPlay,
}: {
  scenario: Scenario;
  /** The game this mission came out of, when the game ships it itself. */
  fromGame?: string;
  /** Why it cannot be played right now, or null. */
  blocker: string | null;
  /** A download that would unblock it, when one can. */
  download: ScenarioDownload | null;
  onPlay: () => void;
}) {
  const { release, setup } = scenario;
  const setupLine = [setup.gameName, setup.mapName].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border/50 bg-card p-3 transition-colors hover:border-primary/40 hover:bg-accent/50">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{scenario.name}</span>
          {release && <ReleaseBadge release={release} />}
          {fromGame && (
            <Badge variant="secondary" className="shrink-0 text-[10px]">
              <Trans>From {fromGame}</Trans>
            </Badge>
          )}
        </div>
        {scenario.description && (
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {scenario.description}
          </p>
        )}
        {setupLine && (
          <span className="truncate text-xs text-muted-foreground">
            {setupLine}
          </span>
        )}
        <span className="truncate text-xs text-muted-foreground">
          {scenarioContents(scenario)}
        </span>
        {blocker && <p className="text-xs text-destructive">{blocker}</p>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {download && (
          <Button
            variant="outline"
            className="gap-1.5"
            onClick={download.onClick}
            disabled={download.disabled}
          >
            {download.busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {download.label}
          </Button>
        )}
        {!release && (
          <Button className="gap-1.5" onClick={onPlay} disabled={!!blocker}>
            <Play className="size-4" /> <Trans>Play</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}
