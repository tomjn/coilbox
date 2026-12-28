/**
 * One of the Slope and Passable layers on a 3D preview: built once per scene,
 * painted again off the main thread when the heights or the kind of unit
 * change, disposed with the scene. A null job draws nothing, which is how the
 * layer is off.
 */

import { useEffect, useState } from "react";

import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { useHeatmapSceneLayer } from "@/lib/useHeatmapLayer";
import {
  type Heights,
  type MoveClassSpec,
  sentHeights,
} from "../../playability";
import { paintOffThread } from "../../playabilityJobs";

export function useTerrainLayer(
  handle: MapScene3D | null,
  heights: Heights | null,
  /** `"slope"`, the kind of unit for Passable, or null for off. */
  show: "slope" | MoveClassSpec | null,
): string | null {
  const layer = useHeatmapSceneLayer(handle);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!layer) return;
    setError(null);
    if (!heights || !show) {
      layer.drawPixels(null, 0, 0);
      return;
    }
    const abort = new AbortController();
    const sent = sentHeights(heights);
    paintOffThread(
      show === "slope"
        ? { kind: "slope", heights: sent }
        : { kind: "passable", heights: sent, spec: show },
      abort.signal,
    )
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
  }, [layer, heights, show]);
  return error;
}
