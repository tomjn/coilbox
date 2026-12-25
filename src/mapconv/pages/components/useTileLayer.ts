/**
 * What the Tiles tool draws over the ground of the Compile page's 3D preview
 * (issue #6445): tiles that are not on the ground yet, such as the one that follows the
 * pointer, and an outline round each selected tile and each that cannot be read.
 */

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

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

const OUTLINE_WIDTH = 2;
const SELECTED = 0xffffff;
const FAULT = 0xf87171;

/** A tile drawn over the ground. */
export interface LooseTile extends MapPoint {
  /** Tells it from the others, so one that moves is not made again. */
  key: string;
  size: TileSize;
  height: number;
  view: TileView;
}

/** A tile with a line round it. One with no view has a level line at its height, but for a
 *  piece of the map, which has its `ground`. */
export interface OutlinedTile extends MapPoint {
  size: TileSize;
  height: number;
  view?: TileView;
  /** How far the ground is above `height`, at a place from the north west corner. */
  ground?: (x: number, z: number) => number;
  fault?: boolean;
}

export interface TileLayer {
  /** Draw these over the ground, and no others. */
  loose: (tiles: LooseTile[]) => void;
}

/** The corners of the line round a tile, on its own ground, two for each piece. */
function outline(
  tile: OutlinedTile,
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
  return points.flatMap((point, i) => [
    ...place(point),
    ...place(points[(i + 1) % points.length]),
  ]);
}

/** Lines over everything else in the scene. */
function lineOver(handle: MapScene3D, positions: number[], color: number) {
  const geometry = new LineSegmentsGeometry();
  geometry.setPositions(positions);
  const material = new LineMaterial({
    color,
    linewidth: OUTLINE_WIDTH,
    depthTest: false,
    transparent: true,
  });
  const viewport = new THREE.Vector2();
  handle.renderer.getSize(viewport);
  material.resolution.copy(viewport);
  const line = new LineSegments2(geometry, material);
  // Over the loose tiles.
  line.renderOrder = 7;
  line.frustumCulled = false;
  const free = () => {
    line.removeFromParent();
    geometry.dispose();
    material.dispose();
  };
  return { line, free };
}

export function useTileLayer({
  handle,
  worldWidth,
  worldHeight,
  outlined,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  outlined: OutlinedTile[];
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
    const make = ({ size, view }: LooseTile) => {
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
      const round = lineOver(handle, lines, SELECTED);
      mesh.add(round.line);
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
    const drawn = [false, true].flatMap((fault) => {
      const tiles = outlined.filter((tile) => !!tile.fault === fault);
      if (tiles.length === 0) return [];
      const positions = tiles.flatMap((tile) =>
        outline(
          tile,
          scale,
          worldToScene(tile, worldWidth, worldHeight, scale),
        ),
      );
      return lineOver(handle, positions, fault ? FAULT : SELECTED);
    });
    for (const { line } of drawn) handle.scene.add(line);
    handle.render();
    return () => {
      for (const { free } of drawn) free();
      handle.render();
    };
  }, [handle, worldWidth, worldHeight, outlined]);

  return useMemo(() => ({ loose: (tiles) => drawn.current?.(tiles) }), []);
}
