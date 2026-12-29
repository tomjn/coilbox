/** The materials of the ramps and paths of the map that is open (issue #7361). */

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import { NO_PAINT, type Painted } from "./groundPaint";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { LandformPaint } from "./landformPaint";
import type { Landform } from "./mapDoc";

const NO_LANDFORMS: Landform[] = [];

export function useLandformPaint({
  handle,
  width,
  height,
  landforms = NO_LANDFORMS,
}: {
  handle: MapScene3D | null;
  /** The sides of the map in elmos, or 0 while they are not known. */
  width: number;
  height: number;
  landforms?: readonly Landform[];
}): {
  painted: Painted;
  /** Has the 3D view show those of these ramps and paths, or the document's again with null.
   *  Renders nothing else, and leaves it to the caller to draw the frame. */
  drag: (landforms: readonly Landform[] | null) => void;
} {
  const engine = useMemo(
    () =>
      width > 0 && height > 0 ? new LandformPaint({ width, height }) : null,
    [width, height],
  );
  const painted = useMemo(() => {
    const now = engine?.update(landforms) ?? NO_PAINT;
    return engine?.isBehind ? engine.catchUp() : now;
  }, [engine, landforms]);
  const catchUp = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(catchUp.current), []);
  const drag = useCallback(
    (dragged: readonly Landform[] | null) => {
      clearTimeout(catchUp.current);
      if (!dragged || !engine) {
        handle?.paint?.under(null);
        return;
      }
      handle?.paint?.under(engine.update(dragged));
      if (engine.isBehind)
        catchUp.current = setTimeout(() => {
          handle?.paint?.under(engine.catchUp());
          handle?.render();
        }, HEIGHTS_DELAY_MS);
    },
    [engine, handle],
  );
  return { painted, drag };
}
