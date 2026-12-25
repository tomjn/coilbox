/**
 * The Measure tool's line on the 3D view (issue #6071): sampled along the
 * ground from the first point to the second, with a disc at each end. It
 * ignores depth, so a ridge in between does not hide it.
 */

import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { alongEdge, LIFT_ELMOS } from "./boxLayer";
import { markDisc, markLine, piecesOf } from "./markLine";

/** What the line is drawn under, so it can be found as one thing. */
export const MEASURE_ROOT_NAME = "map-measure";

const COLOR = 0xffffff;
const END_ELMOS = 40;

export function createMeasureLayer({
  handle,
  worldWidth,
  worldHeight,
  groundAt,
}: {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  groundAt: (pos: MapPoint) => number;
}) {
  const root = new THREE.Group();
  root.name = MEASURE_ROOT_NAME;
  // Built in elmos, so everything takes the scene's elmo scale.
  root.scale.setScalar(handle.scale);

  let owned: (() => void)[] = [];
  const clear = () => {
    root.clear();
    for (const free of owned) free();
    owned = [];
  };
  const place = (p: MapPoint) => {
    const at = worldToScene(p, worldWidth, worldHeight, 1);
    return new THREE.Vector3(at.x, groundAt(p) + LIFT_ELMOS, at.z);
  };

  return {
    /** Draw up to two points, and the line once there are both. */
    draw: (points: readonly MapPoint[]) => {
      // Nothing measured leaves the scene as it is.
      if (points.length === 0 && !root.parent) return;
      clear();
      handle.scene.add(root);
      const ends = markDisc(END_ELMOS, COLOR, 16);
      owned.push(ends.dispose);
      for (const point of points) {
        const disc = ends.make();
        disc.position.copy(place(point));
        root.add(disc);
      }
      const [from, to] = points;
      if (from && to) {
        const places = [...alongEdge(from, to), to].map((p) =>
          place(p).toArray(),
        );
        const line = markLine(handle, "measure", piecesOf(places), { elmo: 1 });
        root.add(line.object);
        owned.push(line.free);
      }
      handle.render();
    },
    dispose: () => {
      clear();
      root.removeFromParent();
    },
  };
}
