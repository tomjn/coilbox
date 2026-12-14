/**
 * The Compile page's start positions on its 3D preview, where they can be
 * dragged.
 *
 * Drawn with the scenario editor's start markers, so a start looks the same in
 * both places. A press on a marker takes the pointer from the camera, the
 * marker follows the ground under the pointer, and the new position goes to
 * the form when the pointer is let go. One write per drag, so the form's
 * history is the drop and not every step on the way.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { clampToMap, pointerNdc } from "@/placement/pointer";
import { sceneToWorld, worldToScene } from "@/placement/scene";
import {
  createStartsLayer,
  type StartsLayer,
} from "@/scenario/pages/components/startsLayer";

/** An engine position in elmos, from the map's north-west corner. */
export interface StartPos {
  x: number;
  z: number;
}

/** How high a dragged marker floats, in elmos, as the starts layer draws it. */
const LIFT_ELMOS = 6;

export function useStartPositionDrag(opts: {
  handle: MapScene3D | null;
  /** One slot per team. Null is a row without both coordinates, not drawn. */
  starts: (StartPos | null)[];
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  onMove: (team: number, pos: StartPos) => void;
}): void {
  const { handle, starts, worldWidth, worldHeight, groundAt } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new
  // listeners and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;

  const [layer, setLayer] = useState<StartsLayer | null>(null);
  useEffect(() => {
    if (!handle || worldWidth <= 0 || worldHeight <= 0) return;
    const built = createStartsLayer({
      handle,
      worldWidth,
      worldHeight,
      groundAt: (pos) => latest.current.groundAt?.(pos) ?? 0,
    });
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle, worldWidth, worldHeight]);

  // The teams each drawn marker stands for, in the order they were drawn.
  const drawnTeams = useRef<number[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the markers stand on has arrived
  useEffect(() => {
    if (!layer) return;
    const markers = starts.flatMap((pos, index) =>
      pos ? [{ index, pos, spawn: null }] : [],
    );
    drawnTeams.current = markers.map((m) => m.index);
    layer.draw(markers);
  }, [layer, starts, groundAt]);

  useEffect(() => {
    if (!handle || !layer) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let drag: { team: number; marker: THREE.Object3D; to: StartPos } | null =
      null;

    const aim = (event: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      const ndc = pointerNdc({ x: event.clientX, y: event.clientY }, rect);
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), handle.camera);
    };

    /** The marker under the pointer and the team it stands for. */
    const markerAt = (
      event: PointerEvent,
    ): { team: number; marker: THREE.Object3D } | null => {
      aim(event);
      const hit = raycaster.intersectObjects(layer.root.children, true)[0];
      if (!hit) return null;
      let marker: THREE.Object3D | null = hit.object;
      while (marker && marker.parent !== layer.root) marker = marker.parent;
      if (!marker) return null;
      const team = drawnTeams.current[layer.root.children.indexOf(marker)];
      return team === undefined ? null : { team, marker };
    };

    /** The map position under the pointer, on the relief rather than sea level. */
    const groundPoint = (event: PointerEvent): StartPos | null => {
      const { worldWidth: w, worldHeight: h } = latest.current;
      const ground = latest.current.groundAt ?? (() => 0);
      aim(event);
      const cross = (height: number): StartPos | null => {
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
        const at = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
        return at ? sceneToWorld(at, w, h, handle.scale) : null;
      };
      const flat = cross(0);
      if (!flat) return null;
      const relief = cross(ground(clampToMap(flat, w, h)) * handle.scale);
      return clampToMap(relief ?? flat, w, h);
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const under = markerAt(event);
      if (!under) return;
      // The camera orbits on this button, so it stands down for the drag.
      handle.controls.enabled = false;
      dom.setPointerCapture(event.pointerId);
      dom.style.cursor = "grabbing";
      const at = groundPoint(event);
      drag = { ...under, to: at ?? { x: 0, z: 0 } };
      event.preventDefault();
    };

    const onMove = (event: PointerEvent) => {
      if (!drag) {
        dom.style.cursor = markerAt(event) ? "grab" : "";
        return;
      }
      const at = groundPoint(event);
      if (!at) return;
      const { worldWidth: w, worldHeight: h } = latest.current;
      const ground = latest.current.groundAt ?? (() => 0);
      const scene = worldToScene(at, w, h, handle.scale);
      drag.marker.position.set(
        scene.x,
        (ground(at) + LIFT_ELMOS) * handle.scale,
        scene.z,
      );
      drag.to = at;
      handle.render();
    };

    const onUp = (event: PointerEvent) => {
      if (!drag) return;
      const { team, to } = drag;
      drag = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture(event.pointerId))
        dom.releasePointerCapture(event.pointerId);
      dom.style.cursor = "grab";
      latest.current.onMove(team, {
        x: Math.round(to.x),
        z: Math.round(to.z),
      });
    };

    // Capture, so a press on a marker is seen before the camera takes it.
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onUp);
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onUp);
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, layer]);
}
