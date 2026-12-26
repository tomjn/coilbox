/**
 * The map's metal on a 3D preview: built once per scene, redrawn when the grid,
 * the spots, the selection or the extractor radius change, disposed with the
 * scene. No spots draws nothing, which is how the layer is off. The layer is
 * handed back so the Metal tool can find the discs to pick.
 */

import { useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import type { MetalGrid } from "../../metalSpots";
import { createMetalLayer, type MetalLayer } from "./metalLayer";
import type { StartPos } from "./useStartPositionMarkers";

const NO_COPIES: readonly number[] = [];

export function useMetalLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  grid: MetalGrid | null;
  spots: MapPoint[];
  extractorRadius: number;
  /** The index in `spots` of the spot drawn highlighted. */
  selected?: number | null;
  /** The indices of its mirrored copies. */
  copies?: readonly number[];
}): MetalLayer | null {
  const { handle, worldWidth, worldHeight, groundAt } = opts;
  const {
    grid,
    spots,
    extractorRadius,
    selected = null,
    copies = NO_COPIES,
  } = opts;
  const ground = useRef(groundAt);
  ground.current = groundAt;

  const [layer, setLayer] = useState<MetalLayer | null>(null);
  useEffect(() => {
    if (!handle || worldWidth <= 0 || worldHeight <= 0) return;
    const built = createMetalLayer({
      handle,
      worldWidth,
      worldHeight,
      groundAt: (pos) => ground.current?.(pos) ?? 0,
    });
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle, worldWidth, worldHeight]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the markers stand on has arrived
  useEffect(() => {
    layer?.draw(grid, spots, extractorRadius, selected, copies);
  }, [layer, grid, spots, extractorRadius, selected, copies, groundAt]);
  return layer;
}
