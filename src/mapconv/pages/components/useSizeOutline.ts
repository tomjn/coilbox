/**
 * The line round the map as it will be, on the Compile page's 3D view while a new size is
 * typed (issue #6656). There is no ground under it yet, so it is at the height that the new
 * ground will have.
 */

import { useEffect } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { Sides } from "../../bindings";
import type { MapPoint } from "../../mapDoc";
import { UNIT } from "../../resizeSides";
import { lineOver } from "./useTileLayer";

const COLOUR = 0xfacc15;

/** The corners of the larger map, from the north west clockwise, in elmos from the north
 *  west corner of the map as it is. */
export function newCorners(
  { width, height }: { width: number; height: number },
  added: Sides<number>,
): [MapPoint, MapPoint, MapPoint, MapPoint] {
  const west = -added.west * UNIT;
  const north = -added.north * UNIT;
  const east = width + added.east * UNIT;
  const south = height + added.south * UNIT;
  return [
    { x: west, z: north },
    { x: east, z: north },
    { x: east, z: south },
    { x: west, z: south },
  ];
}

export function useSizeOutline({
  handle,
  worldWidth,
  worldHeight,
  outline,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  outline: { added: Sides<number>; heights: Sides<number | null> } | null;
}): void {
  useEffect(() => {
    if (!handle || !outline || worldWidth <= 0 || worldHeight <= 0) return;
    const { added, heights } = outline;
    const { scale } = handle;
    const size = { width: worldWidth, height: worldHeight };
    // A corner is the west's or the east's, as the ground there is.
    const { west, east } = heights;
    const place = (at: MapPoint, height: number | null) => {
      const { x, z } = worldToScene(at, worldWidth, worldHeight, scale);
      return [x, (height ?? 0) * scale, z];
    };
    const corners = newCorners(size, added).map((corner, n) =>
      place(corner, n === 0 || n === 3 ? west : east),
    );
    const { line, free } = lineOver(
      handle,
      corners.flatMap((corner, n) => [...corner, ...corners[(n + 1) % 4]]),
      COLOUR,
    );
    handle.scene.add(line);
    handle.render();
    return () => {
      free();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, outline]);
}
