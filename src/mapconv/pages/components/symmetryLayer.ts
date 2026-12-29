/**
 * A map's axis of symmetry on the Compile page's 3D view (issue #6072).
 *
 * A mirror's axis is a dashed line over the ground, which follows the terrain
 * under it as the metal layer's rings do (`metalLayer.ts`). A half turn or a
 * quarter turn has no line, so it is a dashed ring at the map's centre. A symmetry in a
 * ring (issue #7371) has a line on each side of every slice, and a number in each. A line at
 * any angle (issue #7372) can have a handle at each end to turn it by. All ignore depth, so
 * an axis behind a ridge can still be found.
 */

import * as THREE from "three";

import { labelPixelSize } from "@/lego/pages/components/labelSize";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { axisOf, isLine, type Symmetry, sliceMiddles } from "../../symmetry";
import { elmoLabel, hideLabel } from "./markLabel";
import { AXIS, markDisc, markLine, piecesOf } from "./markLine";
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

/** The radius of a handle, as a fraction of the map's shorter side for the same reason. */
const HANDLE_FRACTION = 1 / 80;

/** Between the numbers of two slices, in pixels. */
const NUMBER_GAP = 4;

/**
 * Whether a slice's number has room, for numbers `width` wide that would be `spacing` apart,
 * both in pixels. Where they would touch, only every second one is drawn, or every third
 * and so on. The first slice has the number 0 here.
 */
export function showsNumber(
  slice: number,
  sides: number,
  spacing: number,
  width: number,
): boolean {
  const step = Math.ceil((width + NUMBER_GAP) / spacing);
  // The last one drawn has to be clear of the first as well.
  return slice === 0 || (slice % step === 0 && slice + step <= sides);
}

/** Hides a slice's number while the numbers have no room. `spacing` is how far apart they
 *  are, in the units of the scene. */
function keepApart(
  sprite: THREE.Sprite,
  slice: number,
  sides: number,
  spacing: number,
) {
  const setSize = sprite.onBeforeRender;
  const [at, viewport] = [new THREE.Vector3(), new THREE.Vector4()];
  sprite.onBeforeRender = (...drawn) => {
    setSize.apply(sprite, drawn);
    const [renderer, , camera] = drawn;
    const { w: height } = renderer.getViewport(viewport);
    sprite.getWorldPosition(at).applyMatrix4(camera.matrixWorldInverse);
    const pixels = (camera.projectionMatrix.elements[5] * (height / 2)) / -at.z;
    // Seen from low down, the ground is flattened.
    const flattened = Math.abs(camera.matrixWorld.elements[9]);
    const { width } = labelPixelSize(sprite);
    if (showsNumber(slice, sides, spacing * pixels * flattened, width)) return;
    hideLabel(sprite);
  };
}

export interface SymmetryLayerDeps {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: StartPos) => number;
}

/** What a line is turned by, at one of its ends. */
export interface LineHandle {
  object: THREE.Object3D;
  at: MapPoint;
}

export interface SymmetryLayer {
  /** Draw this kind's axis, replacing what was drawn before. `none` draws
   *  nothing, which is how the layer is off. A line `turns` where it has handles. */
  draw: (symmetry: Symmetry, turns?: boolean) => void;
  /** Those that are drawn now. */
  handles: () => readonly LineHandle[];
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
  let handles: LineHandle[] = [];
  const clear = () => {
    root.clear();
    for (const free of owned) free();
    owned = [];
    handles = [];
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

  /** The number of each slice of a ring, counted from 1. */
  const numbers = (symmetry: Symmetry) => {
    const middles = sliceMiddles(symmetry, worldWidth, worldHeight);
    const nearest = Math.min(
      ...middles.map(({ x, z }) =>
        Math.hypot(x - worldWidth / 2, z - worldHeight / 2),
      ),
    );
    const spacing = 2 * nearest * Math.sin(Math.PI / middles.length);
    middles.forEach(({ x, z }, slice) => {
      const text = String(slice + 1);
      const { object, sprite, free } = elmoLabel(handle, "slice-number", text);
      sprite.center.set(0.5, 0.5);
      keepApart(sprite, slice, middles.length, spacing * handle.scale);
      object.position.set(...place(x, z));
      root.add(object);
      owned.push(free);
    });
  };

  const addHandles = (ends: readonly MapPoint[]) => {
    const radius = Math.min(worldWidth, worldHeight) * HANDLE_FRACTION;
    const { make, dispose } = markDisc(radius, AXIS, 24);
    owned.push(dispose);
    handles = ends.map((at) => {
      const object = make();
      object.name = "symmetry-handle";
      object.position.set(...place(at.x, at.z));
      root.add(object);
      return { object, at };
    });
  };

  return {
    handles: () => handles,
    draw: (symmetry, turns = false) => {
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
      numbers(symmetry);
      if (turns && isLine(symmetry)) addHandles(axis.lines.flat());
      handle.render();
    },
    dispose: () => {
      clear();
      root.removeFromParent();
    },
  };
}
