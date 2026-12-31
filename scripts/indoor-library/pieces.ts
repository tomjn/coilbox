#!/usr/bin/env bun
/**
 * Makes the map features of the indoor pieces (issue #7495) from `src/lego/indoorPieces.json`:
 *
 *   bun run indoor:pieces
 *
 * It writes `defs.json` and `objects3d/*.s3o` to `src-tauri/indoorpieces/`, and removes models
 * that no piece has any more.
 */

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import layout from "../../src/lego/indoor/layout.json";
import { PLACES } from "../../src/lego/indoor/sheet";
import {
  blockName,
  blockSizes,
  featureName,
  hasSlanted,
  INDOOR_PIECES,
  type IndoorPart,
  type IndoorPiece,
  ownFootprint,
  type PartSide,
  slantedName,
} from "../../src/lego/indoorPieces";
import { quaternionFromEuler } from "../../src/lego/portableRotation";
import { type BuiltPart, buildParts } from "./library";
import {
  boxOf,
  type Mesh,
  middleInModel,
  middleOf,
  writeS3o,
} from "./writeS3o";

/** Every piece names the same three pictures. Compile writes those of the map's style. */
export const PICTURES = {
  colour: "cbi_color.dds",
  other: "cbi_other.dds",
  normal: "cbi_normal.dds",
};

/** How high the box over a rectangle that blocks is. The posts of the doors are 66. */
const BLOCK_HEIGHT = 64;

const AXES = "xyz";
const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

function matrixOf({ at, turn = [0, 0, 0], mirror }: IndoorPart): THREE.Matrix4 {
  const [x, y, z] = turn.map((v) => (v * Math.PI) / 180);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    quaternionFromEuler([x, y, z]),
    new THREE.Vector3(mirror ? -1 : 1, 1, 1),
  );
}

/** The planes of a side: that of the part's box, and that of its connector there, which is where
 *  the cut end of a corner lies. */
function planesOf(made: BuiltPart, side: PartSide) {
  const axis = AXES.indexOf(side[1]);
  const normal = new THREE.Vector3().setComponent(
    axis,
    side[0] === "-" ? -1 : 1,
  );
  const planes = [{ normal, far: made.bbox.max[axis] }];
  const cut = made.connectors?.find(({ id }) => id === side);
  if (cut) {
    const facing = new THREE.Vector3(...cut.facing);
    const far = facing.dot(new THREE.Vector3(...cut.position));
    planes.push({ normal: facing, far });
  }
  return planes;
}

/** The faces of a part that lie flat on one of these sides are left out. */
function trianglesOf(made: BuiltPart, hide: readonly PartSide[]): number[] {
  const planes = hide.flatMap((side) => planesOf(made, side));
  const point = new THREE.Vector3();
  const kept: number[] = [];
  for (let k = 0; k < made.indices.length; k += 3) {
    const corners = [...made.indices.subarray(k, k + 3)];
    const hidden = planes.some(({ normal, far }) =>
      corners.every(
        (corner) =>
          Math.abs(
            point.fromArray(made.vertices, corner * 8).dot(normal) - far,
          ) < 0.01,
      ),
    );
    if (!hidden) kept.push(...corners);
  }
  return kept;
}

/**
 * What turns a triangle's texture round in its panel, or null for one that is the right way round.
 * The new place across the sheet is this less the old one. Splinter Faction takes it that no
 * texture is mirrored, and lights the bumps of one that is from below.
 */
function acrossOf(
  made: BuiltPart,
  corners: readonly number[],
  mirror: boolean,
): number | null {
  const [a, b, c] = corners.map((corner) =>
    made.vertices.subarray(corner * 8 + 6, corner * 8 + 8),
  );
  const turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (mirror ? turn <= 0 : turn >= 0) return null;
  const middle = [6, 7].map(
    (k) =>
      corners.reduce((sum, corner) => sum + made.vertices[corner * 8 + k], 0) /
      3,
  );
  const [x, y] = [middle[0] * layout.elmos, (1 - middle[1]) * layout.elmos];
  const panel = Object.values(PLACES).find(
    ([left, top, wide, high]) =>
      x >= left && x <= left + wide && y >= top && y <= top + high,
  );
  if (!panel) throw new Error(`${made.part.id} has a face beside the panels`);
  return (2 * panel[0] + panel[2]) / layout.elmos;
}

/** A piece as one mesh, with its origin where the feature has it. With `whole` it has the faces
 *  that nobody sees too. */
export function meshOf(
  piece: IndoorPiece,
  parts: ReadonlyMap<string, BuiltPart>,
  whole = false,
): Mesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const at = new THREE.Vector3();
  const normal = new THREE.Vector3();
  for (const placed of piece.parts) {
    const made = parts.get(placed.part);
    if (!made) throw new Error(`${piece.name} needs the part "${placed.part}"`);
    const matrix = matrixOf(placed);
    // It has turns and mirrors only, so normals turn as places do.
    const turn = new THREE.Matrix3().setFromMatrix4(matrix);
    const next = new Map<string, number>();
    const corner = (from: number, across: number | null): number => {
      const key = `${from} ${across}`;
      const known = next.get(key);
      if (known !== undefined) return known;
      const own = made.vertices.subarray(from * 8, from * 8 + 8);
      at.fromArray(own).applyMatrix4(matrix);
      at.x -= piece.along ?? 0;
      at.z -= piece.forward ?? 0;
      normal.fromArray(own, 3).applyMatrix3(turn).normalize();
      const to = vertices.length / 8;
      vertices.push(
        ...[...at.toArray(), ...normal.toArray()].map(round),
        across === null ? own[6] : across - own[6],
        // A part counts from the foot of the sheet, and the engine from the top (`engineUv`).
        1 - own[7],
      );
      next.set(key, to);
      return to;
    };
    const kept = trianglesOf(made, whole ? [] : (placed.hide ?? []));
    // A mirror turns the triangles round.
    const order = placed.mirror ? [0, 2, 1] : [0, 1, 2];
    for (let k = 0; k < kept.length; k += 3) {
      const across = acrossOf(made, kept.slice(k, k + 3), !!placed.mirror);
      for (const c of order) indices.push(corner(kept[k + c], across));
    }
  }
  return {
    vertices: Float32Array.from(vertices),
    indices: Uint32Array.from(indices),
  };
}

type Value = string | number | boolean | number[] | Record<string, string>;
/** A feature definition. Its keys are in lower case, or Splinter Faction adds its own for those
 *  that it does not find. */
export type Definition = Record<string, Value>;

const footprint = ([across, deep]: readonly [number, number]) => ({
  footprintx: across,
  footprintz: deep,
});

/** What all of them have: nobody can reclaim, burn, raise, select or destroy one. */
const LASTING: Definition = {
  upright: true,
  reclaimable: false,
  autoreclaimable: false,
  flammable: false,
  indestructible: true,
  noselect: true,
  resurrectable: 0,
  metal: 0,
  energy: 0,
  damage: 1000000,
};

/**
 * The box that shots hit. The engine asks for it whether the feature blocks or not. A piece with
 * room to stand in it gets one that nothing hits, inside its first part.
 */
function volumeOf(piece: IndoorPiece, mesh: Mesh): Definition {
  const box = boxOf(mesh);
  // The engine counts from the middle that is in the model.
  const from = middleInModel(mesh);
  const [x, y, z] = piece.parts[0].at;
  const middle = piece.open
    ? [x - (piece.along ?? 0), y, z - (piece.forward ?? 0)]
    : middleOf(box);
  return {
    collisionvolumetype: "box",
    collisionvolumescales: piece.open
      ? [2, 2, 2]
      : box.max.map((v, k) => round(v - box.min[k])),
    collisionvolumeoffsets: middle.map((v, k) => round(v - from[k])),
  };
}

function definitionOf(
  piece: IndoorPiece,
  mesh: Mesh,
  own: [number, number] | null,
): Definition {
  return {
    ...LASTING,
    description: piece.label,
    object: `${featureName(piece.name)}.s3o`,
    blocking: own !== null,
    ...footprint(own ?? [1, 1]),
    ...(piece.vent ? { geothermal: true } : volumeOf(piece, mesh)),
    customparams: {
      cuspbr: "1",
      normaltex: `unittextures/${PICTURES.normal}`,
      // The gadget that keeps the pieces of a map leaves a vent to the game.
      ...(piece.vent ? {} : { coilbox_piece: "1" }),
      ...(own ? { coilbox_blocks: "1" } : {}),
    },
  };
}

function blockDefinition(size: [number, number]): Definition {
  return {
    ...LASTING,
    description: "Part of an indoor piece that blocks",
    blocking: true,
    ...footprint(size),
    collisionvolumetype: "box",
    collisionvolumescales: [size[0] * 16, BLOCK_HEIGHT, size[1] * 16],
    collisionvolumeoffsets: [0, BLOCK_HEIGHT / 2, 0],
    customparams: { coilbox_piece: "1", coilbox_blocks: "1" },
  };
}

export interface Shipped {
  /** By the name of the feature. */
  defs: Record<string, Definition>;
  /** By the name of the piece. */
  meshes: Map<string, Mesh>;
}

export function shippedPieces(parts: ReadonlyMap<string, BuiltPart>): Shipped {
  const defs: Record<string, Definition> = {};
  const meshes = new Map<string, Mesh>();
  for (const piece of INDOOR_PIECES) {
    const mesh = meshOf(piece, parts);
    meshes.set(piece.name, mesh);
    defs[featureName(piece.name)] = definitionOf(
      piece,
      mesh,
      ownFootprint(piece),
    );
    if (hasSlanted(piece))
      defs[slantedName(piece.name)] = definitionOf(piece, mesh, null);
  }
  for (const size of blockSizes())
    defs[blockName(size)] = blockDefinition(size);
  return { defs, meshes };
}

export const modelBytes = (mesh: Mesh) =>
  writeS3o(mesh, PICTURES.colour, PICTURES.other);

export const partsById = () =>
  new Map(buildParts().map((made) => [made.part.id, made]));

if (import.meta.main) {
  const out = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../src-tauri/indoorpieces",
  );
  const models = join(out, "objects3d");
  mkdirSync(models, { recursive: true });
  const { defs, meshes } = shippedPieces(partsById());
  writeFileSync(join(out, "defs.json"), `${JSON.stringify(defs, null, 2)}\n`);
  const files = new Map(
    [...meshes].map(([name, mesh]) => [`${featureName(name)}.s3o`, mesh]),
  );
  for (const file of readdirSync(models))
    if (file.endsWith(".s3o") && !files.has(file))
      unlinkSync(join(models, file));
  let bytes = readFileSync(join(out, "defs.json")).length;
  let triangles = 0;
  for (const [file, mesh] of files) {
    const model = modelBytes(mesh);
    writeFileSync(join(models, file), model);
    bytes += model.length;
    triangles += mesh.indices.length / 3;
  }
  process.stdout.write(
    `${files.size} pieces, ${Object.keys(defs).length} definitions, ${triangles} triangles, ${bytes} bytes\n`,
  );
}
