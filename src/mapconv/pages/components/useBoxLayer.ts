/**
 * The start boxes on a 3D preview: built once per scene, redrawn when the boxes,
 * the selection or the shape being drawn change, disposed with the scene.
 * `preview` draws something else for the length of a drag.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { type BoxSelection, boxCopies } from "../../boxEdits";
import type { MapPoint, StartBox } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import { type BoxLayer, createBoxLayer } from "./boxLayer";

export function useBoxLayer(opts: {
  handle: MapScene3D | null;
  /** With it, the copies of the selected box are marked as such. */
  rule: MirrorRule;
  groundAt: ((pos: MapPoint) => number) | null;
  boxes: StartBox[];
  selected: BoxSelection;
  draft: MapPoint[];
}): { preview: (boxes: StartBox[] | null, draft?: MapPoint[]) => void } {
  const { handle, groundAt, boxes, selected, draft } = opts;
  const { worldWidth, worldHeight, symmetry, on } = opts.rule;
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

  const draw = useCallback(
    (boxes: StartBox[], draft: MapPoint[]) => {
      const { selected, rule } = latest.current;
      const copies = selected ? boxCopies(boxes, selected.box, rule) : [];
      layer?.draw(boxes, selected, copies, draft);
    },
    [layer],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the selection, the symmetry and the ground that the boxes lie on are triggers
  useEffect(() => {
    draw(boxes, draft);
  }, [draw, boxes, selected, draft, groundAt, symmetry, on]);

  const preview = useCallback(
    (shown: StartBox[] | null, open?: MapPoint[]) => {
      const now = latest.current;
      draw(shown ?? now.boxes, open ?? now.draft);
    },
    [draw],
  );
  return { preview };
}
