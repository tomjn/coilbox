/**
 * Opens the Compile page's 3D view with the whole map in it (issue #6700), and keeps it so
 * while the view changes size, as when the settings panel is opened. Once the author has
 * moved the view it is theirs, and this leaves it alone. The scene is made again for a new
 * colour of the sky or the water, and the view goes over to the new one as it was (issue
 * #7001). A map of another size starts anew.
 *
 * It also shows the whole map again, and looks from above, for the buttons on the view
 * (issue #7364). They are here because this and `useNewMapView` take a view that neither of
 * them put there as the author's own.
 */

import { useEffect, useRef, useState } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { seesAll } from "./fitView";
import {
  fitPlaces,
  groundPlaces,
  holdAbove,
  putView,
  sameSize,
  sameView,
  type View,
  viewOf,
} from "./mapView";

/** What looking from above goes back to. */
interface Before {
  view: View;
  maxDistance: number;
  /** The shape of the window then. */
  aspect: number;
  /** Whether the view was still following the window. */
  following: boolean;
}

export interface WholeMapView {
  /** Whether the view is held straight above the map. */
  above: boolean;
  toggleAbove: () => void;
  showWhole: () => void;
}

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
}): WholeMapView {
  // The view does not follow an edit of the ground.
  const ground = useRef(groundAt);
  ground.current = groundAt;
  const ready = groundAt !== null;
  const [above, setAbove] = useState(false);
  /** The view that the scene was made with, and where this moved it to. */
  const own = useRef<{
    handle: MapScene3D;
    first: View;
    maxDistance: number;
    maxPolarAngle: number;
    put: View;
    /** Set while the view is from above. */
    before: Before | null;
  } | null>(null);
  /** Fits the map again if the view is where this put it. */
  const follow = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!handle) return;
    const was = own.current;
    if (!was || !sameSize(was.handle, handle)) {
      const first = viewOf(handle);
      const { maxDistance, maxPolarAngle } = handle.controls;
      own.current = {
        ...{ handle, first, maxDistance, maxPolarAngle },
        ...{ put: first, before: null },
      };
      setAbove(false);
    } else if (was.handle !== handle) {
      handle.controls.maxDistance = was.handle.controls.maxDistance;
      if (was.before) holdAbove(handle, true, was.maxPolarAngle);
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
    follow.current = show;
    // The canvas is sized before this hears of it, and the camera with it.
    const observer = new ResizeObserver(show);
    observer.observe(renderer.domElement);
    return () => {
      follow.current = null;
      observer.disconnect();
    };
  }, [handle, ready, worldWidth, worldHeight]);

  /** Changes the author's own view. A preview that has moved it moves it again after. */
  const change = (
    to: (held: NonNullable<typeof own.current>, on: MapScene3D) => void,
  ) => {
    const held = own.current;
    if (!handle || held?.handle !== handle) return;
    const preview = handle.viewPreview;
    const lent = preview?.giveBack() ?? false;
    to(held, handle);
    if (lent) preview?.show();
    handle.render();
  };
  const showWhole = () =>
    change((held, on) => {
      held.put = viewOf(on);
      follow.current?.();
    });
  const toggleAbove = () =>
    change((held, on) => {
      const { camera, controls } = on;
      const { before } = held;
      holdAbove(on, !before, held.maxPolarAngle);
      setAbove(!before);
      if (before) {
        held.before = null;
        controls.maxDistance = before.maxDistance;
        putView(on, before.view);
        if (!before.following) return;
        held.put = viewOf(on);
        if (camera.aspect !== before.aspect) follow.current?.();
        return;
      }
      const view = viewOf(on);
      const following = sameView(view, held.put);
      held.before = {
        ...{ view, following },
        ...{ maxDistance: controls.maxDistance, aspect: camera.aspect },
      };
      putView(on, view);
      if (!following) return;
      held.put = viewOf(on);
      follow.current?.();
    });
  return { above, toggleAbove, showWhole };
}
