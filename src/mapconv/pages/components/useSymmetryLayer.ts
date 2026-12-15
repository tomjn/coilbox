/**
 * The map's axis of symmetry on a 3D preview: built once per scene, redrawn when
 * the kind changes, disposed with the scene. `none` draws nothing.
 */

import { useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { Symmetry } from "../../symmetry";
import { createSymmetryLayer, type SymmetryLayer } from "./symmetryLayer";
import type { StartPos } from "./useStartPositionMarkers";

export function useSymmetryLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  symmetry: Symmetry;
}): void {
  const { handle, worldWidth, worldHeight, groundAt, symmetry } = opts;
  const ground = useRef(groundAt);
  ground.current = groundAt;

  const [layer, setLayer] = useState<SymmetryLayer | null>(null);
  useEffect(() => {
    if (!handle || worldWidth <= 0 || worldHeight <= 0) return;
    const built = createSymmetryLayer({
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the axis lies on has arrived
  useEffect(() => {
    layer?.draw(symmetry);
  }, [layer, symmetry, groundAt]);
}
