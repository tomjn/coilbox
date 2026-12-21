import { Trans } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Loader2 } from "lucide-react";
import { type Ref, useEffect, useMemo, useState } from "react";
import {
  type GalaxyCapture,
  GalaxyView,
} from "../../../../conquest/galaxy3d/GalaxyView";
import { galaxyPalette } from "../../../../conquest/galaxy3d/palette";
import type { TerrainPixels } from "../../../../conquest/galaxy3d/terrainLoad";
import { usePlacedModelSources } from "../../../../conquest/galaxy3d/usePlacedModelSources";
import { drawsAsGalaxy } from "../../../../conquest/mapStyle";
import type { GalaxyDoc } from "../../../../conquest/model";
import {
  type ConquestSetup,
  cappedMessage,
} from "../../../../conquest/setup/useConquestSetup";
import { useGeneratedTerrainPixels } from "../../../../conquest/useGeneratedTerrainPixels";
import { useKnownSpaceMaps } from "../../../../content/mapAppearanceCache";
import { ErrorBanner } from "../../../../content/pages/components/states";
import {
  useEffectsEnabled,
  usePerformanceMode,
  useReduceMotion,
} from "../../../../general/display";
import { useYieldToGame } from "../../../../play/useYieldToGame";

/** A map that has been built and has its land, ready to be drawn. */
interface Drawn {
  doc: GalaxyDoc;
  pixels: TerrainPixels | undefined;
}

/**
 * The map a conquest's options make, drawn by the view the player will play on
 * and with nothing on it to select. It is coloured from the id the map will be
 * saved under, so the map that opens has the sky the preview had. While the next
 * map is built, the last one stays up under a note.
 */
export function ConquestPreview({
  setup,
  captureRef,
}: {
  setup: ConquestSetup;
  captureRef: Ref<GalaxyCapture>;
}) {
  const { preview, previewStale, previewFailed } = setup;
  const terrain = useGeneratedTerrainPixels(preview ?? undefined);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  useEffect(() => {
    if (preview && !terrain.pending && !terrain.error) {
      setDrawn({ doc: preview, pixels: terrain.pixels });
    }
  }, [preview, terrain.pending, terrain.error, terrain.pixels]);

  const doc = drawn?.doc;
  // Each space galaxy gets its own backdrop palette unless its theme already
  // sets one, as the map page does, so the colours match the map that opens.
  const themed = useMemo<GalaxyDoc | undefined>(() => {
    if (!doc || !drawsAsGalaxy(doc)) return doc;
    if (doc.theme?.starPalette || doc.theme?.nebulaColors) return doc;
    const p = galaxyPalette(doc.id);
    return {
      ...doc,
      theme: { ...doc.theme, starPalette: p.stars, nebulaColors: p.nebula },
    };
  }, [doc]);
  const owners = useMemo(
    () =>
      doc ? Object.fromEntries(doc.nodes.map((n) => [n.id, n.owner])) : {},
    [doc],
  );
  // Nothing on a preview can be picked, so the pointer ignores every location.
  const inertIds = useMemo(
    () => new Set((doc?.nodes ?? []).map((n) => n.id)),
    [doc],
  );
  const nodeMaps = useMemo(
    () => (doc?.nodes ?? []).map((n) => n.battle.mapName).filter(Boolean),
    [doc],
  );
  const spaceMaps = useKnownSpaceMaps(nodeMaps);
  const { target, scan } = setup.env;
  const modelSources = usePlacedModelSources(doc ?? {}, {
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: setup.installedGame?.primaryArchive.name,
    pending: Boolean(target) && !scan.data && !scan.error,
  });
  const reduceMotion = useReduceMotion();
  const effects = useEffectsEnabled();
  const performanceMode = usePerformanceMode();
  const yieldToGame = useYieldToGame();

  return (
    <div className={cn("absolute inset-0", themed && "bg-[#05070f]")}>
      {themed && (
        <GalaxyView
          galaxy={themed}
          captureRef={captureRef}
          owners={owners}
          playerFactionId={setup.factionId || themed.playerFactionId}
          inertIds={inertIds}
          spaceMaps={spaceMaps}
          paused={yieldToGame}
          modelSources={modelSources}
          terrainPixels={drawn?.pixels}
          display={{ reduceMotion, effects, performanceMode }}
          className="absolute inset-0"
        />
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-start gap-2 p-4">
        {terrain.error && <ErrorBanner message={terrain.error} />}
        {previewFailed && (
          <span className="rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
            <Trans>
              These choices could not be built into a map. Try another seed.
            </Trans>
          </span>
        )}
        {(previewStale || (!doc && !previewFailed && setup.canPreview)) && (
          <span
            className="flex items-center gap-1.5 rounded bg-background/80 px-2 py-1 text-xs"
            role="status"
          >
            <Loader2
              className="size-3.5 motion-safe:animate-spin"
              aria-hidden
            />
            <Trans>Building the map…</Trans>
          </span>
        )}
        {doc &&
          !previewStale &&
          !setup.realStars &&
          doc.nodes.length < setup.nodeCount && (
            <span className="rounded bg-background/80 px-2 py-1 text-xs">
              {cappedMessage(setup.style, doc.nodes.length)}
            </span>
          )}
      </div>
    </div>
  );
}
