/**
 * Draws a feature and its mirrored copies on the Compile page's 3D view while a
 * drag turns it, before it is placed (issue #7366). They are drawn as the placed
 * ones are, as the model or the stand-in for it.
 *
 * The model is read when the feature is chosen, since none of its type may be on
 * the map yet. The first call of a drag builds it, and those after it only turn
 * what is there.
 */

import { useCallback, useEffect, useRef } from "react";
import type { UnitModelResult } from "@/content/bindings";
import type { FeatureModelSource } from "@/lib/mapFeatures/featurePictures";
import {
  createFeaturesLayer,
  type FeaturesLayer,
} from "@/lib/mapFeatures/featuresLayer";
import type { FeatureLight } from "@/lib/mapFeatures/gameLight";
import { readModels } from "@/lib/mapFeatures/useMapFeatureSet";
import type { MapScene3D } from "@/lib/mapScene";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import type { MapFeature, MapPoint } from "../../mapDoc";
import { docFeatureSpots } from "../../useCompileFeatures";

/** Draws these features, which are the same ones for as long as a drag goes on, or
 *  takes them away with null. */
export type PreviewFeatures = (features: readonly MapFeature[] | null) => void;

export function useFeaturePreview(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The chosen feature's type, or undefined for one that is not known. */
  type: PickerFeature | undefined;
  /** Where the game's models are read from. */
  source: FeatureModelSource | null;
  /** How that game lights them. */
  light?: FeatureLight;
}): PreviewFeatures {
  const { handle, type, source } = opts;
  const latest = useRef(opts);
  latest.current = opts;
  const read = useRef<ReadonlyMap<string, UnitModelResult | null>>(new Map());
  const shown = useRef<{
    layer: FeaturesLayer;
    features: readonly MapFeature[];
  } | null>(null);

  const draw = useCallback(() => {
    if (!shown.current) return;
    const { layer, features } = shown.current;
    const { type, light } = latest.current;
    void layer.draw({
      placed: docFeatureSpots(features),
      types: new Map(type ? [[type.name.toLowerCase(), type]] : []),
      models: read.current,
      light,
    });
  }, []);

  useEffect(() => {
    const object = type?.object;
    const own = type?.thisMap?.model;
    read.current = new Map(object && own ? [[object, own]] : []);
    if (!object || type?.thisMap || !source) return;
    let live = true;
    readModels(
      source.enginePath,
      source.dataDir,
      source.gameArchive,
      undefined,
      [object],
    )
      .then((models) => {
        if (!live) return;
        read.current = models;
        draw();
      })
      // It keeps the marker, as the placed ones do.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [type, source, draw]);

  const preview = useCallback<PreviewFeatures>(
    (features) => {
      if (!handle) return;
      if (!features) {
        if (!shown.current) return;
        shown.current.layer.dispose();
        shown.current = null;
        handle.render();
        return;
      }
      if (shown.current) {
        shown.current.features = features;
        shown.current.layer.turn(
          docFeatureSpots(features).map(({ rotation }) => rotation),
        );
        return;
      }
      const { worldWidth, worldHeight } = latest.current;
      const layer = createFeaturesLayer(
        handle,
        {
          groundAt: (pos) => latest.current.groundAt?.(pos) ?? 0,
          worldWidth,
          worldHeight,
        },
        { posts: true },
      );
      shown.current = { layer, features };
      draw();
    },
    [handle, draw],
  );
  useEffect(() => () => preview(null), [preview]);
  return preview;
}
