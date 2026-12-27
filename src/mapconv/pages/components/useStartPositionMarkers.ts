/**
 * A map's start positions on a 3D preview.
 *
 * Drawn with the scenario editor's start markers, so a start looks the same
 * wherever it is shown. Drawing only: the Decompile page uses this as it is, and
 * the Compile page drags the markers with `useStartPositionDrag`.
 */

import { type RefObject, useEffect, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import {
  createStartsLayer,
  type StartsLayer,
} from "@/scenario/pages/components/startsLayer";
import { useSceneLayer } from "./useSceneLayer";

/** An engine position in elmos, from the map's north-west corner. */
export interface StartPos {
  x: number;
  z: number;
}

export function useStartPositionMarkers(opts: {
  handle: MapScene3D | null;
  /** One slot per team. Null is a team without a position, not drawn. */
  starts: (StartPos | null)[];
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
}): {
  layer: StartsLayer | null;
  /** The teams each drawn marker stands for, in the order they were drawn. */
  drawnTeams: RefObject<number[]>;
} {
  const { handle, starts, worldWidth, worldHeight, groundAt } = opts;
  const layer = useSceneLayer(createStartsLayer, {
    handle,
    worldWidth,
    worldHeight,
    groundAt,
  });

  const drawnTeams = useRef<number[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the markers stand on has arrived
  useEffect(() => {
    if (!layer) return;
    const markers = starts.flatMap((pos, index) =>
      pos ? [{ index, pos, spawn: null }] : [],
    );
    drawnTeams.current = markers.map((m) => m.index);
    layer.draw(markers);
  }, [layer, starts, groundAt]);

  return { layer, drawnTeams };
}
