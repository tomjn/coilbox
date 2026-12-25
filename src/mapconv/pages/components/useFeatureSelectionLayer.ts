/**
 * A ring on the ground round each selected feature on the Compile page's 3D
 * preview, while the Features tool is on (issue #6081), and round each of their
 * mirrored copies. All the rings that look alike are one line object, so
 * selecting a whole forest is few draw calls. `preview` draws more of them where
 * a drag would put the features, so the author sees where the selection will land
 * before it is saved.
 */

import { useCallback, useEffect, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { type MarkLine, type MarkName, markLine, piecesOf } from "./markLine";

/** A ring's radius in elmos: wider than a tree's crown, so it reads on a forest. */
const RING_ELMOS = 20;
const RING_SEGMENTS = 20;
/** How far a ring sits above the ground, in elmos. */
const LIFT_ELMOS = 6;

/** Where features stand, and where their copies do. */
export interface FeatureRings {
  features: MapPoint[];
  copies: MapPoint[];
}

export interface FeatureSelectionLayer {
  /** Draw rings where a drag would put the features too, or no more with null. */
  preview: (rings: FeatureRings | null) => void;
}

export function useFeatureSelectionLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  selected: FeatureRings;
}): FeatureSelectionLayer {
  const { handle, worldWidth, worldHeight, groundAt, selected } = opts;

  const draw = useCallback(
    (rings: FeatureRings, marks: Record<keyof FeatureRings, MarkName>) => {
      if (!handle || worldWidth <= 0 || worldHeight <= 0) return [];
      const ring = (feature: MapPoint) => {
        const at = worldToScene(feature, worldWidth, worldHeight, handle.scale);
        const y = ((groundAt?.(feature) ?? 0) + LIFT_ELMOS) * handle.scale;
        const radius = RING_ELMOS * handle.scale;
        const places = Array.from({ length: RING_SEGMENTS + 1 }, (_, k) => {
          const angle = (k / RING_SEGMENTS) * Math.PI * 2;
          return [
            at.x + Math.cos(angle) * radius,
            y,
            at.z + Math.sin(angle) * radius,
          ];
        });
        return piecesOf(places);
      };
      return (["copies", "features"] as const).flatMap((which) => {
        if (rings[which].length === 0) return [];
        const line = markLine(handle, marks[which], rings[which].flatMap(ring));
        handle.scene.add(line.object);
        return line;
      });
    },
    [handle, worldWidth, worldHeight, groundAt],
  );

  useEffect(() => {
    const lines = draw(selected, { features: "selected", copies: "copy" });
    if (lines.length === 0) return;
    handle?.render();
    return () => {
      for (const { free } of lines) free();
      handle?.render();
    };
  }, [handle, draw, selected]);

  const dragged = useRef<MarkLine[]>([]);
  const preview = useCallback(
    (rings: FeatureRings | null) => {
      if (!rings && dragged.current.length === 0) return;
      for (const { free } of dragged.current) free();
      dragged.current = rings
        ? draw(rings, { features: "preview", copies: "previewCopy" })
        : [];
      handle?.render();
    },
    [handle, draw],
  );
  useEffect(() => () => preview(null), [preview]);
  return { preview };
}
