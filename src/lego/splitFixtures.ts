/** Made up meshes and units for the tests of splitting a piece (#7280). */

import type { NewMesh } from "./meshGroups";
import { type LegoPiece, type LegoProject, newProject } from "./model";
import type { LoadedPack } from "./pack";
import {
  mergeRawGeometry,
  type RawGeometry,
  rawGeometryOf,
} from "./rawGeometry";
import type { Vec3 } from "./snapping";

/** The four corners of each face of a box, going round it from outside. */
const FACES: { normal: Vec3; corners: Vec3[] }[] = [0, 1, 2].flatMap((axis) =>
  [1, -1].map((sign) => {
    const at = (along: number, across: number): Vec3 => {
      const corner: Vec3 = [0, 0, 0];
      corner[axis] = sign;
      corner[(axis + 1) % 3] = along;
      corner[(axis + 2) % 3] = across * sign;
      return corner;
    };
    const normal: Vec3 = [0, 0, 0];
    normal[axis] = sign;
    return { normal, corners: [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)] };
  }),
);

export interface Box {
  at: Vec3;
  half: number;
}

/**
 * Boxes in one mesh. Each has 24 vertices and 12 triangles, because every
 * corner is there three times, once for each normal.
 */
export function boxesMesh(id: string, boxes: Box[]): NewMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const { at, half } of boxes) {
    for (const { normal, corners } of FACES) {
      const first = vertices.length / 8;
      for (const [n, corner] of corners.entries()) {
        vertices.push(
          ...corner.map((value, axis) => at[axis] + value * half),
          ...normal,
          n / 4,
          half / 16,
        );
      }
      for (const n of [0, 1, 2, 0, 2, 3]) indices.push(first + n);
    }
  }
  return {
    id,
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
  };
}

export function geometryOf(meshes: NewMesh[]): RawGeometry {
  return meshes.reduce<RawGeometry | null>(
    (into, { id, vertices, indices }) =>
      mergeRawGeometry(
        into,
        rawGeometryOf(id, vertices, indices),
        new Map([[id, id]]),
      ),
    null,
  ) as RawGeometry;
}

export const NO_PARTS: LoadedPack = {
  manifest: {} as LoadedPack["manifest"],
  library: { packs: [], atlases: [], dir: "", problems: [] },
  parts: [],
  byId: new Map(),
  vertices: new Float32Array(),
  indices: new Uint16Array(),
};

export function meshPiece(
  raw: RawGeometry,
  id: string,
  meshId: string,
  over: Partial<LegoPiece> = {},
): LegoPiece {
  return {
    id,
    name: id,
    parentId: "root",
    partId: null,
    meshId,
    meshBox: raw.byId.get(meshId)?.bbox,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...over,
  };
}

export function unitOf(pieces: LegoPiece[]): LegoProject {
  const base = newProject({
    id: "unit",
    rootPieceId: "root",
    name: "tank",
    packId: "lego",
    packVersion: "1",
    now: "2026-12-27T00:00:00Z",
  });
  return { ...base, pieces: [...base.pieces, ...pieces] };
}
