import { useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import { describeError } from "@/i18n/uiError";
import { useUnitsyncScan } from "../../content/config";
import { useKnownSpaceMaps } from "../../content/mapAppearanceCache";
import {
  useEffectsEnabled,
  usePerformanceMode,
  useReduceMotion,
} from "../../general/display";
import { usePreferredTarget } from "../../play/config";
import { resolveGameByShortname } from "../../play/installedGames";
import { useYieldToGame } from "../../play/useYieldToGame";
import { GalaxyView } from "../galaxy3d/GalaxyView";
import { MapLoading } from "../galaxy3d/MapLoading";
import { galaxyPalette } from "../galaxy3d/palette";
import { usePlacedModelSources } from "../galaxy3d/usePlacedModelSources";
import { loadHandmadeMap } from "../handmade/library";
import type { HandmadeMapResult } from "../handmade/read";
import { drawsAsGalaxy } from "../mapStyle";
import type { GalaxyDoc } from "../model";
import { MapErrorList } from "../pages/components/MapErrorList";

/**
 * The map as a player will see it, read from disk once every change has been
 * saved. Each mount reads it again, so switching to the preview shows the
 * latest save.
 */
export function MapPreview({
  id,
  settled,
}: {
  id: string;
  /** Resolves once every change made so far has been saved. */
  settled: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [result, setResult] = useState<HandmadeMapResult>();
  useEffect(() => {
    let live = true;
    setResult(undefined);
    settled()
      .then(() => loadHandmadeMap(id))
      .then(
        (next) => live && setResult(next),
        (e) =>
          live &&
          setResult({
            ok: false,
            errors: [{ code: "manifest-json", message: describeError(e) }],
          }),
      );
    return () => {
      live = false;
    };
  }, [id, settled]);

  if (!result) {
    return (
      <div className="relative min-h-0 flex-1">
        <MapLoading label={t`Reading the map…`} className="absolute inset-0" />
      </div>
    );
  }
  if (!result.ok) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <MapErrorList errors={result.errors} />
      </div>
    );
  }
  return <PreviewView doc={result.doc} />;
}

function PreviewView({ doc }: { doc: GalaxyDoc }) {
  // A starmap gets the sky the Conquest page gives it.
  const galaxy = useMemo<GalaxyDoc>(() => {
    if (!drawsAsGalaxy(doc)) return doc;
    if (doc.theme?.starPalette || doc.theme?.nebulaColors) return doc;
    const p = galaxyPalette(doc.id);
    return {
      ...doc,
      theme: { ...doc.theme, starPalette: p.stars, nebulaColors: p.nebula },
    };
  }, [doc]);
  const owners = useMemo(
    () => Object.fromEntries(doc.nodes.map((n) => [n.id, n.owner])),
    [doc],
  );
  // Every location is drawn and none reacts to the pointer.
  const inertIds = useMemo(() => new Set(doc.nodes.map((n) => n.id)), [doc]);
  const nodeMaps = useMemo(
    () => doc.nodes.map((n) => n.battle.mapName).filter(Boolean),
    [doc],
  );
  const spaceMaps = useKnownSpaceMaps(nodeMaps);

  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const installedGame = resolveGameByShortname(
    doc.game,
    scan.data?.games ?? [],
  );
  const modelSources = usePlacedModelSources(doc, {
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: installedGame?.primaryArchive.name,
    pending: Boolean(target) && !scan.data && !scan.error,
  });

  const reduceMotion = useReduceMotion();
  const effects = useEffectsEnabled();
  const performanceMode = usePerformanceMode();
  const yieldToGame = useYieldToGame();

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border">
      <GalaxyView
        galaxy={galaxy}
        owners={owners}
        playerFactionId={doc.playerFactionId}
        inertIds={inertIds}
        spaceMaps={spaceMaps}
        modelSources={modelSources}
        display={{ reduceMotion, effects, performanceMode }}
        paused={yieldToGame}
        className="absolute inset-0"
      />
    </div>
  );
}
