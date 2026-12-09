/**
 * The handle that turns what is selected to any angle (issue #5844).
 *
 * A ring on the ground round the selection, with a spoke from its middle to a
 * knob on the rim that points the way the selection faces. Dragging the knob or
 * the ring round the middle turns the selection about it, and Shift snaps the
 * way it ends up facing to whole steps. The document is written once, when the
 * drag ends, the same as any other drag on the map: until then the drawn models
 * are turned and moved directly and the next draw of the units puts them right.
 *
 * Kept free of what is turned. The surface says where the middle is, which way
 * the knob points, and how each drawn object turns: to any angle, to the
 * nearest quarter, or not at all. So a unit with a heading of its own (issue
 * #5845) is a change to what the surface passes in, not to this.
 *
 * The angle a drag makes is `dragAngle` in `heading.ts`, which is tested. This
 * is the three.js half, which cannot be tested without a GPU.
 */

import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import {
  dragAngle,
  QUARTER_TURN,
  quarterSteps,
  turnedBy,
} from "@/lib/scenarioEditing/heading";
import type { Point } from "./geometry";
import { sceneToWorld, worldToScene } from "./scene";
import type { UnitsLayer } from "./unitsLayer";
import type { OverlayGesture, OverlayLayer } from "./useMapEditing";

/** The key the ring and its knob carry, which nothing else on the map uses. */
export const TURN_HANDLE_KEY = "turn-handle";

/** How a drawn object turns when the selection it is in turns. */
export type TurnWay = "free" | "quarter" | "none";

/** What the handle turns, and about where. */
export interface TurnTarget {
  /** The point everything turns about, in elmos. */
  pivot: Point;
  /** Which way the knob points before any drag, in radians. */
  heading: number;
  /** Every drawn object the turn carries, by placement key. */
  members: { key: string; way: TurnWay }[];
}

export interface TurnHandleLayer extends OverlayLayer {
  /** Draw the handle round a target, or take it away for null. */
  show: (target: TurnTarget | null) => void;
  dispose: () => void;
}

export interface TurnHandleDeps {
  handle: MapScene3D;
  units: UnitsLayer;
  worldWidth: number;
  worldHeight: number;
  groundAt: (pos: Point) => number;
}

/** The handle's colour: the selection plate's, so it reads as part of what is
 *  selected. */
const HANDLE_COLOR = 0x7dd3fc;

/** How far the ring stands out past the furthest model it turns, as a fraction
 *  of that distance. A choice of look: far enough to be clear of the models. */
const RING_MARGIN = 1.25;

/** The smallest ring drawn, as a radius in elmos. A choice of look, so a ring
 *  round one small rock is still big enough to take hold of. */
const MIN_RING_ELMOS = 48;

/** The ring's width and the knob's radius, as fractions of the ring's radius.
 *  A choice of look. */
const RING_WIDTH = 0.06;
const KNOB_SIZE = 0.12;

export function createTurnHandleLayer(deps: TurnHandleDeps): TurnHandleLayer {
  const { handle, units } = deps;
  const root = new THREE.Group();
  root.visible = false;
  handle.scene.add(root);

  const material = new THREE.MeshBasicMaterial({
    color: HANDLE_COLOR,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
  });
  const lineMaterial = new THREE.LineBasicMaterial({
    color: HANDLE_COLOR,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
  });

  // The spoke and the knob turn together, so they hang off one group whose
  // turn is the knob's heading.
  const spin = new THREE.Group();
  root.add(spin);
  let geometries: THREE.BufferGeometry[] = [];

  let target: TurnTarget | null = null;
  /** Where each carried object stood when the drag began, so every move of the
   *  drag is measured from there rather than from the move before it. */
  let held: Map<
    string,
    { object: THREE.Object3D; at: Point; y: number; yaw: number; way: TurnWay }
  > | null = null;
  let heldFrom: Point | null = null;

  const scenePoint = (pos: Point) =>
    worldToScene(pos, deps.worldWidth, deps.worldHeight, handle.scale);

  /** The ring's radius in scene units: past the furthest corner of anything
   *  it turns, measured from the pivot. */
  const radiusFor = (on: TurnTarget): number => {
    const middle = scenePoint(on.pivot);
    let far = 0;
    for (const member of on.members) {
      const object = units.objects.get(member.key);
      if (!object) continue;
      const box = new THREE.Box3().setFromObject(object);
      if (box.isEmpty()) continue;
      for (const x of [box.min.x, box.max.x]) {
        for (const z of [box.min.z, box.max.z]) {
          far = Math.max(far, Math.hypot(x - middle.x, z - middle.z));
        }
      }
    }
    return Math.max(far * RING_MARGIN, MIN_RING_ELMOS * handle.scale);
  };

  const build = () => {
    root.clear();
    spin.clear();
    root.add(spin);
    for (const spent of geometries) spent.dispose();
    geometries = [];
    if (!target) {
      root.visible = false;
      handle.render();
      return;
    }
    const radius = radiusFor(target);
    const width = radius * RING_WIDTH;

    const ringGeometry = new THREE.RingGeometry(radius - width, radius, 96);
    ringGeometry.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeometry, material);
    ring.renderOrder = 5;
    ring.userData = { placementKey: TURN_HANDLE_KEY };
    root.add(ring);

    const knobGeometry = new THREE.SphereGeometry(radius * KNOB_SIZE, 16, 12);
    const knob = new THREE.Mesh(knobGeometry, material);
    knob.position.set(0, 0, radius);
    knob.renderOrder = 6;
    knob.userData = { placementKey: TURN_HANDLE_KEY };
    spin.add(knob);

    const spokeGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, radius - width),
    ]);
    const spoke = new THREE.Line(spokeGeometry, lineMaterial);
    spoke.renderOrder = 5;
    spin.add(spoke);

    geometries = [ringGeometry, knobGeometry, spokeGeometry];
    const at = scenePoint(target.pivot);
    // A hair over the ground, so the ring is not fighting the ground it lies
    // on where depth matters at all.
    root.position.set(
      at.x,
      (deps.groundAt(target.pivot) + 1) * handle.scale,
      at.z,
    );
    spin.rotation.y = target.heading;
    root.visible = true;
    handle.render();
  };

  /** Turn the carried objects and the knob `angle` from where they began. */
  const turnTo = (angle: number) => {
    if (!target || !held) return;
    const pivot = target.pivot;
    for (const one of held.values()) {
      const to = turnedBy(one.at, pivot, angle);
      const scene = scenePoint(to);
      one.object.position.set(
        scene.x,
        angle === 0 ? one.y : deps.groundAt(to) * handle.scale,
        scene.z,
      );
      const turn =
        one.way === "free"
          ? angle
          : one.way === "quarter"
            ? quarterSteps(angle) * QUARTER_TURN
            : 0;
      one.object.rotation.y = one.yaw + turn;
    }
    spin.rotation.y = target.heading + angle;
    handle.render();
  };

  /** Note where everything the drag carries stands as it begins. */
  const takeHold = (from: Point) => {
    if (!target) return;
    heldFrom = from;
    held = new Map();
    for (const member of target.members) {
      const object = units.objects.get(member.key);
      if (!object) continue;
      held.set(member.key, {
        object,
        at: sceneToWorld(
          { x: object.position.x, z: object.position.z },
          deps.worldWidth,
          deps.worldHeight,
          handle.scale,
        ),
        y: object.position.y,
        yaw: object.rotation.y,
        way: member.way,
      });
    }
  };

  // The units are redrawn after a turn lands, and the ring is sized to them, so
  // it is sized again once they are there.
  const unwatch = units.onDrawn(() => {
    held = null;
    heldFrom = null;
    build();
  });

  return {
    root,
    has: (key) => key === TURN_HANDLE_KEY,
    grabbable: () => true,
    keepsSelection: () => true,
    drag: (_key, delta, gesture?: OverlayGesture) => {
      if (!target || !gesture) return;
      const from = gesture.from;
      if (!held || heldFrom?.x !== from.x || heldFrom?.z !== from.z)
        takeHold(from);
      const to = { x: from.x + delta.x, z: from.z + delta.z };
      turnTo(dragAngle(target.pivot, from, to, target.heading, gesture.shift));
    },
    show: (next) => {
      target = next;
      held = null;
      heldFrom = null;
      build();
    },
    dispose: () => {
      unwatch();
      root.clear();
      for (const spent of geometries) spent.dispose();
      geometries = [];
      material.dispose();
      lineMaterial.dispose();
      root.removeFromParent();
    },
  };
}
