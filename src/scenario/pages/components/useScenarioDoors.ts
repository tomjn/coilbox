/**
 * Wiring the doors of the map into the map scene. The same as `useScenarioZones.ts`: the layer is
 * built once for a scene, and drawn again when the doors, the selection or the ground change.
 */

import { useEffect, useRef, useState } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import type { Point, ScenarioDoor } from "../../model";
import type { NamedMapDoor } from "./doors";
import { createDoorsLayer, type DoorsLayer } from "./doorsLayer";

export function useScenarioDoors(
  handle: MapScene3D | null,
  doors: readonly NamedMapDoor[],
  used: readonly ScenarioDoor[] | undefined,
  map: { worldWidth: number; worldHeight: number },
  groundAt: (pos: Point) => number,
  selected: string | null,
): DoorsLayer | null {
  const { worldWidth, worldHeight } = map;
  // Behind a ref, because the heights come after the scene.
  const ground = useRef(groundAt);
  ground.current = groundAt;

  const [layer, setLayer] = useState<DoorsLayer | null>(null);
  useEffect(() => {
    if (!handle) return;
    const built = createDoorsLayer({
      ...{ handle, worldWidth, worldHeight },
      groundAt: (pos) => ground.current(pos),
    });
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle, worldWidth, worldHeight]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it says that the heights the bars lie on have come
  useEffect(() => {
    layer?.draw(doors, used, selected);
  }, [layer, doors, used, selected, groundAt]);

  return layer;
}
