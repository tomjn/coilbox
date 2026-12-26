/**
 * Keeps the whole of the new map in view on the Compile page's 3D view while its size is
 * typed (issue #6675). The view moves only when the size changes and part of the new map is
 * outside it. Once no other size is asked for, the author gets back the view they had, unless
 * they have moved it since.
 */

import { useEffect, useRef } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { seesAll } from "./fitView";
import {
  fitPlaces,
  groundPlaces,
  putView,
  sameSize,
  sameView,
  type View,
  viewOf,
} from "./mapView";
import { heightOnNew, newCorners, type SizeOutline } from "./useSizeOutline";

interface OwnView extends View {
  handle: MapScene3D;
  maxDistance: number;
  /** Where the view was last moved to. */
  put: View;
}

export function useNewMapView({
  handle,
  worldWidth,
  worldHeight,
  outline,
  cleared,
  groundAt,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  outline: SizeOutline | null;
  /** Whether no other size is asked for. */
  cleared: boolean;
  groundAt: ((at: MapPoint) => number) | null;
}): void {
  const own = useRef<OwnView | null>(null);
  // The view does not follow an edit of the ground.
  const ground = useRef(groundAt);
  ground.current = groundAt;
  useEffect(() => {
    if (!handle) return;
    const { camera, controls, scale } = handle;
    // A new scene of the same map has the view of the one before (`useWholeMapView`).
    if (own.current && sameSize(own.current.handle, handle))
      own.current.handle = handle;
    else own.current = null;
    if (!outline) {
      if (!cleared || !own.current) return;
      const { position, target, maxDistance, put } = own.current;
      own.current = null;
      controls.maxDistance = maxDistance;
      if (!sameView(viewOf(handle), put)) return;
      putView(handle, { position, target });
      handle.render();
      return;
    }
    if (worldWidth <= 0 || worldHeight <= 0) return;
    const size = { width: worldWidth, height: worldHeight };
    const heightAt = heightOnNew(outline, size, ground.current);
    const [from, , to] = newCorners(size, outline.added);
    const places = groundPlaces(from, to, size, scale, heightAt);
    if (seesAll(camera, places.points)) return;
    const was = own.current;
    const now = viewOf(handle);
    const maxDistance = was?.maxDistance ?? controls.maxDistance;
    fitPlaces(handle, places, maxDistance);
    handle.render();
    // One that the author has moved since is theirs from now on.
    const theirs = was && sameView(now, was.put) ? was : now;
    own.current = {
      ...{ handle, maxDistance, put: viewOf(handle) },
      ...{ position: theirs.position, target: theirs.target },
    };
  }, [handle, worldWidth, worldHeight, outline, cleared]);
}
