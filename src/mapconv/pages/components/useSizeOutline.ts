/**
 * What a new map size does, on the Compile page's 3D view while it is typed (issue #6656):
 * a line round the map as it will be, and red over the ground that is cut off. Where there
 * is no ground yet, the line is at the height that the new ground will have.
 */

import { useEffect } from "react";
import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { Extension, Sides } from "../../bindings";
import { extendedHeight } from "../../extendSides";
import type { MapPoint } from "../../mapDoc";
import { eachSide, UNIT } from "../../resizeSides";
import { lineOver } from "./useTileLayer";

const COLOUR = 0xfacc15;
const GONE = 0xef4444;
const GONE_OPACITY = 0.45;
/** Elmos between the places where the line and the red take the height of the ground. */
const STEP = 32;
/** The most of those along a side of the red, which is coarser on a large map. */
const MOST_STEPS = 256;
/** How far over the ground the red is, in elmos, so that the ground does not show through. */
const LIFT = 6;

export interface MapSides {
  width: number;
  height: number;
}

/** The corners of the new map, from the north west clockwise, in elmos from the north west
 *  corner of the map as it is. */
export function newCorners(
  { width, height }: MapSides,
  added: Sides<number>,
): [MapPoint, MapPoint, MapPoint, MapPoint] {
  const west = -added.west * UNIT;
  const north = -added.north * UNIT;
  const east = width + added.east * UNIT;
  const south = height + added.south * UNIT;
  return [
    { x: west, z: north },
    { x: east, z: north },
    { x: east, z: south },
    { x: west, z: south },
  ];
}

/** The parts of the map that are cut off, none over another. */
export function goneAreas(
  { width, height }: MapSides,
  added: Sides<number>,
): (MapPoint & MapSides)[] {
  const cut = eachSide((side) => Math.max(-added[side], 0) * UNIT);
  const middle = { x: cut.west, width: width - cut.west - cut.east };
  return [
    { x: 0, z: 0, width: cut.west, height },
    { x: width - cut.east, z: 0, width: cut.east, height },
    { ...middle, z: 0, height: cut.north },
    { ...middle, z: height - cut.south, height: cut.south },
  ].filter((area) => area.width > 0 && area.height > 0);
}

/** How high the ground is at a place of the new map. */
export function newHeight(
  { x, z }: MapPoint,
  { width, height }: MapSides,
  heights: Sides<number | null>,
  groundAt: ((at: MapPoint) => number) | null,
): number {
  // A corner is the west's or the east's, as the ground there is.
  if (x < 0) return heights.west ?? 0;
  if (x > width) return heights.east ?? 0;
  if (z < 0) return heights.north ?? 0;
  if (z > height) return heights.south ?? 0;
  return groundAt?.({ x, z }) ?? 0;
}

/** What the new size is, as `useMapResize` gives it. */
export interface SizeOutline {
  added: Sides<number>;
  heights: Sides<number | null>;
  extension: Extension | null;
}

/** Reads how high the ground is on the new map, with copies of the map or level ground. */
export const heightOnNew =
  (
    { heights, extension }: SizeOutline,
    size: MapSides,
    groundAt: ((at: MapPoint) => number) | null,
  ) =>
  (at: MapPoint): number =>
    extension
      ? extendedHeight(at, extension, size, groundAt ?? (() => 0))
      : newHeight(at, size, heights, groundAt);

/** The places from one to another, at most a step apart, with both of them. */
function along(from: MapPoint, to: MapPoint, step: number): MapPoint[] {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  const count = Math.max(1, Math.ceil(length / step));
  return Array.from({ length: count + 1 }, (_, n) => ({
    x: from.x + ((to.x - from.x) * n) / count,
    z: from.z + ((to.z - from.z) * n) / count,
  }));
}

/** A surface over part of the new map, facing up. */
export function groundGrid(
  area: MapPoint & MapSides,
  place: (at: MapPoint) => number[],
): THREE.BufferGeometry {
  const { x, z } = area;
  const longest = Math.max(area.width, area.height);
  const step = Math.max(STEP, longest / MOST_STEPS);
  const columns = along({ x, z }, { x: x + area.width, z }, step);
  const rows = along({ x, z }, { x, z: z + area.height }, step);
  const positions = rows.flatMap((row) =>
    columns.flatMap((column) => place({ x: column.x, z: row.z })),
  );
  const index: number[] = [];
  for (let row = 0; row + 1 < rows.length; row++)
    for (let column = 0; column + 1 < columns.length; column++) {
      const at = row * columns.length + column;
      const under = at + columns.length;
      index.push(at, under, at + 1, at + 1, under, under + 1);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(index);
  return geometry;
}

export function useSizeOutline({
  handle,
  worldWidth,
  worldHeight,
  outline,
  groundAt,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  outline: SizeOutline | null;
  groundAt: ((at: MapPoint) => number) | null;
}): void {
  useEffect(() => {
    if (!handle || !outline || worldWidth <= 0 || worldHeight <= 0) return;
    const { added } = outline;
    const { scale } = handle;
    const size = { width: worldWidth, height: worldHeight };
    const heightAt = heightOnNew(outline, size, groundAt);
    const place = (at: MapPoint, lift = 0) => {
      const { x, z } = worldToScene(at, worldWidth, worldHeight, scale);
      return [x, (heightAt(at) + lift) * scale, z];
    };

    const corners = newCorners(size, added);
    const lines = corners.map((corner, n) => [corner, corners[(n + 1) % 4]]);
    const { line, free } = lineOver(
      handle,
      lines.flatMap(([from, to]) => {
        const places = along(from, to, STEP);
        return places
          .slice(1)
          .flatMap((at, last) => [...place(places[last]), ...place(at)]);
      }),
      COLOUR,
    );
    handle.scene.add(line);

    const material = new THREE.MeshBasicMaterial({
      color: GONE,
      transparent: true,
      opacity: GONE_OPACITY,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const red = goneAreas(size, added).map((area) => {
      const geometry = groundGrid(area, (at) => place(at, LIFT));
      const mesh = new THREE.Mesh(geometry, material);
      // Under the line.
      mesh.renderOrder = 6;
      handle.scene.add(mesh);
      return mesh;
    });
    handle.render();
    return () => {
      free();
      for (const mesh of red) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
      }
      material.dispose();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, outline, groundAt]);
}
