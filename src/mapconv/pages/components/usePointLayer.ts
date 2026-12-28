/**
 * The overlays' points on a 3D preview: built once per scene, redrawn when the
 * overlays or what is selected change, disposed with the scene. The layer is
 * handed back so the Points tool can find the discs to pick.
 */

import { useEffect } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint, PointOverlay } from "../../mapDoc";
import { createPointLayer, type PointLayer } from "./pointLayer";
import { useSceneLayer } from "./useSceneLayer";

export function usePointLayer({
  handle,
  worldWidth,
  worldHeight,
  groundAt,
  overlays,
  active,
  selected,
  copies,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  overlays: PointOverlay[];
  active: number | null;
  selected: number | null;
  copies: readonly number[];
}): PointLayer | null {
  const layer = useSceneLayer(createPointLayer, {
    handle,
    worldWidth,
    worldHeight,
    groundAt,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the markers stand on has arrived
  useEffect(() => {
    layer?.draw(overlays, active, selected, copies);
  }, [layer, overlays, active, selected, copies, groundAt]);
  return layer;
}
