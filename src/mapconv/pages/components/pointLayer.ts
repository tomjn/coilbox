/**
 * The points of a map's overlays on the Compile page's 3D view (issue #7240):
 * the markers of `pointMarks.ts` in each overlay's colour, and the selected
 * point's value on a label. Only the selected overlay's discs can be picked.
 */

import * as THREE from "three";
import { labelPixelSize } from "@/lego/pages/components/labelSize";
import { label } from "@/lego/pages/components/weaponReachLayer";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint, PointOverlay } from "../../mapDoc";
import { kindOf } from "../../pointKinds";
import { ABOVE_MARKS } from "./markLine";
import { drawPointMarks } from "./pointMarks";

/** What the markers are drawn under, so they can be found as one thing. */
const ROOT_NAME = "map-overlay-points";

/** The ring round the selected point and its copies, in elmos. Outside the
 *  selected disc. */
const RING_ELMOS = 128;

/** Between the ring and the value's label, in pixels. */
const LABEL_GAP = 4;

/**
 * Where the middle of a label goes so that it is clear of what lies within
 * `reach` of the point `at`: over it, or under it with no room over it, and never
 * past the edge of the view. In pixels, from the middle of the view.
 */
export function labelPlace(
  at: { x: number; y: number },
  reach: number,
  label: { width: number; height: number },
  view: { width: number; height: number },
): { x: number; y: number } {
  const mostX = Math.max(0, (view.width - label.width) / 2);
  const mostY = Math.max(0, (view.height - label.height) / 2);
  const away = reach + LABEL_GAP + label.height / 2;
  const y =
    at.y + away > mostY && at.y - away >= -mostY ? at.y - away : at.y + away;
  return {
    x: THREE.MathUtils.clamp(at.x, -mostX, mostX),
    y: THREE.MathUtils.clamp(y, -mostY, mostY),
  };
}

/** Puts a label beside its point each time it is drawn. `reach` is in the units
 *  of the scene. */
function keepClear(sprite: THREE.Sprite, reach: number) {
  const setSize = sprite.onBeforeRender;
  const [at, viewport] = [new THREE.Vector3(), new THREE.Vector4()];
  sprite.onBeforeRender = (...drawn) => {
    setSize.apply(sprite, drawn);
    const [renderer, , camera] = drawn;
    const { z: width, w: height } = renderer.getViewport(viewport);
    sprite.getWorldPosition(at).applyMatrix4(camera.matrixWorldInverse);
    const depth = -at.z;
    const across = camera.projectionMatrix.elements[5] * (height / 2);
    at.applyMatrix4(camera.projectionMatrix);
    // A label goes out of view with its point.
    const inView = Math.abs(at.x) <= 1 && Math.abs(at.y) <= 1;
    const size = labelPixelSize(sprite);
    const point = { x: (at.x * width) / 2, y: (at.y * height) / 2 };
    const place = inView
      ? labelPlace(point, (reach * across) / depth, size, { width, height })
      : point;
    sprite.center.set(
      0.5 - (place.x - point.x) / size.width,
      0.5 - (place.y - point.y) / size.height,
    );
  };
}

export interface PointLayerDeps {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: MapPoint) => number;
}

export interface PointLayer {
  /**
   * Draw the points of `overlays`, replacing whatever was drawn before. `active`
   * is the index of the overlay whose points can be picked, `selected` that of
   * its highlighted point, and `copies` those of the point's mirrored copies.
   */
  draw: (
    overlays: PointOverlay[],
    active?: number | null,
    selected?: number | null,
    copies?: readonly number[],
  ) => void;
  /** One disc for each point of the active overlay, in their order. */
  discs: () => THREE.Object3D[];
  dispose: () => void;
}

export function createPointLayer(deps: PointLayerDeps): PointLayer {
  const { handle } = deps;
  const root = new THREE.Group();
  root.name = ROOT_NAME;
  handle.scene.add(root);

  let owned: (() => void)[] = [];
  let discs: THREE.Object3D[] = [];
  const clear = () => {
    root.clear();
    for (const free of owned) free();
    owned = [];
    discs = [];
  };

  const addLabel = (on: THREE.Object3D, value: number) => {
    const sprite = label(String(value), "#ffffff");
    sprite.name = "point-value";
    sprite.userData.text = String(value);
    sprite.renderOrder = ABOVE_MARKS;
    keepClear(sprite, RING_ELMOS * handle.scale);
    // The marker is in elmos, and the label's size is not.
    const unscaled = new THREE.Group();
    unscaled.scale.setScalar(1 / handle.scale);
    unscaled.add(sprite);
    on.add(unscaled);
    owned.push(
      () => sprite.material.map?.dispose(),
      () => sprite.material.dispose(),
    );
  };

  return {
    draw: (overlays, active = null, selected = null, copies = []) => {
      clear();
      for (const [i, overlay] of overlays.entries()) {
        const on = i === active;
        const withModel = new Set(
          overlay.points.flatMap((point, n) =>
            kindOf(overlay, point)?.feature ? [n] : [],
          ),
        );
        const drawn = drawPointMarks({
          handle,
          root,
          points: overlay.points,
          worldWidth: deps.worldWidth,
          worldHeight: deps.worldHeight,
          groundAt: deps.groundAt,
          colour: overlay.color,
          selectedColour: overlay.color,
          ringRadius: RING_ELMOS,
          withModel,
          plainRings: false,
          selected: on ? selected : null,
          copies: on ? copies : [],
        });
        owned.push(drawn.free);
        if (!on) continue;
        discs = drawn.discs;
        if (selected === null) continue;
        // In the marker's group, so that it goes with the disc in a drag.
        const marker = discs[selected]?.parent;
        const value = overlay.points[selected]?.value;
        if (marker && value !== undefined) addLabel(marker, value);
      }
      handle.render();
    },
    discs: () => discs,
    dispose: () => {
      clear();
      root.removeFromParent();
    },
  };
}
