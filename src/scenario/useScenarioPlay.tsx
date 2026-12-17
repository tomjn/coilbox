import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useDrawer } from "@picoframe/frame";
import { useEffect, useState } from "react";
import { useUnitsyncScan } from "@/content/config";
import { useWriteRoot } from "@/downloads/config";
import { fetchNewestRecoil } from "@/downloads/engineInstall";
import { usePreferredTarget } from "@/play/config";
import { skirmishEngineOffer } from "@/play/engineOffer";
import { useLaunchContent } from "@/play/LaunchContentProvider";
import { launchRequirements } from "@/play/launchContent";
import { usePlay } from "@/play/PlayProvider";
import { type ScenarioLaunchBlock, scenarioLaunchBlock } from "./launch";
import type { Scenario } from "./model";
import { ScenarioTestDrawer } from "./pages/components/ScenarioTestDrawer";
import type { LoadedScenario } from "./storage";

/** A download that would let a scenario be played. */
export interface ScenarioDownload {
  label: string;
  busy: boolean;
  /** One check runs at a time, so this is true while any download is open. */
  disabled: boolean;
  onClick: () => void;
}

/**
 * Playing a standalone scenario: why it cannot be played here, the download
 * that would fix that, and the drawer that plays it.
 *
 * It looks up the engine and the content, and asks for the newest engine when
 * none is installed, so call it only from something that shows a scenario.
 */
export function useScenarioPlay() {
  const { t } = useLingui();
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

  // Fetch what the scenario is missing through the shared launch check (issue
  // #3367). The scenario's own archive is never asked for: it is generated, so
  // the requirements are the base game and the map. Once everything is
  // installed the scan is read again, which is what turns the scenario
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

  /**
   * Why it cannot be played right now, and the download that would fix that.
   * `missing` is true when its engine, game or map is not installed, also when
   * there is no download to offer.
   */
  const check = (
    scenario: Scenario,
  ): {
    blocker: string | null;
    missing: boolean;
    download: ScenarioDownload | null;
  } => {
    // An unreleased one has nothing to play, so nothing blocks it.
    const block = scenario.release ? null : blockFor(scenario);
    // An engine is only offered once a version to fetch is known.
    const offered =
      block?.kind === "download" &&
      (!block.needs.engine || engineOffer.kind === "download");
    return {
      blocker: block?.reason ?? null,
      missing: block?.kind === "download",
      download:
        block && offered
          ? {
              label: downloadLabel(block),
              busy: downloading === scenario.id,
              disabled: downloading !== null,
              onClick: () => download(scenario, block),
            }
          : null,
    };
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

  return { check, openPlay };
}

/** What the download button says, from what it fetches. */
function downloadLabel(block: ScenarioLaunchBlock): string {
  if (block.kind !== "download") return "";
  const { engine, game, map } = block.needs;
  if (engine) return coreT`Download engine`;
  if (game && map) return coreT`Download game and map`;
  return game ? coreT`Download game` : coreT`Download map`;
}
