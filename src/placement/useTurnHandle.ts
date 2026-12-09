/**
 * Wiring the turn handle into a map scene (issue #5844): built once per scene,
 * per units layer and per map, and shown round whatever target the surface
 * hands it.
 */

import { useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { Point } from "./geometry";
import {
  createTurnHandleLayer,
  type TurnHandleLayer,
  type TurnTarget,
} from "./turnHandle";
import type { UnitsLayer } from "./unitsLayer";

export function useTurnHandle(
  handle: MapScene3D | null,
  units: UnitsLayer | null,
  map: { worldWidth: number; worldHeight: number },
  groundAt: (pos: Point) => number,
  target: TurnTarget | null,
): TurnHandleLayer | null {
  const { worldWidth, worldHeight } = map;
  // Behind a ref for the reason `useScenarioZones` gives: the heightmap
  // arrives after the scene does.
  const ground = useRef(groundAt);
  ground.current = groundAt;

  const [layer, setLayer] = useState<TurnHandleLayer | null>(null);
  useEffect(() => {
    if (!handle || !units) return;
    const built = createTurnHandleLayer({
      handle,
      units,
      worldWidth,
      worldHeight,
      groundAt: (pos) => ground.current(pos),
    });
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle, units, worldWidth, worldHeight]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the relief the ring stands on has arrived
  useEffect(() => {
    layer?.show(target);
  }, [layer, target, groundAt]);

  return layer;
}
