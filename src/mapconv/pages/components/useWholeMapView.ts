/**
 * Opens the Compile page's 3D view with the whole map in it (issue #6700), and keeps it so
 * while the view changes size, as when the settings panel is opened. Once the author has
 * moved the view it is theirs, and this leaves it alone. The scene is made again for a new
 * colour of the sky or the water, and the view goes over to the new one as it was (issue
 * #7001). A map of another size starts anew.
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

export function useWholeMapView({
  handle,
  worldWidth,
  worldHeight,
  groundAt,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((at: MapPoint) => number) | null;
}): void {
  // The view does not follow an edit of the ground.
  const ground = useRef(groundAt);
  ground.current = groundAt;
  const ready = groundAt !== null;
  /** The view that the scene was made with, and where this moved it to. */
  const own = useRef<{
    handle: MapScene3D;
    first: View;
    maxDistance: number;
    put: View;
  } | null>(null);
  useEffect(() => {
    if (!handle) return;
    const was = own.current;
    if (!was || !sameSize(was.handle, handle)) {
      const first = viewOf(handle);
      const { maxDistance } = handle.controls;
      own.current = { handle, first, maxDistance, put: first };
    } else if (was.handle !== handle) {
      handle.controls.maxDistance = was.handle.controls.maxDistance;
      putView(handle, viewOf(was.handle));
      own.current = { ...was, handle };
    }
    const held = own.current;
    if (!held || !ready || worldWidth <= 0 || worldHeight <= 0) return;
    const { camera, controls, renderer, scale } = handle;
    const size = { width: worldWidth, height: worldHeight };
    const show = () => {
      if (!sameView(viewOf(handle), held.put)) return;
      const places = groundPlaces(
        { x: 0, z: 0 },
        { x: worldWidth, z: worldHeight },
        size,
        scale,
        (at) => ground.current?.(at) ?? 0,
      );
      controls.maxDistance = held.maxDistance;
      putView(handle, held.first);
      if (!seesAll(camera, places.points))
        fitPlaces(handle, places, held.maxDistance);
      handle.render();
      held.put = viewOf(handle);
    };
    show();
    // The canvas is sized before this hears of it, and the camera with it.
    const observer = new ResizeObserver(show);
    observer.observe(renderer.domElement);
    return () => observer.disconnect();
  }, [handle, ready, worldWidth, worldHeight]);
}
