import { t as coreT } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { Download, Loader2, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ReleaseBadge } from "@/campaign/pages/components/ReleaseBadge";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { useUnitsyncScan } from "@/content/config";
import { useImportParam } from "@/deeplink/useImportParam";
import { useOneShotParam } from "@/deeplink/useOneShotParam";
import { useWriteRoot } from "@/downloads/config";
import { fetchNewestRecoil } from "@/downloads/engineInstall";
import { useRecordHubImport } from "@/hub/imports";
import { notify } from "@/notify/notify";
import { usePreferredTarget } from "@/play/config";
import { skirmishEngineOffer } from "@/play/engineOffer";
import { useLaunchContent } from "@/play/LaunchContentProvider";
import { launchRequirements } from "@/play/launchContent";
import { usePlay } from "@/play/PlayProvider";
import {
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import { useFeature } from "../../general/features";
import { type ScenarioLaunchBlock, scenarioLaunchBlock } from "../launch";
import { isSetUp, scenarioContents, scenarioIsListed } from "../listing";
import type { Scenario } from "../model";
import { scenarioRoute, useScenarios } from "../scenarios";
import { isEditable, type LoadedScenario } from "../storage";
import { ScenarioImportButton } from "./components/ScenarioImportButton";
import { ScenarioTestDrawer } from "./components/ScenarioTestDrawer";

/**
 * The player-facing Scenarios list: every released scenario that is set up, each
 * played bare, with no campaign and no briefing around it.
 *
 * It sits in the Play group beside Campaigns, and it plays through the same
 * drawer the editor's Test in game uses, because a player pressing Play and an
 * author testing a change want the identical compile, write, read back, launch.
 * Only the wording differs.
 *
 * Drafts with no game or map are left to the builder. So is one that is not
 * released, except that its author sees a Locked one with its label and no Play
 * button ({@link scenarioIsListed}).
 * A scenario that is set up but cannot be launched right now stays in the list
 * and says why, since "install that game" is something the player can act on.
 *
 * Import is here as well as on the builder (issue #861). A player handed a
 * scenario file or code has nowhere else to take it, because the builder is
 * advanced-only, which is also why a scenario deep link routes here.
 */
export default function ScenariosPage() {
  const { t } = useLingui();
  const { scenarios, loading, error } = useScenarios();
  const {
    target,
    loading: targetLoading,
    refresh: refreshTarget,
  } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const play = usePlay();
  const { ensureContent } = useLaunchContent();
  const writeRoot = useWriteRoot();
  // The scenario whose download is open. One check runs at a time, so one
  // button is busy at a time.
  const [downloading, setDownloading] = useState<string | null>(null);
  // The engine to offer when none is installed, which is the same newest Recoil
  // release the skirmish page offers (issue #3365). Fetched only when needed.
  const noEngine = !targetLoading && !target;
  const [newestEngine, setNewestEngine] = useState<{
    loaded: boolean;
    version: string | null;
  }>({ loaded: false, version: null });
  useEffect(() => {
    if (!noEngine) return;
    let cancelled = false;
    fetchNewestRecoil()
      .then(({ release }) => {
        if (!cancelled)
          setNewestEngine({ loaded: true, version: release?.version ?? null });
      })
      .catch(() => {
        if (!cancelled) setNewestEngine({ loaded: true, version: null });
      });
    return () => {
      cancelled = true;
    };
  }, [noEngine]);
  const engineOffer = skirmishEngineOffer({
    hasTarget: !noEngine,
    targetLoading,
    writeRoot,
    newestEngine,
  });
  const drawer = useDrawer();
  // A confirmed `coilbox://import` deep link carrying a scenario code lands
  // here, because this page is not advanced-gated and the builder is. It names
  // the hub item it came from when the hub browse screen started it (#1368).
  const { code: importCode, hubItemId } = useImportParam();
  const recordHubImport = useRecordHubImport();

  // A bundled scenario is played exactly as a local one is, so the filter is
  // the document's own ({@link scenarioIsListed}), except that only its author
  // is shown one that is not released. Where it came from is carried along
  // rather than dropped, because a game's own mission is badged with the game
  // and plays out of that game's archive (issue #2160).
  const builderOn = useFeature("missions");
  const listed = useMemo(
    () =>
      scenarios.filter((l) =>
        scenarioIsListed(l.scenario, builderOn && isEditable(l)),
      ),
    [scenarios, builderOn],
  );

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

  // The same refusal the drawer's button carries, shown a step earlier so the
  // player does not open a drawer to find out they cannot play anything.
  const blockFor = (scenario: Scenario): ScenarioLaunchBlock | null =>
    scenarioLaunchBlock({
      scenario,
      hasEngine: targetLoading || !!target,
      games: scan.data?.games ?? null,
      maps: scan.data?.maps ?? null,
      running: play.running,
      reader: "player",
      scanError: scan.error,
    });

  // Fetch what the row is missing through the shared launch check (issue
  // #3367). The scenario's own archive is never asked for: it is generated, so
  // the requirements are the base game and the map. Once everything is
  // installed the page reads its own scan again, which is what turns the row
  // playable without a reload.
  const download = async (scenario: Scenario, block: ScenarioLaunchBlock) => {
    if (block.kind !== "download") return;
    const name = scenario.name;
    setDownloading(scenario.id);
    try {
      const check = await ensureContent({
        requirements: launchRequirements({
          engineVersion: block.needs.engine
            ? engineOffer.kind === "download"
              ? engineOffer.version
              : undefined
            : undefined,
          game: block.needs.game,
          map: block.needs.map,
        }),
        target,
        title: t`Download what ${name} needs`,
      });
      if (!check.ready) return;
      await refreshTarget();
      await scan.run(true);
    } finally {
      setDownloading(null);
    }
  };

  const openPlay = (loaded: LoadedScenario) => {
    const name = loaded.scenario.name;
    return drawer.open({
      title: t`Play ${name}`,
      width: "32rem",
      content: (
        <ScenarioTestDrawer
          scenario={loaded.scenario}
          origin={loaded.origin}
          mode="play"
        />
      ),
    });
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
    const found = scenarios.find((l) => l.scenario.id === openScenarioId);
    const warn = (title: string) => void notify({ title, level: "warning" });
    if (!found) {
      warn(t`That scenario isn't here any more. It may have been deleted.`);
    } else if (found.scenario.release) {
      warn(t`That scenario is not released yet.`);
    } else if (!isSetUp(found.scenario)) {
      warn(
        t`That scenario names no game and map, so there is nothing to play yet.`,
      );
    } else {
      void openPlay(found);
    }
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
            // An unreleased one has nothing to play, so nothing blocks it.
            const block = loaded.scenario.release
              ? null
              : blockFor(loaded.scenario);
            // An engine is only offered once a version to fetch is known.
            const offered =
              block?.kind === "download" &&
              (!block.needs.engine || engineOffer.kind === "download");
            return (
              <li key={loaded.scenario.id}>
                <ScenarioCard
                  scenario={loaded.scenario}
                  fromGame={
                    loaded.source === "game"
                      ? loaded.origin?.gameName
                      : undefined
                  }
                  blocker={block?.reason ?? null}
                  download={
                    block && offered
                      ? {
                          label: downloadLabel(block),
                          busy: downloading === loaded.scenario.id,
                          disabled: downloading !== null,
                          onClick: () => download(loaded.scenario, block),
                        }
                      : null
                  }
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
  download: {
    label: string;
    busy: boolean;
    disabled: boolean;
    onClick: () => void;
  } | null;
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

/** What the download button says, from what it fetches. */
function downloadLabel(block: ScenarioLaunchBlock): string {
  if (block.kind !== "download") return "";
  const { engine, game, map } = block.needs;
  if (engine) return coreT`Download engine`;
  if (game && map) return coreT`Download game and map`;
  return game ? coreT`Download game` : coreT`Download map`;
}
