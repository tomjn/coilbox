/**
 * A layer of things on a 3D preview: built once per scene and map size, disposed
 * with the scene. The caller draws into what is handed back.
 */

import { useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { StartPos } from "./useStartPositionMarkers";

/**
 * A new layer passes:
 *
 * - `create`, its factory. Pass a module level function, as a new function on
 *   each render rebuilds the layer on each render.
 * - `handle`, what `MapPreview3D` gives `onScene`.
 * - `worldWidth` and `worldHeight`, the map's size in elmos. No layer is built
 *   until both are above zero.
 * - `groundAt`, the ground height under a position, or null until it is known.
 *   A new one does not rebuild the layer, so list it in the draw effect's
 *   dependencies to redraw when the ground arrives.
 */
export function useSceneLayer<L extends { dispose(): void }>(
  create: (opts: {
    handle: MapScene3D;
    worldWidth: number;
    worldHeight: number;
    groundAt: (pos: StartPos) => number;
  }) => L,
  {
    handle,
    worldWidth,
    worldHeight,
    groundAt,
  }: {
    handle: MapScene3D | null;
    worldWidth: number;
    worldHeight: number;
    groundAt: ((pos: StartPos) => number) | null;
  },
): L | null {
  const ground = useRef(groundAt);
  ground.current = groundAt;

  const [layer, setLayer] = useState<L | null>(null);
  useEffect(() => {
    if (!handle || worldWidth <= 0 || worldHeight <= 0) return;
    const built = create({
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
  }, [create, handle, worldWidth, worldHeight]);
  return layer;
}
