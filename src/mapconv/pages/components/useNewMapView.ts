/**
 * Keeps the whole of the new map in view on the Compile page's 3D view while its size is
 * typed (issue #6675). The view moves only when the size changes and part of the new map is
 * outside it. Once no other size is asked for, the author gets back the view they had, unless
 * they have moved it since.
 */

import { useEffect, useRef } from "react";
import { Vector3 } from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { fitView, seesAll } from "./fitView";
import { heightOnNew, newCorners, type SizeOutline } from "./useSizeOutline";

/** Places looked at along each side of the new map, so that its hills are in view too. */
const PLACES = 16;

/** Nearer than this, in scene units, two views are one. A render can move a camera by its
 *  rounding. */
const SAME = 1e-3;

interface View {
  position: Vector3;
  target: Vector3;
}

interface OwnView extends View {
  handle: MapScene3D;
  maxDistance: number;
  /** Where the view was last moved to. */
  put: View;
}

const viewOf = ({ camera, controls }: MapScene3D): View => ({
  position: camera.position.clone(),
  target: controls.target.clone(),
});

const same = (a: View, b: View) =>
  a.position.distanceTo(b.position) < SAME &&
  a.target.distanceTo(b.target) < SAME;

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
    // A new scene starts with a view of its own.
    if (own.current?.handle !== handle) own.current = null;
    if (!outline) {
      if (!cleared || !own.current) return;
      const { position, target, maxDistance, put } = own.current;
      own.current = null;
      controls.maxDistance = maxDistance;
      if (!same(viewOf(handle), put)) return;
      controls.target.copy(target);
      camera.position.copy(position);
      controls.update();
      handle.render();
      return;
    }
    if (worldWidth <= 0 || worldHeight <= 0) return;
    const size = { width: worldWidth, height: worldHeight };
    const heightAt = heightOnNew(outline, size, ground.current);
    const [from, , to] = newCorners(size, outline.added);
    const place = (across: number, down: number) => {
      const at = {
        x: from.x + (to.x - from.x) * across,
        z: from.z + (to.z - from.z) * down,
      };
      const { x, z } = worldToScene(at, worldWidth, worldHeight, scale);
      return new Vector3(x, heightAt(at) * scale, z);
    };
    const shares = Array.from({ length: PLACES + 1 }, (_, n) => n / PLACES);
    const points = shares.flatMap((down) =>
      shares.map((across) => place(across, down)),
    );
    if (seesAll(camera, points)) return;
    const was = own.current;
    const now = viewOf(handle);
    const maxDistance = was?.maxDistance ?? controls.maxDistance;
    const { position, target } = fitView(camera, points, place(0.5, 0.5));
    controls.maxDistance = Math.max(maxDistance, position.distanceTo(target));
    controls.target.copy(target);
    camera.position.copy(position);
    controls.update();
    handle.render();
    // One that the author has moved since is theirs from now on.
    const theirs = was && same(now, was.put) ? was : now;
    own.current = {
      ...{ handle, maxDistance, put: viewOf(handle) },
      ...{ position: theirs.position, target: theirs.target },
    };
  }, [handle, worldWidth, worldHeight, outline, cleared]);
}
