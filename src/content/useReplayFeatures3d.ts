import { useEffect, useMemo, useRef, useState } from "react";

import {
  createFeaturesLayer,
  type FeatureGround,
  type FeaturesLayer,
  type MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import { useMapFeatureSet } from "@/lib/mapFeatures/useMapFeatureSet";
import type { MapScene3D } from "@/lib/mapScene";
import type { DemoInfo } from "./bindings";
import { useUnitsyncScan } from "./config";
import { closestInstalledGame, recordedGame } from "./replayBuildOrders";
import {
  featureHidden,
  modelFeatures,
  trackFeatureSpots,
} from "./replayMapView/features3d";
import type { ModelFeatures } from "./replayMapView/unitDots3d";
import type { ReplayTrackHandle } from "./replayTrack";
import { useMatchClock } from "./useMatchClock";

/**
 * Draws the track's features on the replay's 3D map as their models (#5840)
 * and returns them for `useUnitDots3d`, which shows the ones there at each
 * picture's frame. Null until the models have built, and while it is null
 * every wreck is drawn as a marker.
 *
 * The feature types and models come from the replay's game, or the nearest
 * version installed, so a wreck has its own model. A map's own features are
 * defined in its archive and read under any game.
 *
 * `scenery` false hides the map's own features and keeps the wrecks.
 */
export function useReplayFeatures3d(
  view: MapScene3D | null,
  track: ReplayTrackHandle | null,
  ground: FeatureGround | null,
  info: DemoInfo,
  enginePath: string | undefined,
  dataDir: string | undefined,
  mapName: string,
  scenery: boolean,
): ModelFeatures | null {
  const header = track?.header ?? null;
  const spots = useMemo(
    () => (header ? trackFeatureSpots(header) : undefined),
    [header],
  );
  const scan = useUnitsyncScan(enginePath, dataDir);
  const games = scan.data?.games;
  const gameName = useMemo(
    () =>
      games
        ? (closestInstalledGame(recordedGame(info), games)?.name ?? undefined)
        : undefined,
    [games, info],
  );
  const { set } = useMapFeatureSet(
    enginePath,
    dataDir,
    mapName,
    gameName,
    spots !== undefined,
    spots,
  );

  const { clock } = useMatchClock();
  const sceneryRef = useRef(scenery);
  sceneryRef.current = scenery;
  const [drawn, setDrawn] = useState<{
    layer: FeaturesLayer;
    set: MapFeatureSet;
  } | null>(null);

  useEffect(() => {
    if (!view || !header || !set || !ground) return;
    const layer = createFeaturesLayer(view, ground);
    let live = true;
    const drawing = layer.draw(set);
    // Hidden as for the clock's frame before the models first show, so the
    // whole match's wrecks do not stand there for a picture.
    layer.setHidden((i) =>
      featureHidden(header.features, i, clock.frame, sceneryRef.current),
    );
    drawing
      .then(() => {
        if (live) setDrawn({ layer, set });
      })
      // A pass that failed leaves the wrecks as markers and the map bare, as
      // before this layer: the match still reads without trees.
      .catch(() => {});
    return () => {
      live = false;
      setDrawn(null);
      layer.dispose();
      view.render();
    };
  }, [view, header, set, ground, clock]);

  return useMemo(
    () =>
      drawn && header
        ? modelFeatures(drawn.layer, header.features, drawn.set, scenery)
        : null,
    [drawn, header, scenery],
  );
}
