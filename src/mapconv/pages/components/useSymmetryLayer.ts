/**
 * The map's axis of symmetry on a 3D preview: built once per scene, redrawn when
 * the kind changes, disposed with the scene. `none` draws nothing.
 */

import { useEffect } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { Symmetry } from "../../symmetry";
import { createSymmetryLayer } from "./symmetryLayer";
import { useSceneLayer } from "./useSceneLayer";
import type { StartPos } from "./useStartPositionMarkers";

export function useSymmetryLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  symmetry: Symmetry;
}): void {
  const { handle, worldWidth, worldHeight, groundAt, symmetry } = opts;
  const layer = useSceneLayer(createSymmetryLayer, {
    handle,
    worldWidth,
    worldHeight,
    groundAt,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the axis lies on has arrived
  useEffect(() => {
    layer?.draw(symmetry);
  }, [layer, symmetry, groundAt]);
}
