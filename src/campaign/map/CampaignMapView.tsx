import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";
import { GalaxyView } from "../../conquest/galaxy3d/GalaxyView";
import { MapLoading } from "../../conquest/galaxy3d/MapLoading";
import { usePlacedModelSources } from "../../conquest/galaxy3d/usePlacedModelSources";
import type { GalaxyDoc } from "../../conquest/model";
import { useGeneratedTerrainPixels } from "../../conquest/useGeneratedTerrainPixels";
import { useUnitsyncScan } from "../../content/config";
import { ErrorBanner } from "../../content/pages/components/states";
import {
  useEffectsEnabled,
  usePerformanceMode,
  useReduceMotion,
} from "../../general/display";
import { usePreferredTarget } from "../../play/config";
import { resolveGameByShortname } from "../../play/installedGames";
import { useYieldToGame } from "../../play/useYieldToGame";
import type { Campaign } from "../model";
import type { MissionState } from "../progress";
import {
  CAMPAIGN_PLAYER,
  type CampaignMapMode,
  campaignMapDoc,
  campaignOverlay,
} from "./overlay";

/**
 * A campaign's map, as the builder, the campaign page and the briefing draw it.
 */
export function CampaignMapView({
  doc,
  campaign,
  states,
  mode,
  selectedId,
  onSelect,
  focusId,
  startFocused,
  easeOutFrom,
  focusBiasX,
  frameLeft,
  inert = false,
  className,
}: {
  /** From `useCampaignMap`. */
  doc: GalaxyDoc;
  campaign: Campaign;
  /** From `missionStates()`. */
  states: Map<string, MissionState>;
  mode: CampaignMapMode;
  selectedId: string | null;
  /** Absent for a map nobody picks from. */
  onSelect?: (id: string | null) => void;
  /** The location the camera eases in on. Null frames the whole map. */
  focusId: string | null;
  /** Open on `focusId` rather than flying in to it. */
  startFocused?: boolean;
  /** A location to open on and ease out from. */
  easeOutFrom?: string;
  focusBiasX?: number;
  /** Pixels a side panel covers, for the whole map to be framed beside it. */
  frameLeft?: number;
  /**
   * A backdrop the pointer passes through, and that screen readers and the
   * keyboard skip.
   */
  inert?: boolean;
  className?: string;
}) {
  // A new document rebuilds the scene, so it must not depend on the missions.
  const galaxy = useMemo(
    () => campaignMapDoc(doc, campaign.accent),
    [doc, campaign.accent],
  );
  const overlay = useMemo(
    () => campaignOverlay(galaxy, campaign, states, mode),
    [galaxy, campaign, states, mode],
  );
  const terrain = useGeneratedTerrainPixels(galaxy);

  // Only a map that places the game's models needs the installed games.
  const needsGame = galaxy.models?.some((m) => "game" in m.model) ?? false;
  const { target, loading: targetLoading } = usePreferredTarget();
  const scan = useUnitsyncScan(
    needsGame ? target?.enginePath : undefined,
    needsGame ? target?.dataDir : undefined,
  );
  const game = needsGame
    ? resolveGameByShortname(galaxy.game, scan.data?.games ?? [])
    : undefined;
  const modelSources = usePlacedModelSources(galaxy, {
    enginePath: target?.enginePath,
    dataDir: target?.dataDir,
    gameArchive: game?.primaryArchive.name,
    pending:
      needsGame &&
      (targetLoading ||
        (Boolean(target) && !scan.data && !scan.error && !scan.cancelled)),
  });

  const reduceMotion = useReduceMotion();
  const effects = useEffectsEnabled();
  const performanceMode = usePerformanceMode();
  const yieldToGame = useYieldToGame();
  const { t } = useLingui();

  const landError = terrain.error;
  if (terrain.pending) {
    return <MapLoading label={t`Building the land…`} className={className} />;
  }
  if (terrain.error) {
    // A backdrop has nowhere to show the error, and the page still works.
    if (inert) return null;
    return (
      <div className={className}>
        {/* To the right, clear of the side panel the campaign page lays over. */}
        <div className="ml-auto max-w-md p-4">
          <ErrorBanner
            message={t`The land of this map could not be built. ${landError}`}
          />
        </div>
      </div>
    );
  }

  const view = (
    <GalaxyView
      galaxy={galaxy}
      owners={overlay.owners}
      laneFlow
      pathLinks={overlay.pathLinks}
      closedLinks={overlay.closedLinks}
      choiceIds={overlay.choiceIds}
      inertIds={overlay.inertIds}
      emphasis={overlay.emphasis}
      playerFactionId={CAMPAIGN_PLAYER}
      selectedId={selectedId}
      onSelect={onSelect}
      focusNodeId={focusId}
      startFocused={startFocused}
      easeOutFrom={easeOutFrom}
      focusBiasX={focusBiasX}
      frameLeft={frameLeft}
      paused={yieldToGame}
      terrainPixels={terrain.pixels}
      modelSources={modelSources}
      display={{ reduceMotion, effects, performanceMode }}
      className={inert ? "absolute inset-0" : className}
    />
  );
  if (!inert) return view;
  return (
    // Hit tested as if it had no pointer events, labels included.
    <div className={className} inert>
      {view}
    </div>
  );
}
