/**
 * Correcting the scale and up direction of a model opened from a file (#7283).
 *
 * The import has already written the unit's geometry sidecar by the time
 * anybody is asked, so a correction reads it, changes it and writes it again.
 * It is worked into the vertices and the piece positions, because an `.s3o`
 * piece can hold neither a scale nor a rotation.
 */

import { gzipSync } from "fflate";

import { legoGeometrySave } from "./bindings";
import type { LegoPiece, LegoProject } from "./model";
import {
  encodeRawGeometry,
  loadRawGeometry,
  type RawGeometry,
  type RawMesh,
} from "./rawGeometry";

/** The engine's `ELMOS_TO_METERS` (`GlobalConstants.h`) is one over this. */
const ELMOS_PER_METRE = 8;

/** Elmos in one of the file's units, for the units a model is likely in. */
export const SCALE_SHORTCUTS = {
  metres: ELMOS_PER_METRE,
  centimetres: ELMOS_PER_METRE / 100,
  millimetres: ELMOS_PER_METRE / 1000,
  inches: 0.0254 * ELMOS_PER_METRE,
} as const;

export interface ImportTransform {
  /** Elmos in one of the file's units. */
  scale: number;
  /** Which way is up in the file. The engine's is y. */
  up: "y" | "z";
  /** Put the lowest vertex on the ground and the middle of the model on the
   *  origin. */
  ground: boolean;
}

/** The file opened just as it was read. */
export const AS_READ: ImportTransform = { scale: 1, up: "y", ground: false };

/** Formats whose options start somewhere else, by extension. */
const FORMAT_DEFAULTS: Record<string, ImportTransform> = {
  // The reader hands every one back in centimetres, whatever the file is in.
  fbx: { ...AS_READ, scale: SCALE_SHORTCUTS.centimetres },
  // It states neither a unit nor an up. Printing tools stand a model on z.
  stl: { ...AS_READ, up: "z" },
};

/** What the options start on for a file. */
export function importDefaults(path: string): ImportTransform {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return FORMAT_DEFAULTS[extension] ?? AS_READ;
}

export function changesNothing({
  scale,
  up,
  ground,
}: ImportTransform): boolean {
  return scale === 1 && up === "y" && !ground;
}

type Vec3 = [number, number, number];
type Box = RawMesh["bbox"];

/** Z up to y up is a quarter turn about x. Swapping the two axes instead would
 *  mirror the model and draw it inside out. */
function turn([x, y, z]: Vec3, up: ImportTransform["up"]): Vec3 {
  return up === "z" ? [x, z, 0 - y] : [x, y, z];
}

function place(point: Vec3, { scale, up }: ImportTransform): Vec3 {
  const [x, y, z] = turn(point, up);
  return [x * scale, y * scale, z * scale];
}

function placeBox({ min, max }: Box, transform: ImportTransform): Box {
  const a = place(min, transform);
  const b = place(max, transform);
  return {
    min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
  };
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Where each piece's origin is. An imported piece has no rotation or scale,
 *  and comes after its parent in the list. */
function origins(pieces: LegoPiece[]): Map<string, Vec3> {
  const at = new Map<string, Vec3>();
  for (const piece of pieces) {
    const parent = piece.parentId ? at.get(piece.parentId) : undefined;
    at.set(piece.id, add(parent ?? [0, 0, 0], piece.position));
  }
  return at;
}

/** The box around every mesh where its piece puts it, or null with no mesh. */
function modelBox(
  pieces: LegoPiece[],
  meshes: RawGeometry["byId"],
): Box | null {
  const at = origins(pieces);
  let box: Box | null = null;
  for (const piece of pieces) {
    const mesh = piece.meshId ? meshes.get(piece.meshId) : undefined;
    const origin = at.get(piece.id);
    if (!mesh || !origin) continue;
    const min = add(origin, mesh.bbox.min);
    const max = add(origin, mesh.bbox.max);
    box = box
      ? {
          min: [
            Math.min(box.min[0], min[0]),
            Math.min(box.min[1], min[1]),
            Math.min(box.min[2], min[2]),
          ],
          max: [
            Math.max(box.max[0], max[0]),
            Math.max(box.max[1], max[1]),
            Math.max(box.max[2], max[2]),
          ],
        }
      : { min, max };
  }
  return box;
}

/** The distance from `from` to the furthest vertex any piece draws. */
function furthest(pieces: LegoPiece[], raw: RawGeometry, from: Vec3): number {
  const at = origins(pieces);
  let radius = 0;
  for (const piece of pieces) {
    const mesh = piece.meshId ? raw.byId.get(piece.meshId) : undefined;
    const origin = at.get(piece.id);
    if (!mesh || !origin) continue;
    for (let i = mesh.vFirst; i < mesh.vFirst + mesh.vCount; i++) {
      radius = Math.max(
        radius,
        Math.hypot(
          origin[0] + raw.vertices[i * 8] - from[0],
          origin[1] + raw.vertices[i * 8 + 1] - from[1],
          origin[2] + raw.vertices[i * 8 + 2] - from[2],
        ),
      );
    }
  }
  return radius;
}

/** The model's width, height and length in elmos, or null with no mesh. */
export function transformedSize(
  project: LegoProject,
  raw: RawGeometry,
  transform: ImportTransform,
): Vec3 | null {
  const pieces = project.pieces.map((piece) => ({
    ...piece,
    position: place(piece.position, transform),
  }));
  const meshes = new Map(
    [...raw.byId].map(([id, mesh]) => [
      id,
      { ...mesh, bbox: placeBox(mesh.bbox, transform) },
    ]),
  );
  const box = modelBox(pieces, meshes);
  return box
    ? [
        box.max[0] - box.min[0],
        box.max[1] - box.min[1],
        box.max[2] - box.min[2],
      ]
    : null;
}

/** An imported project and its meshes, corrected. Neither input is changed. */
export function transformImport(
  project: LegoProject,
  raw: RawGeometry,
  transform: ImportTransform,
): { project: LegoProject; raw: RawGeometry } {
  // x, y, z, nx, ny, nz, u, v. A normal turns and keeps its length.
  const vertices = raw.vertices.slice();
  for (let i = 0; i < vertices.length; i += 8) {
    const point: Vec3 = [vertices[i], vertices[i + 1], vertices[i + 2]];
    const normal: Vec3 = [vertices[i + 3], vertices[i + 4], vertices[i + 5]];
    vertices.set(place(point, transform), i);
    vertices.set(turn(normal, transform.up), i + 3);
  }
  const byId = new Map(
    [...raw.byId].map(([id, mesh]) => [
      id,
      { ...mesh, bbox: placeBox(mesh.bbox, transform) },
    ]),
  );
  const turned: RawGeometry = { byId, vertices, indices: raw.indices };

  let pieces = project.pieces.map((piece) => ({
    ...piece,
    position: place(piece.position, transform),
  }));
  let box = modelBox(pieces, byId);
  let shift: Vec3 = [0, 0, 0];
  if (transform.ground && box) {
    shift = [
      0 - (box.min[0] + box.max[0]) / 2,
      0 - box.min[1],
      0 - (box.min[2] + box.max[2]) / 2,
    ];
    // Moving the root moves every piece under it.
    pieces = pieces.map((piece) =>
      piece.id === project.rootPieceId
        ? { ...piece, position: add(piece.position, shift) }
        : piece,
    );
    box = { min: add(box.min, shift), max: add(box.max, shift) };
  }

  const out: LegoProject = { ...project, pieces };
  if (project.mid) out.mid = add(place(project.mid, transform), shift);
  // A radius only grows with the scale, unless the file's up was not up, and
  // then neither it nor the height can be trusted. A height is measured along
  // y, so moving the model onto the ground changes it too.
  if (project.radius !== undefined) {
    out.radius =
      transform.up === "z" && box
        ? furthest(
            pieces,
            turned,
            out.mid ?? [
              (box.min[0] + box.max[0]) / 2,
              (box.min[1] + box.max[1]) / 2,
              (box.min[2] + box.max[2]) / 2,
            ],
          )
        : project.radius * transform.scale;
  }
  if (project.height !== undefined) {
    out.height =
      (transform.up === "z" || transform.ground) && box
        ? box.max[1]
        : project.height * transform.scale;
  }
  return { project: out, raw: turned };
}

/**
 * The project to open for a choice, with the geometry file rewritten to match.
 * No choice reads and writes nothing.
 */
export async function correctImport(
  project: LegoProject,
  transform: ImportTransform,
): Promise<LegoProject> {
  if (changesNothing(transform)) return project;
  const corrected = transformImport(
    project,
    await loadRawGeometry(project.id),
    transform,
  );
  await legoGeometrySave({
    id: project.id,
    bytes: Array.from(gzipSync(encodeRawGeometry(corrected.raw))),
  });
  return corrected.project;
}
