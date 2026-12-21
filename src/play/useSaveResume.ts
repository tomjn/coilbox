import { useMemo } from "react";
import { useUnitsyncScan } from "../content/config";
import { isRealEngineVersion } from "../content/engineVersion";
import { useResolveContent } from "../content/useResolveContent";
import { useWriteRoot } from "../downloads/config";
import { useDownloadComplete } from "../downloads/DownloadQueueProvider";
import { usePreferredTarget } from "./config";
import { concludeEngine } from "./engineConfirmation";
import {
  decideResume,
  type InstalledNames,
  type SaveResume,
  saveEngineRequirements,
  saveRequirements,
} from "./saveResume";
import type { SaveCard } from "./saves";
import { useEngineConfirmation } from "./useEngineConfirmation";

/**
 * What Resume does for every card on the shelf, and what the selected save
 * needs (issue #6380). `decideResume` makes each decision. This reads what it
 * needs: the installed engines, the games and maps the preferred engine's scan
 * lists, and whether the engine can be downloaded.
 *
 * Only the selected save is checked against the engine binary. An engine that
 * has not reported its version, in a folder named for the saved one, is asked
 * once and the answer is stored, as a launch's own check does.
 */
export function useSaveResume(
  cards: readonly SaveCard[],
  selected: SaveCard | undefined,
): ReadonlyMap<string, SaveResume> {
  const {
    target: preferred,
    targets: read,
    loading,
    refresh,
  } = usePreferredTarget();
  const { data: scan } = useUnitsyncScan(
    preferred?.enginePath,
    preferred?.dataDir,
  );
  const writeRoot = useWriteRoot();
  // An engine that finishes downloading is invisible until the engines are read.
  useDownloadComplete((done) => {
    if (
      done.kind === "engineRecoil" ||
      done.kind === "engineSpring" ||
      done.kind === "engineHub"
    ) {
      void refresh();
    }
  });

  const installed = useMemo<InstalledNames | null>(
    () =>
      scan
        ? {
            games: scan.games.map((g) => g.name),
            maps: scan.maps.map((m) => m.name),
          }
        : null,
    [scan],
  );

  const selectedSave = selected?.newest.save;
  const engineRequirements = useMemo(
    () => (selectedSave ? saveEngineRequirements(selectedSave) : []),
    [selectedSave],
  );
  const confirmation = useEngineConfirmation(engineRequirements, read, loading);
  const targets = confirmation.targets;
  const engines = useMemo(
    () =>
      targets.map((t) => ({
        executable: t.executable,
        folder: t.engineVersion,
        verified: isRealEngineVersion(t.syncVersion)
          ? t.syncVersion
          : undefined,
      })),
    [targets],
  );

  const readingsFor = (card: SaveCard) => ({
    save: card.newest.save,
    folder: card.newest.folder,
    recordEngine: card.newest.record?.engineVersion,
    targets,
    preferred,
    installed,
    engineChecking:
      loading ||
      (card === selected
        ? confirmation.conclusion?.kind === "verify"
        : concludeEngine(saveEngineRequirements(card.newest.save), engines, [])
            .kind === "verify"),
  });

  // The selected save's missing engine is the one thing the download catalogs
  // can answer, so only it is asked for.
  const guess = selected
    ? decideResume({ ...readingsFor(selected), engineDownload: true })
    : null;
  const engineNeed =
    guess?.kind === "needs"
      ? guess.needs.find((n) => n.kind === "engine" && !n.elsewhere)
      : undefined;
  const engineVersion = engineNeed?.kind === "engine" ? engineNeed.version : "";
  const wanted = useMemo(
    () =>
      engineVersion
        ? saveRequirements([{ kind: "engine", version: engineVersion }])
        : [],
    [engineVersion],
  );
  const resolve = useResolveContent(
    wanted,
    undefined,
    false,
    confirmation.reading,
  );
  const engineDownload = !engineNeed
    ? true
    : resolve.loading || loading || writeRoot.loading
      ? null
      : resolve.canDownload(wanted[0]);

  const out = new Map<string, SaveResume>();
  for (const card of cards) {
    out.set(
      card.key,
      decideResume({
        ...readingsFor(card),
        engineDownload: card === selected ? engineDownload : true,
      }),
    );
  }
  return out;
}
