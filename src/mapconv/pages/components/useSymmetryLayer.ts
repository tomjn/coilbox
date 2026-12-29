/**
 * The map's axis of symmetry on a 3D preview: built once per scene, redrawn when
 * the kind changes, disposed with the scene. `none` draws nothing. A line at any angle can
 * be turned by its ends.
 */

import { useEffect } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { Line, Symmetry } from "../../symmetry";
import { createSymmetryLayer } from "./symmetryLayer";
import { useLineDrag } from "./useLineDrag";
import { useSceneLayer } from "./useSceneLayer";
import type { StartPos } from "./useStartPositionMarkers";

export function useSymmetryLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  symmetry: Symmetry;
  /** Called at the end of a drag of a line's end. Without it a line has no handles. */
  onTurn?: (line: Line) => void;
}): void {
  const { handle, worldWidth, worldHeight, groundAt, symmetry, onTurn } = opts;
  const turns = onTurn !== undefined;
  const layer = useSceneLayer(createSymmetryLayer, {
    handle,
    worldWidth,
    worldHeight,
    groundAt,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the axis lies on has arrived
  useEffect(() => {
    layer?.draw(symmetry, turns);
  }, [layer, symmetry, groundAt, turns]);
  useLineDrag({ ...opts, layer });
}
