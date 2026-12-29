/**
 * One of the Slope and Passable layers on a 3D preview: built once per scene,
 * painted again off the main thread when the heights or the kind of unit
 * change, disposed with the scene. A null job draws nothing, which is how the
 * layer is off.
 */

import { useEffect, useRef, useState } from "react";

import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { useHeatmapSceneLayer } from "@/lib/useHeatmapLayer";
import type { LiveHeights } from "../../liveHeights";
import {
  type Heights,
  type MoveClassSpec,
  sentHeights,
} from "../../playability";
import { paintOffThread } from "../../playabilityJobs";

const paint = (
  heights: Heights,
  show: "slope" | MoveClassSpec,
  signal: AbortSignal,
) => {
  const sent = sentHeights(heights);
  return paintOffThread(
    show === "slope"
      ? { kind: "slope", heights: sent }
      : { kind: "passable", heights: sent, spec: show },
    signal,
  );
};

export function useTerrainLayer(
  handle: MapScene3D | null,
  heights: Heights | null,
  /** `"slope"`, the kind of unit for Passable, or null for off. */
  show: "slope" | MoveClassSpec | null,
  /** Those of a drag in progress. The layer follows them as fast as it can. */
  live?: LiveHeights,
  /** Whether `heights` is about to be replaced. */
  settling = false,
): string | null {
  const layer = useHeatmapSceneLayer(handle, { onWater: true });
  const [error, setError] = useState<string | null>(null);
  // How many drags are over. One that was given up leaves its last picture, and the heights
  // that would replace it do not change.
  const [drags, setDrags] = useState(0);
  const latest = useRef(settling);
  latest.current = settling;

  useEffect(() => {
    if (!layer || (drags > 0 && latest.current && heights)) return;
    setError(null);
    if (!heights || !show) {
      layer.drawPixels(null, 0, 0);
      return;
    }
    const abort = new AbortController();
    paint(heights, show, abort.signal)
      .then((p) => {
        if (!abort.signal.aborted) {
          layer.drawPixels(p.rgba, p.width, p.height);
        }
      })
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        layer.drawPixels(null, 0, 0);
        setError(errorText(e));
      });
    return () => abort.abort();
  }, [layer, heights, show, drags]);

  useEffect(() => {
    if (!layer || !show || !live) return;
    const abort = new AbortController();
    let busy = false;
    let dragged = false;
    let next: Heights | null = null;
    // One at a time, or pictures would pile up behind the pointer.
    const work = () => {
      if (busy || !next) return;
      busy = true;
      const now = next;
      next = null;
      paint(now, show, abort.signal)
        .then((p) => {
          // The drag is over, and the picture of what it left is on its way or there.
          if (dragged) layer.drawPixels(p.rgba, p.width, p.height);
        })
        // The next one says it, or the picture after the drag.
        .catch(() => {})
        .finally(() => {
          busy = false;
          if (!abort.signal.aborted) work();
        });
    };
    const stop = live.subscribe(() => {
      next = live.get();
      if (next) {
        dragged = true;
        work();
      } else if (dragged) {
        dragged = false;
        setDrags((n) => n + 1);
      }
    });
    return () => {
      stop();
      dragged = false;
      abort.abort();
    };
  }, [layer, show, live]);
  return error;
}
