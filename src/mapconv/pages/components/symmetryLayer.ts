/**
 * A map's axis of symmetry on the Compile page's 3D view (issue #6072).
 *
 * A mirror's axis is a dashed line over the ground, which follows the terrain
 * under it as the metal layer's rings do (`metalLayer.ts`). A half turn or a
 * quarter turn has no line, so it is a dashed ring at the map's centre. Both ignore
 * depth, so an axis behind a ridge can still be found.
 */

import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { axisOf, type Symmetry } from "../../symmetry";
import { markLine, piecesOf } from "./markLine";
import type { StartPos } from "./useStartPositionMarkers";

/** What the axis is drawn under, so it can be found as one thing. */
const ROOT_NAME = "map-symmetry-axis";

/** How far the axis sits above the ground, in elmos, as the metal markers do. */
const LIFT_ELMOS = 6;

/** Elmos between the points a line is sampled at, so it follows the relief. */
const SAMPLE_ELMOS = 32;

/** The centre mark's radius, as a fraction of the map's shorter side, so it can
 *  be seen when the whole map is framed. At a fixed size it was a few pixels
 *  across on an 8192 elmo map. */
const CENTRE_FRACTION = 1 / 40;
const RING_SEGMENTS = 48;

export interface SymmetryLayerDeps {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: StartPos) => number;
}

export interface SymmetryLayer {
  /** Draw this kind's axis, replacing what was drawn before. `none` draws
   *  nothing, which is how the layer is off. */
  draw: (symmetry: Symmetry) => void;
  dispose: () => void;
}

export function createSymmetryLayer(deps: SymmetryLayerDeps): SymmetryLayer {
  const { handle, worldWidth, worldHeight } = deps;
  const root = new THREE.Group();
  root.name = ROOT_NAME;
  // Built in elmos, so the whole axis takes the scene's elmo scale.
  root.scale.setScalar(handle.scale);
  handle.scene.add(root);

  let owned: (() => void)[] = [];
  const clear = () => {
    root.clear();
    for (const free of owned) free();
    owned = [];
  };

  /** A line through these points, in the root's elmos. */
  const line = (points: [number, number, number][]) => {
    const { object, free } = markLine(handle, "axis", piecesOf(points), {
      elmo: 1,
    });
    root.add(object);
    owned.push(free);
  };

  /** The root's own position for an engine one: elmos from the map's centre,
   *  which is the scene's origin (`worldToScene`). */
  const place = (x: number, z: number): [number, number, number] => [
    x - worldWidth / 2,
    deps.groundAt({ x, z }) + LIFT_ELMOS,
    z - worldHeight / 2,
  ];

  return {
    draw: (symmetry) => {
      clear();
      const axis = axisOf(symmetry, worldWidth, worldHeight);
      for (const [from, to] of axis.lines) {
        const length = Math.hypot(to.x - from.x, to.z - from.z);
        const steps = Math.max(1, Math.ceil(length / SAMPLE_ELMOS));
        const points = [];
        for (let i = 0; i <= steps; i++) {
          const k = i / steps;
          points.push(
            place(from.x + (to.x - from.x) * k, from.z + (to.z - from.z) * k),
          );
        }
        line(points);
      }
      if (axis.centre) {
        const radius = Math.min(worldWidth, worldHeight) * CENTRE_FRACTION;
        const ring = [];
        for (let i = 0; i <= RING_SEGMENTS; i++) {
          const angle = (i / RING_SEGMENTS) * Math.PI * 2;
          ring.push(
            place(
              axis.centre.x + Math.cos(angle) * radius,
              axis.centre.z + Math.sin(angle) * radius,
            ),
          );
        }
        line(ring);
      }
      handle.render();
    },
    dispose: () => {
      clear();
      root.removeFromParent();
    },
  };
}
