/**
 * Where a unit's triangles sit on its texture, for the flat view of it (#7282).
 *
 * Everything here is in picture places: x from 0 at the left to 1 at the right,
 * y from 0 at the top to 1 at the bottom, as an image editor shows the file.
 */

import type * as THREE from "three";

import type { MapZoom } from "../content/replayMapView/zoom";
import { isEffectivelyHidden, type LegoProject } from "./model";
import { getFixedPieceGeometry, type RawGeometry } from "./rawGeometry";

/** How many texels cross the longer side of the view at the closest zoom. */
const CLOSEST_TEXELS = 16;

/** Where a UV is on the picture. The only place that turns anything over. */
export function picturePlace(
  u: number,
  v: number,
  zeroAtTop: boolean,
): [number, number] {
  return [u, zeroAtTop ? v : 1 - v];
}

export interface Outline {
  /** Three lines of two ends for each triangle, as x and y, so 12 numbers. */
  lines: Float32Array;
  /** The furthest a line goes from the middle of the picture, across and down. */
  reach: [number, number];
}

/** The edges of a mesh's triangles on the picture. A triangle with a UV that is
 *  not a finite number is left out. */
export function outlineOf(
  geometry: THREE.BufferGeometry,
  zeroAtTop: boolean,
): Outline {
  const index = geometry.getIndex();
  const uv = geometry.getAttribute("uv");
  const count = index && uv ? index.count - (index.count % 3) : 0;
  const lines = new Float32Array(count * 4);
  const corners = new Float64Array(6);
  let length = 0;
  let across = 0;
  let down = 0;
  for (let first = 0; first < count; first += 3) {
    let finite = true;
    for (let corner = 0; corner < 3; corner++) {
      const at = (index as THREE.BufferAttribute).getX(first + corner);
      // Read through the attribute: an imported mesh shares one interleaved
      // buffer with the whole model.
      const [x, y] = picturePlace(uv.getX(at), uv.getY(at), zeroAtTop);
      finite &&= Number.isFinite(x) && Number.isFinite(y);
      corners[corner * 2] = x;
      corners[corner * 2 + 1] = y;
    }
    if (!finite) continue;
    for (let corner = 0; corner < 3; corner++) {
      const next = (corner + 1) % 3;
      lines[length++] = corners[corner * 2];
      lines[length++] = corners[corner * 2 + 1];
      lines[length++] = corners[next * 2];
      lines[length++] = corners[next * 2 + 1];
      across = Math.max(across, Math.abs(corners[corner * 2] - 0.5));
      down = Math.max(down, Math.abs(corners[corner * 2 + 1] - 0.5));
    }
  }
  return { lines: lines.subarray(0, length), reach: [across, down] };
}

export interface OutlinePiece {
  id: string;
  geometry: THREE.BufferGeometry;
  /** Hidden pieces draw no lines, and still count for the area, so that hiding
   *  one does not move the view. */
  hidden: boolean;
}

/** Every piece that has a mesh, with the mesh as its fixes leave it. */
export function outlinePieces(
  project: LegoProject,
  raw: RawGeometry,
): OutlinePiece[] {
  return project.pieces.flatMap((piece) => {
    const geometry = getFixedPieceGeometry(raw, piece);
    return geometry
      ? [
          {
            id: piece.id,
            geometry,
            hidden: isEffectivelyHidden(project, piece.id),
          },
        ]
      : [];
  });
}

/** A size in pictures, or in texels for a picture. */
export interface Size {
  width: number;
  height: number;
}

/** The area the view shows, centred on the picture so that Flip and Mirror,
 *  which turn about its middle, never change it. */
export function shownArea(reaches: [number, number][]): Size {
  let across = 0.5;
  let down = 0.5;
  for (const [x, y] of reaches) {
    across = Math.max(across, x);
    down = Math.max(down, y);
  }
  return { width: across * 2, height: down * 2 };
}

/** The zoom at which {@link CLOSEST_TEXELS} texels cross the area's longer
 *  side. */
export function closestZoom(area: Size, picture: Size): number {
  return Math.max(
    1,
    Math.max(area.width * picture.width, area.height * picture.height) /
      CLOSEST_TEXELS,
  );
}

/** The view that fits the picture itself, in a box of this `aspect` as
 *  {@link MapZoom} has it. */
export function pictureView(area: Size, aspect: number): MapZoom {
  const across = Math.min(1, 1 / aspect);
  const down = Math.min(1, aspect);
  const zoom = Math.min(area.width / across, area.height / down);
  return {
    zoom,
    x: (1 - 1 / (zoom * across)) / 2,
    y: (1 - 1 / (zoom * down)) / 2,
    aspect,
  };
}
