/**
 * The text beside a marker on the Compile page's 3D view, such as the value of a point
 * (issue #7240) and the amount of a metal spot (issue #7365). It keeps one size on screen,
 * stays clear of its marker, and does not lie on another label of the same set.
 */

import * as THREE from "three";
import { labelPixelSize } from "@/lego/pages/components/labelSize";
import { label } from "@/lego/pages/components/weaponReachLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { ABOVE_MARKS } from "./markLine";

/** Between a label and its marker or another label, in pixels. */
const LABEL_GAP = 4;

interface Place {
  x: number;
  y: number;
}

/** Something on the view, by its middle. In pixels, from the middle of the view. */
interface Box extends Place {
  width: number;
  height: number;
}

const apart = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) >= (a.width + b.width + LABEL_GAP) / 2 ||
  Math.abs(a.y - b.y) >= (a.height + b.height + LABEL_GAP) / 2;

/**
 * Where the middle of a label goes so that it is clear of what lies within
 * `reach` of the point `at`: over it, or else under it, beside it or one row
 * further away, and never past the edge of the view. It stays off `labels`, and
 * off `marks` where it can. Null when there is no room. In pixels, from the
 * middle of the view.
 */
export function labelPlace(
  at: Place,
  reach: number,
  label: { width: number; height: number },
  view: { width: number; height: number },
  labels: readonly Box[] = [],
  marks: readonly Box[] = [],
): Place | null {
  const mostX = Math.max(0, (view.width - label.width) / 2);
  const mostY = Math.max(0, (view.height - label.height) / 2);
  const x = THREE.MathUtils.clamp(at.x, -mostX, mostX);
  const y = THREE.MathUtils.clamp(at.y, -mostY, mostY);
  const away = reach + LABEL_GAP + label.height / 2;
  const aside = reach + LABEL_GAP + label.width / 2;
  const row = label.height + LABEL_GAP;
  const places = [
    { x, y: at.y + away },
    { x, y: at.y - away },
    { x: at.x + aside, y },
    { x: at.x - aside, y },
    { x, y: at.y + away + row },
    { x, y: at.y - away - row },
  ].filter((to) => Math.abs(to.x) <= mostX && Math.abs(to.y) <= mostY);
  // The marker fills the view, so the label goes on it.
  if (places.length === 0) places.push({ x, y: mostY });
  const clearOf = (boxes: readonly Box[]) => (to: Place) =>
    boxes.every((box) => apart({ ...label, ...to }, box));
  return (
    places.find(clearOf([...labels, ...marks])) ??
    places.find(clearOf(labels)) ??
    null
  );
}

/** A label to be put in a group that is in elmos, which its size is not. */
export function elmoLabel(handle: MapScene3D, name: string, text: string) {
  const sprite = label(text, "#ffffff");
  sprite.name = name;
  sprite.userData.text = text;
  sprite.renderOrder = ABOVE_MARKS;
  const object = new THREE.Group();
  object.scale.setScalar(1 / handle.scale);
  object.add(sprite);
  const free = () => {
    object.removeFromParent();
    sprite.material.map?.dispose();
    sprite.material.dispose();
  };
  return { object, sprite, free };
}

/** Takes a label off the view until it is next drawn. */
export function hideLabel(sprite: THREE.Sprite) {
  sprite.scale.set(0, 0, 1);
  sprite.updateMatrixWorld(true);
}

export interface MarkLabel {
  /** The marker it goes with, a group in elmos. */
  on: THREE.Object3D;
  text: string;
  /** How far the label stays from the middle of the marker, in elmos. */
  reach: number;
}

export interface MarkLabels {
  /** Show these and no others. With no room for all, the first ones are drawn. */
  set: (wanted: readonly MarkLabel[]) => void;
}

/** The labels of a layer. Each sprite is called `name`. */
export function createMarkLabels(handle: MapScene3D, name: string): MarkLabels {
  type Shown = MarkLabel & {
    sprite: THREE.Sprite;
    size: { width: number; height: number };
    free: () => void;
  };
  let shown: Shown[] = [];

  /** From the middle of the marker to the label's, in pixels, or null for a label
   *  that is not drawn. Every label works out all of them, as three.js may leave
   *  any one out. */
  const offsetOf = (
    wanted: Shown,
    camera: THREE.Camera,
    { z: width, w: height }: THREE.Vector4,
  ): Place | null => {
    const across = camera.projectionMatrix.elements[5] * (height / 2);
    const inView = shown.flatMap((one) => {
      const at = one.on.getWorldPosition(new THREE.Vector3());
      const depth = -at.applyMatrix4(camera.matrixWorldInverse).z;
      at.applyMatrix4(camera.projectionMatrix);
      // A label goes out of view with its marker.
      if (depth <= 0 || Math.abs(at.x) > 1 || Math.abs(at.y) > 1) return [];
      const reach = (one.reach * handle.scale * across) / depth;
      const middle = { x: (at.x * width) / 2, y: (at.y * height) / 2 };
      return [{ one, reach, middle }];
    });
    const labels: Box[] = [];
    for (const { one, reach, middle } of inView) {
      const marks = inView
        .filter((other) => other.one !== one)
        .map((other) => ({
          ...other.middle,
          width: 2 * other.reach,
          height: 2 * other.reach,
        }));
      const view = { width, height };
      const to = labelPlace(middle, reach, one.size, view, labels, marks);
      if (one === wanted)
        return to && { x: to.x - middle.x, y: to.y - middle.y };
      if (to) labels.push({ ...one.size, ...to });
    }
    return null;
  };

  const make = (wanted: MarkLabel): Shown => {
    const { object, sprite, free } = elmoLabel(handle, name, wanted.text);
    const size = labelPixelSize(sprite);
    const made = { ...wanted, sprite, size, free };
    const setSize = sprite.onBeforeRender;
    const viewport = new THREE.Vector4();
    sprite.onBeforeRender = (...drawn) => {
      setSize.apply(sprite, drawn);
      const [renderer, , camera] = drawn;
      const offset = offsetOf(made, camera, renderer.getViewport(viewport));
      if (!offset) return hideLabel(sprite);
      sprite.center.set(
        0.5 - offset.x / size.width,
        0.5 - offset.y / size.height,
      );
    };
    wanted.on.add(object);
    return made;
  };

  return {
    set: (wanted) => {
      const before = shown;
      shown = wanted.map(
        (one) =>
          before.find(
            ({ on, text, reach }) =>
              on === one.on && text === one.text && reach === one.reach,
          ) ?? make(one),
      );
      for (const old of before) if (!shown.includes(old)) old.free();
    },
  };
}
