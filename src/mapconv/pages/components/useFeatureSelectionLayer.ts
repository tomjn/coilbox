/**
 * A ring on the ground round each selected feature on the Compile page's 3D
 * preview, while the Features tool is on (issue #6081). All the rings are one
 * line object, so selecting a whole forest is one draw call. `preview` slides
 * them over the ground while a drag is under way, so the author sees where the
 * selection will land before it is saved.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";

/** A ring's radius in elmos: wider than a tree's crown, so it reads on a forest. */
const RING_ELMOS = 20;
const RING_SEGMENTS = 20;
/** How far a ring sits above the ground, in elmos. */
const LIFT_ELMOS = 6;
const RING_WIDTH = 2;
const RING_COLOR = 0xffffff;

export interface FeatureSelectionLayer {
  /** Slide the rings by this many elmos, or put them back with null. */
  preview: (by: MapPoint | null) => void;
}

export function useFeatureSelectionLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** Where each selected feature stands. */
  selected: MapPoint[];
}): FeatureSelectionLayer {
  const { handle, worldWidth, worldHeight, groundAt, selected } = opts;
  const group = useRef<THREE.Group | null>(null);
  const [root, setRoot] = useState<THREE.Group | null>(null);

  useEffect(() => {
    if (!handle) return;
    const built = new THREE.Group();
    built.name = "map-feature-selection";
    handle.scene.add(built);
    group.current = built;
    setRoot(built);
    return () => {
      built.removeFromParent();
      group.current = null;
      setRoot(null);
      handle.render();
    };
  }, [handle]);

  useEffect(() => {
    if (!handle || !root || worldWidth <= 0 || worldHeight <= 0) return;
    root.position.set(0, 0, 0);
    if (selected.length === 0) {
      handle.render();
      return;
    }
    const positions: number[] = [];
    for (const feature of selected) {
      const at = worldToScene(feature, worldWidth, worldHeight, handle.scale);
      const y = ((groundAt?.(feature) ?? 0) + LIFT_ELMOS) * handle.scale;
      const radius = RING_ELMOS * handle.scale;
      for (let i = 0; i < RING_SEGMENTS; i++) {
        for (const k of [i, i + 1]) {
          const angle = (k / RING_SEGMENTS) * Math.PI * 2;
          positions.push(
            at.x + Math.cos(angle) * radius,
            y,
            at.z + Math.sin(angle) * radius,
          );
        }
      }
    }
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    const material = new LineMaterial({
      color: RING_COLOR,
      linewidth: RING_WIDTH,
      depthTest: false,
    });
    const viewport = new THREE.Vector2();
    handle.renderer.getSize(viewport);
    material.resolution.copy(viewport);
    const rings = new LineSegments2(geometry, material);
    rings.renderOrder = 4;
    // The rings cover the whole map, so the bounds are not worth working out.
    rings.frustumCulled = false;
    root.add(rings);
    handle.render();
    return () => {
      rings.removeFromParent();
      geometry.dispose();
      material.dispose();
    };
  }, [handle, root, worldWidth, worldHeight, groundAt, selected]);

  const preview = useCallback(
    (by: MapPoint | null) => {
      const target = group.current;
      if (!target || !handle) return;
      target.position.set(
        (by?.x ?? 0) * handle.scale,
        0,
        (by?.z ?? 0) * handle.scale,
      );
      handle.render();
    },
    [handle],
  );
  return { preview };
}
