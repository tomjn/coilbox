/**
 * What the Tiles tool draws over the ground of the Compile page's 3D preview
 * (issue #6445): tiles that are not on the ground yet, such as the one that follows the
 * pointer, and an outline round each selected tile and each that cannot be read. It draws
 * lines along the ground too, for the joins that do not fit and the place the author has
 * marked (issue #6446).
 */

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import type { TileSize } from "../../tileEdits";
import {
  heightOn,
  type TileView,
  tileGeometry,
  tileTexture,
} from "../../tilePictures";
import { type MarkName, markLine } from "./markLine";

/** A tile drawn over the ground. */
export interface LooseTile extends MapPoint {
  /** Tells it from the others, so one that moves is not made again. */
  key: string;
  size: TileSize;
  height: number;
  view: TileView;
  /** It is a mirrored copy. */
  copy?: boolean;
}

/** A tile with a line round it. One with no view has a level line at its height, but for a
 *  piece of the map, which has its `ground`. */
export interface OutlinedTile extends MapPoint {
  size: TileSize;
  height: number;
  view?: TileView;
  /** How far the ground is above `height`, at a place from the north west corner. */
  ground?: (x: number, z: number) => number;
  /** One that is `wrong` has a cross too. */
  mark: "selected" | "copy" | "wrong";
}

/** Lines along the ground, each from one place to another. */
export interface GroundLines {
  mark: MarkName;
  lines: readonly { from: MapPoint; to: MapPoint }[];
}

export interface TileLayer {
  /** Draw these over the ground, and no others. */
  loose: (tiles: LooseTile[]) => void;
}

/** The corners of the line round a tile, on its own ground, two for each piece. */
function outline(
  tile: Omit<OutlinedTile, "mark"> & { mark?: MarkName },
  scale: number,
  at: { x: number; z: number },
) {
  const { sizeX, sizeZ } = tile.size;
  const points: [number, number][] = [];
  for (let x = 0; x < sizeX; x += 8) points.push([x, 0]);
  for (let z = 0; z < sizeZ; z += 8) points.push([sizeX, z]);
  for (let x = sizeX; x > 0; x -= 8) points.push([x, sizeZ]);
  for (let z = sizeZ; z > 0; z -= 8) points.push([0, z]);
  const above = (x: number, z: number) =>
    tile.view ? heightOn(tile.view.relief, x, z) : (tile.ground?.(x, z) ?? 0);
  const place = ([x, z]: [number, number]) => [
    at.x + x * scale,
    (tile.height + above(x, z)) * scale,
    at.z + z * scale,
  ];
  const cross: [number, number][] =
    tile.mark === "wrong"
      ? [
          [0, 0],
          [sizeX, sizeZ],
          [sizeX, 0],
          [0, sizeZ],
        ]
      : [];
  return [
    ...points.flatMap((point, i) => [
      ...place(point),
      ...place(points[(i + 1) % points.length]),
    ]),
    ...cross.flatMap(place),
  ];
}

/** The elmos between two height samples. */
const SAMPLE = 8;

/** The corners of a line along the ground, two for each piece. With a `map`, there is a piece
 *  for each height sample on it and one on each side of it, because the line round a patch can
 *  be many times as long as the map. */
export function alongGround(
  { from, to }: GroundLines["lines"][number],
  place: (at: MapPoint) => number[],
  map?: { width: number; height: number },
): number[] {
  const [across, down] = [to.x - from.x, to.z - from.z];
  const count = Math.max(1, Math.round(Math.hypot(across, down) / SAMPLE));
  // The first and the last piece that are on the map.
  let [first, last] = [0, count];
  const sides = map && [
    [from.x, across, map.width],
    [from.z, down, map.height],
  ];
  for (const [start, by, side] of sides ?? []) {
    if (by === 0) {
      if (start < 0 || start > side) last = -1;
      continue;
    }
    const ends = [(-start / by) * count, ((side - start) / by) * count];
    first = Math.max(first, Math.floor(Math.min(...ends)));
    last = Math.min(last, Math.ceil(Math.max(...ends)));
  }
  const steps = [0];
  for (let n = Math.max(1, first); n <= last; n++) steps.push(n);
  if (steps.at(-1) !== count) steps.push(count);
  const points = steps.map((n) =>
    place({
      x: from.x + (across * n) / count,
      z: from.z + (down * n) / count,
    }),
  );
  return points.slice(1).flatMap((point, n) => [...points[n], ...point]);
}

export function useTileLayer({
  handle,
  worldWidth,
  worldHeight,
  outlined,
  marks,
  groundAt,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  outlined: OutlinedTile[];
  marks: readonly GroundLines[];
  groundAt: ((pos: MapPoint) => number) | null;
}): TileLayer {
  const drawn = useRef<((tiles: LooseTile[]) => void) | null>(null);

  useEffect(() => {
    if (!handle) return;
    const root = new THREE.Group();
    root.name = "map-loose-tiles";
    const meshes = new Map<
      string,
      { mesh: THREE.Mesh; view: TileView; free: () => void }
    >();
    const make = ({ size, view, copy }: LooseTile) => {
      const geometry = tileGeometry(size, view.relief, handle.scale);
      const texture = tileTexture(view);
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 1,
        // Drawn after the water, which would otherwise be laid over it.
        transparent: true,
      });
      const mesh = new THREE.Mesh(geometry, material);
      root.add(mesh);
      const lines = outline(
        { x: 0, z: 0, size, view, height: 0 },
        handle.scale,
        { x: 0, z: 0 },
      );
      const round = markLine(handle, copy ? "previewCopy" : "preview", lines);
      mesh.add(round.object);
      const free = () => {
        mesh.removeFromParent();
        round.free();
        geometry.dispose();
        texture.dispose();
        material.dispose();
      };
      return { mesh, view, free };
    };
    drawn.current = (tiles) => {
      const wanted = new Set(tiles.map((tile) => tile.key));
      for (const [key, { free }] of meshes) {
        if (wanted.has(key)) continue;
        free();
        meshes.delete(key);
      }
      if (tiles.length > 0 && !root.parent) handle.scene.add(root);
      for (const tile of tiles) {
        let made = meshes.get(tile.key);
        if (made?.view !== tile.view) {
          made?.free();
          made = make(tile);
          meshes.set(tile.key, made);
        }
        const at = worldToScene(tile, worldWidth, worldHeight, handle.scale);
        made.mesh.position.set(at.x, tile.height * handle.scale, at.z);
      }
      // The first clears the depth, so that a hill does not hide where a tile would go.
      [...meshes.values()].forEach(({ mesh }, i) => {
        mesh.onBeforeRender =
          i === 0
            ? (renderer) => {
                renderer.state.buffers.depth.setMask(true);
                renderer.clearDepth();
              }
            : () => {};
        mesh.renderOrder = i === 0 ? 5 : 6;
      });
      handle.render();
    };
    return () => {
      drawn.current = null;
      if (!root.parent) return;
      for (const { free } of meshes.values()) free();
      root.removeFromParent();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight]);

  useEffect(() => {
    if (!handle || worldWidth <= 0 || outlined.length === 0) return;
    const { scale } = handle;
    const drawn = (["wrong", "copy", "selected"] as const).flatMap((mark) => {
      const tiles = outlined.filter((tile) => tile.mark === mark);
      if (tiles.length === 0) return [];
      const positions = tiles.flatMap((tile) =>
        outline(
          tile,
          scale,
          worldToScene(tile, worldWidth, worldHeight, scale),
        ),
      );
      return markLine(handle, mark, positions);
    });
    for (const { object } of drawn) handle.scene.add(object);
    handle.render();
    return () => {
      for (const { free } of drawn) free();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, outlined]);

  useEffect(() => {
    if (!handle || !groundAt || worldWidth <= 0) return;
    const { scale } = handle;
    const map = { width: worldWidth, height: worldHeight };
    const place = (at: MapPoint) => {
      const { x, z } = worldToScene(at, worldWidth, worldHeight, scale);
      return [x, groundAt(at) * scale, z];
    };
    const drawn = marks.flatMap(({ mark, lines }) => {
      if (lines.length === 0) return [];
      const positions = lines.flatMap((line) => alongGround(line, place, map));
      return markLine(handle, mark, positions);
    });
    if (drawn.length === 0) return;
    for (const { object } of drawn) handle.scene.add(object);
    handle.render();
    return () => {
      for (const { free } of drawn) free();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, marks, groundAt]);

  return useMemo(() => ({ loose: (tiles) => drawn.current?.(tiles) }), []);
}
