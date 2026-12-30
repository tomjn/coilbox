/**
 * A red line round each deck that tanks cannot reach, while the preview of Decks is open (issue
 * #7467).
 */

import { useEffect } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import type { Heights } from "../../playability";
import { heightOn } from "../../strokeHeights";
import { markLine } from "./markLine";

/** How far the line is above the ground, in elmos. */
const LIFT = 8;

export function useDeckMarks({
  handle,
  worldWidth,
  worldHeight,
  edges,
  heights,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  /** The line round each deck, as pieces of two places each. */
  edges: readonly (readonly MapPoint[])[];
  /** The ground of the preview, or null without one. */
  heights: Heights | null;
}): void {
  useEffect(() => {
    if (!handle || !heights || edges.length === 0) return;
    const positions = edges.flat().flatMap((at) => {
      const { x, z } = worldToScene(at, worldWidth, worldHeight, handle.scale);
      const height = heightOn(heights.words, heights, at) + LIFT;
      return [x, height * handle.scale, z];
    });
    const { object, free } = markLine(handle, "wrong", positions);
    object.name = "deck-marks";
    handle.scene.add(object);
    handle.render();
    return () => {
      free();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, edges, heights]);
}
