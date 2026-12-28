import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConquestState } from "../../../conquest/conquests";
import {
  type GalaxyCapture,
  GalaxyView,
} from "../../../conquest/galaxy3d/GalaxyView";
import { substituteExcludedMaps } from "../../../conquest/generate";
import {
  blankLocations,
  type HandmadeConquestOptions,
} from "../../../conquest/handmade/conquest";
import { heldHandmadeChallenge } from "../../../conquest/handmade/heldChallenge";
import type { GalaxyDoc } from "../../../conquest/model";
import {
  randomSeed,
  useConquestViewProps,
  useHandmadeConquestDoc,
} from "../../../conquest/pages/conquestView";
import { useUnitsyncScan } from "../../../content/config";
import { useMapEligibility } from "../../../content/mapEligibility";
import { usePreferredTarget } from "../../../play/config";
import { resolveGameByShortname } from "../../../play/installedGames";
import { runLocations } from "../../../runlite/galaxyAdapter";
import { substituteExcludedMaps as substituteRunMaps } from "../../../runlite/generate";
import { useRunHandmadeMap } from "../../../runlite/handmadeMap";
import { RunMapView } from "../../../runlite/RunMapView";
import type { Operation } from "../../operations";
import {
  PICTURE_HEIGHT,
  PICTURE_WIDTH,
  takeMissingPicture,
} from "../../useOperationPictureCapture";

type Done = (key: string, ok: boolean) => void;

/**
 * Draws one operation's map where nobody can see it and takes its picture
 * (issue #6367). `onDone` is called once with whether the picture is as it
 * should be, or false when the map cannot be drawn.
 *
 * The box is a real size and not `display: none`, because the map sizes its
 * renderer from its container and a box with no size gives it one pixel. It is
 * off screen, out of the tab order and out of reach of the pointer. Give it a
 * `key` of the operation's, so each operation gets a new view.
 */
export function OffscreenPicture({
  op,
  onDone,
}: {
  op: Operation;
  onDone: Done;
}) {
  return (
    <div
      aria-hidden
      inert
      style={{
        position: "fixed",
        left: -10000,
        top: 0,
        width: PICTURE_WIDTH,
        height: PICTURE_HEIGHT,
        pointerEvents: "none",
      }}
    >
      {op.kind === "conquest" && <ConquestPicture op={op} onDone={onDone} />}
      {op.kind === "map" && <MapPicture op={op} onDone={onDone} />}
      {op.kind === "warpath" && <WarpathPicture op={op} onDone={onDone} />}
    </div>
  );
}

/** Take the picture once the map hands over its capture. */
function useTakePicture(
  key: string,
  capture: GalaxyCapture | null,
  onDone: Done,
) {
  const finished = useRef(onDone);
  finished.current = onDone;
  useEffect(() => {
    if (!capture) return;
    let cancelled = false;
    void takeMissingPicture(key, capture).then((ok) => {
      if (!cancelled) finished.current(key, ok);
    });
    return () => {
      cancelled = true;
    };
  }, [key, capture]);
}

/** Report a map that cannot be drawn, once. */
function useFailure(key: string, failed: boolean, onDone: Done) {
  const finished = useRef(onDone);
  finished.current = onDone;
  useEffect(() => {
    if (failed) finished.current(key, false);
  }, [key, failed]);
}

function ConquestPicture({
  op,
  onDone,
}: {
  op: Extract<Operation, { kind: "conquest" }>;
  onDone: Done;
}) {
  // A saved galaxy can outlive the map rules it was generated under, so nodes
  // on a now-excluded map are re-pointed, as `GalaxyPage` does.
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const { isExcluded } = useMapEligibility();
  const maps = scan.data?.maps;
  const galaxy = useMemo(
    () => substituteExcludedMaps(op.galaxy, maps ?? [], isExcluded),
    [op.galaxy, maps, isExcluded],
  );
  return <ConquestMap opKey={op.key} galaxy={galaxy} onDone={onDone} />;
}

/**
 * A hand-made map, drawn as its page draws it. With no conquest, the blank
 * locations are given battles from a fresh seed, so which locations draw as
 * asteroids can differ from one picture to the next. The picture is replaced at
 * the conquest's first turn.
 */
function MapPicture({
  op,
  onDone,
}: {
  op: Extract<Operation, { kind: "map" }>;
  onDone: Done;
}) {
  const id = op.map.id;
  const [options] = useState<HandmadeConquestOptions>(() => ({
    seed: randomSeed(),
    fogOfWar: false,
    threatLevel: 0,
  }));
  const [held] = useState(() => heldHandmadeChallenge(id));
  const doc = useHandmadeConquestDoc(id, options, held);
  const { target } = usePreferredTarget();
  const { map, battles, galaxy } = doc;

  // The page's own reasons for not drawing the map. Before the scan answers
  // there are no maps to give the blank locations, so that is waited for.
  const unreadable =
    doc.failure !== undefined || (doc.result !== undefined && !doc.result.ok);
  const scanning = Boolean(target) && !doc.scanData && !doc.scanError;
  const blank = map ? blankLocations(map, battles).length > 0 : false;
  useFailure(op.key, unreadable || (blank && !scanning), onDone);

  if (unreadable || doc.loading || doc.stateLoading || !galaxy) return null;
  if (blank) return null;
  return <ConquestMap opKey={op.key} galaxy={galaxy} onDone={onDone} />;
}

/** The conquest view both a generated map and a hand-made map are drawn with. */
function ConquestMap({
  opKey,
  galaxy,
  onDone,
}: {
  opKey: string;
  galaxy: GalaxyDoc;
  onDone: Done;
}) {
  const { stateFor } = useConquestState();
  const state = stateFor(galaxy);
  const [capture, setCapture] = useState<GalaxyCapture | null>(null);
  const view = useConquestViewProps(galaxy, state, galaxy.playerFactionId);
  useTakePicture(opKey, capture, onDone);
  const landFailed = Boolean(view.terrain.error);
  useFailure(opKey, landFailed, onDone);
  if (view.terrain.pending || landFailed) return null;
  return (
    <GalaxyView
      galaxy={view.themedGalaxy}
      captureRef={setCapture}
      owners={view.owners}
      playerFactionId={view.playerFactionId}
      visibleIds={view.visibleIds}
      unrest={view.unrest}
      spaceMaps={view.spaceMaps}
      focusBiasX={state ? 0 : 0.13}
      // The picture draws its own frame, so the view draws none.
      paused
      modelSources={view.modelSources}
      terrainPixels={view.terrain.pixels}
      display={view.display}
      className="absolute inset-0"
    />
  );
}

function WarpathPicture({
  op,
  onDone,
}: {
  op: Extract<Operation, { kind: "warpath" }>;
  onDone: Done;
}) {
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const { isExcluded } = useMapEligibility();
  const maps = scan.data?.maps;
  // As `RunPage` does, for a saved run that outlived the map rules.
  const run = useMemo(
    () =>
      substituteRunMaps(
        op.run,
        (maps ?? []).map((m) => ({
          name: m.name,
          size: (m.width ?? 8) * (m.height ?? 8),
        })),
        isExcluded,
      ),
    [op.run, maps, isExcluded],
  );
  const game = resolveGameByShortname(
    run.settings.game,
    scan.data?.games ?? [],
  );
  const handmadeMap = useRunHandmadeMap(run.settings.map);
  const [capture, setCapture] = useState<GalaxyCapture | null>(null);
  useTakePicture(op.key, capture, onDone);
  // A hand-made map that is gone, unreadable or changed since the run began
  // would be drawn as the column layout, which is not the run's map.
  const mapGone =
    !handmadeMap.loading &&
    (handmadeMap.problem !== undefined ||
      (handmadeMap.map !== undefined && !runLocations(run, handmadeMap.map)));
  const [landFailed, setLandFailed] = useState(false);
  const failLand = useCallback(() => setLandFailed(true), []);
  useFailure(op.key, mapGone || landFailed, onDone);
  if (mapGone || landFailed) return null;
  return (
    <RunMapView
      run={run}
      captureRef={setCapture}
      inert
      paused
      onLandError={failLand}
      handmadeMap={handmadeMap}
      modelGame={{
        enginePath: target?.enginePath,
        dataDir: target?.dataDir,
        gameArchive: game?.primaryArchive.name,
        pending: Boolean(target) && !scan.data && !scan.error,
      }}
      className="absolute inset-0"
    />
  );
}
