/**
 * Wiring a map's features into a map scene the page already built (issue
 * #5839): the layer is made once per scene and per ground, drawn when the set of
 * features arrives, and shown or hidden without being built again.
 *
 * The map previews do the same inside `MapPreview3D`, which owns its own stage.
 * This is for a surface whose scene arrives as a handle, as the scenario
 * editor's does.
 */

import { useEffect, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import {
  createFeaturesLayer,
  type FeatureGround,
  type FeaturesLayer,
  type MapFeatureSet,
} from "./featuresLayer";

export function useFeaturesLayer(
  handle: MapScene3D | null,
  /** Null until the features have read, and for a map with none. */
  set: MapFeatureSet | null,
  /** Null until the map's heights have read. */
  ground: FeatureGround | null,
  visible: boolean,
): void {
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const layerRef = useRef<FeaturesLayer | null>(null);

  useEffect(() => {
    if (!handle || !set || !ground) return;
    const layer = createFeaturesLayer(handle, ground);
    layer.root.visible = visibleRef.current;
    layerRef.current = layer;
    // A pass that failed leaves the map as it was: the author's work does not
    // depend on trees, so there is nothing to say about it.
    layer.draw(set).catch(() => {});
    return () => {
      layerRef.current = null;
      layer.dispose();
      handle.render();
    };
  }, [handle, set, ground]);

  useEffect(() => {
    layerRef.current?.setVisible(visible);
  }, [visible]);
}
