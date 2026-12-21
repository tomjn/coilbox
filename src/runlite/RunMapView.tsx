import { useLingui } from "@lingui/react/macro";
import { type Ref, useEffect, useMemo } from "react";
import {
  type GalaxyCapture,
  GalaxyView,
} from "../conquest/galaxy3d/GalaxyView";
import { MapLoading } from "../conquest/galaxy3d/MapLoading";
import {
  type PlacedModelGame,
  usePlacedModelSources,
} from "../conquest/galaxy3d/usePlacedModelSources";
import { resolvePlanet } from "../conquest/planets";
import { useGeneratedTerrainPixels } from "../conquest/useGeneratedTerrainPixels";
import { useKnownSpaceMaps } from "../content/mapAppearanceCache";
import { ErrorBanner } from "../content/pages/components/states";
import {
  useEffectsEnabled,
  usePerformanceMode,
  useReduceMotion,
} from "../general/display";
import { useYieldToGame } from "../play/useYieldToGame";
import {
  mapRunClosedLinks,
  mapRunEmphasis,
  mapRunIdentities,
  mapRunOwners,
  mapRunPathLinks,
  mapRunScenery,
  mapRunToGalaxyDoc,
  PLAYER_FACTION,
  runEmphasis,
  runIdentities,
  runLocations,
  runOwners,
  runPathLinks,
  runToGalaxyDoc,
} from "./galaxyAdapter";
import type { RunHandmadeMap } from "./handmadeMap";
import { resolveRunMap } from "./mapRun";
import type { RogueliteRun } from "./model";
import { nextChoices } from "./progress";

const NO_MODEL_GAME: PlacedModelGame = {};

/**
 * The run map. Rather than a bespoke renderer, it adapts the run into a
 * conquest `GalaxyDoc` (see `galaxyAdapter`) and renders it through the real
 * `GalaxyView`, inheriting its full visual language (stellar classes, binaries,
 * coronas, asteroid/comet void bodies, connection styling, nebula/starfield
 * backdrop, theatre skin) and camera (focus-on-select zoom, snap-back rotation,
 * eased transitions).
 *
 * The GalaxyDoc is memoised on the run's *structure* (nodes/edges/skin), which
 * the pure transitions preserve by identity across moves, so advancing doesn't
 * rebuild the scene — only `owners`/`selectedId`/`focusId` change, which
 * GalaxyView applies live.
 *
 * A run across a land map (`run.settings.map`) is drawn on that map instead:
 * the map document goes to the view with the run's state laid over it. The
 * view speaks in location ids there, so the ids going in and the selection
 * coming out are translated. A run whose map cannot be had falls back to the
 * column layout. A hand-made map is read by the page and handed in as
 * `handmadeMap`, and nothing is drawn until that read has answered, so the
 * column layout never shows for a moment in place of the map.
 */
export function RunMapView({
  run,
  selectedId,
  onSelect,
  focusId,
  burstNodeId,
  modelGame,
  handmadeMap,
  captureRef,
  inert,
  paused,
  onLandError,
  className,
}: {
  run: RogueliteRun;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** Zoom/centre the camera on this node (the briefed one); null frames all. */
  focusId?: string | null;
  /** Fire a one-shot win burst on this node (e.g. a battle just won). */
  burstNodeId?: string | null;
  /** The installed game a land map's placed models are read out of. */
  modelGame?: PlacedModelGame;
  /** The hand-made map the run was made on, from `useRunHandmadeMap`. */
  handmadeMap?: RunHandmadeMap;
  /** Filled with a way to take a picture of the map. */
  captureRef?: Ref<GalaxyCapture>;
  /** Nothing on the map can be hovered or picked, as in a preview. */
  inert?: boolean;
  /** Draws no frames of its own. A picture asked of `captureRef` still draws. */
  paused?: boolean;
  /** Called with why when the land of a map run could not be built. */
  onLandError?: (message: string) => void;
  className?: string;
}) {
  // The map a land run crosses, built again from the run's settings, and which
  // location each run node stands for. Both null for a column run.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the map settings and the graph, both stable across moves
  const land = useMemo(() => {
    const ref = run.settings.map;
    const handmade = handmadeMap?.map;
    const map = ref
      ? resolveRunMap(ref, run.settings.game, (id) =>
          handmade && handmade.id === id ? { map: handmade } : null,
        )?.map
      : undefined;
    const locations = map ? runLocations(run, map) : null;
    return map && locations ? { map, locations } : null;
  }, [
    run.settings.map,
    run.settings.game,
    run.nodes,
    run.edges,
    handmadeMap?.map,
  ]);
  const terrain = useGeneratedTerrainPixels(land?.map);

  // biome-ignore lint/correctness/useExhaustiveDependencies: deliberately keyed on the run's structure, not the whole run, so advancing doesn't rebuild the scene
  const doc = useMemo(
    () =>
      land
        ? mapRunToGalaxyDoc(run, land.map, land.locations)
        : runToGalaxyDoc(run),
    [land, run.nodes, run.edges, run.settings.skin, run.settings.seed],
  );
  // Per-node identity bodies (station/wreck/anomaly/beacon/warlord) + battle
  // danger-tints. Derived from the run's stable structure, so it's a build-time
  // prop — a new map rebuilds the scene, which only happens when the graph does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the graph + seed, both stable across moves
  const identities = useMemo(
    () =>
      land
        ? mapRunIdentities(
            run,
            land.locations,
            mapRunScenery(land.map, land.locations),
            land.map.generated?.planet
              ? resolvePlanet(
                  land.map.generated.planet,
                  land.map.generated.seed,
                )
              : undefined,
          )
        : runIdentities(run),
    [land, run.nodes, run.settings.seed],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: owners depend only on progress moving, applied live by GalaxyView
  const owners = useMemo(
    () => (land ? mapRunOwners(run, land.map, land.locations) : runOwners(run)),
    [land, run.nodes, run.progress.currentNodeId, run.progress.visited],
  );
  // Graded de-emphasis: same live channel as owners, keyed on progress + the
  // graph (edges decide what's still reachable).
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on progress + graph, applied live by GalaxyView
  const emphasis = useMemo(
    () =>
      land ? mapRunEmphasis(run, land.map, land.locations) : runEmphasis(run),
    [
      land,
      run.nodes,
      run.edges,
      run.progress.currentNodeId,
      run.progress.visited,
    ],
  );
  // The path already travelled, highlighted green up to the current node.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on progress + graph, applied live by GalaxyView
  const pathLinks = useMemo(
    () => (land ? mapRunPathLinks(run, land.locations) : runPathLinks(run)),
    [land, run.nodes, run.edges, run.progress.visited],
  );

  // A land map's links between two locations of one rank, which are drawn and
  // never offered as a step, and its scenery, which the pointer ignores.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the map and the graph, both stable across moves
  const closedLinks = useMemo(
    () => (land ? mapRunClosedLinks(run, land.map, land.locations) : undefined),
    [land, run.edges],
  );
  // The steps open now, by location, so a side trip against a link's
  // direction still lights as a choice.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on progress + graph
  const choiceIds = useMemo(
    () =>
      land
        ? new Set(nextChoices(run).map((n) => land.locations.get(n.id) ?? n.id))
        : undefined,
    [land, run.nodes, run.edges, run.progress, run.settings.sideTrips],
  );
  const inertIds = useMemo(
    () =>
      inert
        ? new Set(doc.nodes.map((n) => n.id))
        : land
          ? mapRunScenery(land.map, land.locations)
          : undefined,
    [inert, land, doc.nodes],
  );

  // On a land map the view knows locations, and the page knows run nodes.
  const nodeIdAt = useMemo(
    () => new Map([...(land?.locations ?? [])].map(([id, at]) => [at, id])),
    [land],
  );
  const toView = (id: string | null | undefined) =>
    id ? (land?.locations.get(id) ?? id) : (id ?? null);
  const onViewSelect =
    onSelect && land
      ? (at: string | null) => {
          if (at === null) return onSelect(null);
          // Scenery has no run node, so a click on it selects nothing.
          const id = nodeIdAt.get(at);
          if (id) onSelect(id);
        }
      : onSelect;

  // The maps this run's nodes are played on, so the hub can say which are void
  // for the ones this machine has not got (issue #1739).
  const nodeMaps = useMemo(
    () => doc.nodes.map((n) => n.battle.mapName).filter(Boolean),
    [doc.nodes],
  );
  const spaceMaps = useKnownSpaceMaps(nodeMaps);
  const modelSources = usePlacedModelSources(doc, modelGame ?? NO_MODEL_GAME);
  const reduceMotion = useReduceMotion();
  const effects = useEffectsEnabled();
  const { t } = useLingui();
  const performanceMode = usePerformanceMode();
  const yieldToGame = useYieldToGame();

  const landError = terrain.error;
  useEffect(() => {
    if (landError) onLandError?.(landError);
  }, [landError, onLandError]);
  if (handmadeMap?.loading) return <div className={className} />;
  if (terrain.pending) {
    return <MapLoading label={t`Building the land…`} className={className} />;
  }
  if (terrain.error) {
    return (
      <div className={className}>
        <ErrorBanner
          message={t`The land of this map could not be built. ${landError}`}
        />
      </div>
    );
  }

  return (
    <GalaxyView
      galaxy={doc}
      captureRef={captureRef}
      owners={owners}
      emphasis={emphasis}
      identities={identities}
      depthMood={!land}
      laneFlow
      pathLinks={pathLinks}
      closedLinks={closedLinks}
      choiceIds={choiceIds}
      inertIds={inertIds}
      burstNodeId={toView(burstNodeId)}
      playerFactionId={PLAYER_FACTION}
      selectedId={toView(selectedId)}
      onSelect={onViewSelect}
      focusNodeId={toView(focusId)}
      paused={paused || yieldToGame}
      terrainPixels={terrain.pixels}
      spaceMaps={spaceMaps}
      modelSources={modelSources}
      display={{ reduceMotion, effects, performanceMode }}
      className={className}
    />
  );
}
