/**
 * The points of a map's overlays on the Compile page's 3D view (issue #7240):
 * the markers of `pointMarks.ts` in each overlay's colour, and the selected
 * point's value on a label. Only the selected overlay's discs can be picked.
 */

import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { labelTexture } from "@/scenario/pages/components/startsLayer";
import type { MapPoint, PointOverlay } from "../../mapDoc";
import { kindOf } from "../../pointKinds";
import { drawPointMarks } from "./pointMarks";

/** What the markers are drawn under, so they can be found as one thing. */
const ROOT_NAME = "map-overlay-points";

/** The ring round the selected point and its copies, in elmos. Outside the
 *  selected disc. */
const RING_ELMOS = 128;

/** How tall the value's label is, and how high above the ground, in elmos. */
const LABEL_ELMOS = 160;
const LABEL_HEIGHT = 220;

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

  const label = (on: THREE.Object3D, value: number) => {
    const { texture, aspect } = labelTexture(String(value), "#ffffff");
    const material = new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      transparent: true,
    });
    const sprite = new THREE.Sprite(material);
    sprite.name = "point-value";
    sprite.userData.text = String(value);
    sprite.scale.set(LABEL_ELMOS * aspect, LABEL_ELMOS, 1);
    sprite.position.y = LABEL_HEIGHT;
    sprite.renderOrder = 4;
    on.add(sprite);
    owned.push(
      () => texture.dispose(),
      () => material.dispose(),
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
        if (marker && value !== undefined) label(marker, value);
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
