/**
 * The start boxes on a 3D preview: built once per scene, redrawn when the boxes,
 * the selection or the shape being drawn change, disposed with the scene.
 * `preview` draws something else for the length of a drag.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { BoxSelection } from "../../boxEdits";
import type { MapPoint, StartBox } from "../../mapDoc";
import { type BoxLayer, createBoxLayer } from "./boxLayer";

export function useBoxLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  boxes: StartBox[];
  selected: BoxSelection;
  draft: MapPoint[];
}): { preview: (boxes: StartBox[] | null, draft?: MapPoint[]) => void } {
  const { handle, worldWidth, worldHeight, groundAt } = opts;
  const { boxes, selected, draft } = opts;
  const latest = useRef(opts);
  latest.current = opts;

  const [layer, setLayer] = useState<BoxLayer | null>(null);
  useEffect(() => {
    if (!handle || worldWidth <= 0 || worldHeight <= 0) return;
    const built = createBoxLayer({
      handle,
      worldWidth,
      worldHeight,
      groundAt: (pos) => latest.current.groundAt?.(pos) ?? 0,
    });
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle, worldWidth, worldHeight]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the boxes lie on has arrived
  useEffect(() => {
    layer?.draw(boxes, selected, draft);
  }, [layer, boxes, selected, draft, groundAt]);

  const preview = useCallback(
    (shown: StartBox[] | null, open?: MapPoint[]) => {
      const now = latest.current;
      layer?.draw(shown ?? now.boxes, now.selected, open ?? now.draft);
    },
    [layer],
  );
  return { preview };
}
