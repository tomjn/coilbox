/**
 * The copies of a map on the Compile page's 3D view, before they are made (issue #6675).
 * Each is the terrain drawn again at its new place, with the same mesh and the same
 * pictures. The ground of a gap has no picture yet, so it is grey. Where a copy lies against
 * the map with no gap, lines are drawn along the places where the ground steps.
 */

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { Extension } from "../../bindings";
import {
  type EdgeStep,
  type ExtendedCopy,
  edgeSteps,
  extended,
  extendedHeight,
  gapAreas,
} from "../../extendSides";
import type { MapPoint } from "../../mapDoc";
import { COPIES_NAME, WATER_NAME } from "../../minimapRender";
import { heightFit } from "../../tileFit";
import { markLine } from "./markLine";
import { groundGrid, type MapSides } from "./useSizeOutline";
import { alongGround } from "./useTileLayer";

const GAP_GROUND = 0x8c8c8c;
const NO_STEPS: EdgeStep[] = [];

/** How far a copy is from the terrain in elmos, and which way round it lies. */
export function copyPlace({ part, at }: ExtendedCopy, by: MapPoint) {
  const [a, b] = [at({ x: 0, z: 0 }), at({ x: 1, z: 1 })];
  return {
    x: part.x - by.x,
    z: part.z - by.z,
    turnX: b.x - a.x,
    turnZ: b.z - a.z,
  };
}

/** Draws the copies, and gives how many places along their edges do not fit. */
export function useExtendPreview({
  handle,
  worldWidth,
  worldHeight,
  extension,
  groundAt,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  extension: Extension | null;
  groundAt: ((at: MapPoint) => number) | null;
}): number {
  const steps = useMemo(() => {
    if (!extension || !groundAt || worldWidth <= 0 || worldHeight <= 0)
      return NO_STEPS;
    const size = { width: worldWidth, height: worldHeight };
    return edgeSteps(extension, size, groundAt).filter(
      ({ height }) => heightFit(height) !== "fits",
    );
  }, [extension, groundAt, worldWidth, worldHeight]);

  useEffect(() => {
    const terrain = handle?.terrain;
    if (!handle || !terrain || !extension || !groundAt) return;
    if (worldWidth <= 0 || worldHeight <= 0) return;
    const { scene, scale } = handle;
    const size: MapSides = { width: worldWidth, height: worldHeight };
    const { copies, resized } = extended(extension, size);
    const { by, to } = resized;
    const water = scene.getObjectByName(WATER_NAME);
    const root = new THREE.Group();
    root.name = COPIES_NAME;
    scene.add(root);
    const added: THREE.Object3D[] = [root];
    const frees: (() => void)[] = [];
    const put = (parent: THREE.Object3D, child: THREE.Object3D) => {
      parent.add(child);
      added.push(child);
    };
    const place = (at: MapPoint, height: number) => {
      const { x, z } = worldToScene(at, worldWidth, worldHeight, scale);
      return [x, height * scale, z];
    };
    const onGround = (at: MapPoint) =>
      place(at, extendedHeight(at, extension, size, groundAt));

    for (const copy of copies) {
      const { x, z, turnX, turnZ } = copyPlace(copy, by);
      const again = (mesh: THREE.Mesh) => {
        const other = new THREE.Mesh(mesh.geometry, mesh.material);
        other.position.set(x * scale, 0, z * scale);
        other.scale.set(turnX, 1, turnZ);
        // The material takes what this sets from the first mesh that is drawn.
        other.onBeforeRender = mesh.onBeforeRender;
        return other;
      };
      put(root, again(terrain));
      // At the same place in the copy, where the terrain is left out.
      if (handle.fineGrid?.mesh) put(root, again(handle.fineGrid.mesh));
      // Under the map's own water, so that they are shown and hidden together.
      if (water instanceof THREE.Mesh) put(water, again(water));
    }

    const ground = new THREE.MeshStandardMaterial({
      color: GAP_GROUND,
      roughness: 1,
      ...(terrain.material.clippingPlanes && {
        clippingPlanes: terrain.material.clippingPlanes,
      }),
    });
    frees.push(() => ground.dispose());
    for (const area of gapAreas(extension, size)) {
      const geometry = groundGrid(area, onGround);
      geometry.computeVertexNormals();
      frees.push(() => geometry.dispose());
      put(root, new THREE.Mesh(geometry, ground));
      if (water instanceof THREE.Mesh) {
        const level = groundGrid(area, (at) => place(at, 0));
        level.computeVertexNormals();
        frees.push(() => level.dispose());
        put(water, new THREE.Mesh(level, water.material));
      }
    }

    for (const [fit, mark] of [
      ["nearly", "nearly"],
      ["not", "poor"],
    ] as const) {
      const lines = steps.filter(({ height }) => heightFit(height) === fit);
      if (lines.length === 0) continue;
      const positions = lines.flatMap((line) => alongGround(line, onGround));
      const { object, free } = markLine(handle, mark, positions);
      frees.push(free);
      put(root, object);
    }

    const middle = worldToScene(
      { x: to.width / 2 - by.x, z: to.height / 2 - by.z },
      worldWidth,
      worldHeight,
      scale,
    );
    handle.cover?.({
      ...middle,
      width: to.width * scale,
      depth: to.height * scale,
    });
    handle.render();
    return () => {
      for (const child of added) child.removeFromParent();
      for (const free of frees) free();
      handle.cover?.(null);
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, extension, groundAt, steps]);

  return steps.length;
}
