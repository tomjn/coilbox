/**
 * The map's metal on a 3D preview: built once per scene, redrawn when the grid,
 * the spots or the extractor radius change, disposed with the scene. A null
 * grid draws nothing, which is how the layer is off.
 */

import { useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { MetalGrid, MetalSpot } from "../../metalSpots";
import { createMetalLayer, type MetalLayer } from "./metalLayer";
import type { StartPos } from "./useStartPositionMarkers";

export function useMetalLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  grid: MetalGrid | null;
  spots: MetalSpot[];
  extractorRadius: number;
}): void {
  const { handle, worldWidth, worldHeight, groundAt } = opts;
  const { grid, spots, extractorRadius } = opts;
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
    layer?.draw(grid, spots, extractorRadius);
  }, [layer, grid, spots, extractorRadius, groundAt]);
}
