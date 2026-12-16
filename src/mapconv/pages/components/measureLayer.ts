/**
 * The Measure tool's line on the 3D view (issue #6071): sampled along the
 * ground from the first point to the second, with a disc at each end. It
 * ignores depth, so a ridge in between does not hide it.
 */

import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { alongEdge, LIFT_ELMOS } from "./boxLayer";

/** What the line is drawn under, so it can be found as one thing. */
export const MEASURE_ROOT_NAME = "map-measure";

const COLOR = 0xffffff;
const LINE_WIDTH = 2;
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

  let owned: { dispose: () => void }[] = [];
  const clear = () => {
    root.clear();
    for (const spent of owned) spent.dispose();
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
      for (const point of points) {
        const geometry = new THREE.CircleGeometry(END_ELMOS, 16);
        geometry.rotateX(-Math.PI / 2);
        const material = new THREE.MeshBasicMaterial({
          color: COLOR,
          side: THREE.DoubleSide,
          depthTest: false,
        });
        const disc = new THREE.Mesh(geometry, material);
        disc.position.copy(place(point));
        disc.renderOrder = 4;
        root.add(disc);
        owned.push(geometry, material);
      }
      const [from, to] = points;
      if (from && to) {
        const geometry = new LineGeometry();
        geometry.setPositions(
          [...alongEdge(from, to), to].flatMap((p) => place(p).toArray()),
        );
        const material = new LineMaterial({
          color: COLOR,
          linewidth: LINE_WIDTH,
          depthTest: false,
        });
        handle.renderer.getSize(material.resolution);
        const line = new Line2(geometry, material);
        line.renderOrder = 3;
        root.add(line);
        owned.push(geometry, material);
      }
      handle.render();
    },
    dispose: () => {
      clear();
      root.removeFromParent();
    },
  };
}
