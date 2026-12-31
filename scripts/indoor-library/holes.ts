/**
 * Finds faces that `hide` of an indoor piece should not name, because a player can see them.
 */

import * as THREE from "three";
import {
  INDOOR_PIECES,
  type IndoorPiece,
  indoorPiece,
} from "../../src/lego/indoorPieces";
import type { BuiltPart } from "./library";
import { meshOf } from "./pieces";
import { boxOf, type Mesh } from "./writeS3o";

/** How many points of a view there are from side to side. */
const SIDE = 240;
/** The largest difference in depth that counts as none, in elmos. */
const SAME = 0.05;
const STRAIGHT = 32;
const SLANTED = 45.2548;

/** From where players see a piece, in degrees round it and above the floor. */
function viewsOf({ name, category }: IndoorPiece): [number, number][] {
  // From the front of its first arm one looks at the back of the second, which is in solid.
  if (/-in-\w+135$/.test(name))
    return [
      [0, 90],
      [-67.5, 50],
    ];
  const inside: [number, number][] = [
    [0, 90],
    [0, 50],
  ];
  if (category === "Wall") return inside;
  // Over space one looks at the foot of these from low down, too.
  if (/^(edge|hull)-(?!tower$|plate-)/.test(name))
    return [...inside, [180, 50], [180, -30]];
  if (category === "Deck edge") return [...inside, [180, 50]];
  const round = [0, 45, 90, 135, 180, 225, 270, 315];
  return [[0, 90], ...round.map((v): [number, number] => [v, 50])];
}

function moved(mesh: Mesh, matrix: THREE.Matrix4): Mesh {
  const vertices = mesh.vertices.slice();
  const point = new THREE.Vector3();
  for (let k = 0; k < vertices.length; k += 8)
    point.fromArray(vertices, k).applyMatrix4(matrix).toArray(vertices, k);
  return { vertices, indices: mesh.indices };
}

function joined(meshes: Mesh[]): Mesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (const mesh of meshes) {
    const first = vertices.length / 8;
    for (const v of mesh.vertices) vertices.push(v);
    for (const k of mesh.indices) indices.push(first + k);
  }
  return {
    vertices: Float32Array.from(vertices),
    indices: Uint32Array.from(indices),
  };
}

/** So many half bays that nobody sees into the piece through the open end of the last one. */
const BESIDE = [0, 1, 2, 3];

/** The half bays that stand at both ends of a bay or a corner, and cover its ends. */
function neighboursOf(
  piece: IndoorPiece,
  parts: ReadonlyMap<string, BuiltPart>,
): Mesh[] {
  const [family] = piece.name.split("-");
  const half = (slanted: boolean) =>
    indoorPiece(`${family}-${slanted ? "d-" : ""}half`);
  const put = (slanted: boolean, x: number, z: number, degrees: number) => {
    const { along = 0, forward = 0 } = half(slanted);
    // In the space of the feature, whose origin is in front.
    const matrix = new THREE.Matrix4()
      .makeTranslation(x - (piece.along ?? 0), 0, z - (piece.forward ?? 0))
      .multiply(new THREE.Matrix4().makeRotationY((degrees * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeTranslation(along, 0, forward));
    return moved(meshOf(half(slanted), parts), matrix);
  };
  const corner = piece.name.match(/-corner-(in|out)-([od])([od]?)(45|90|135)$/);
  if (corner) {
    const before = corner[2] === "d";
    const after = (corner[3] || corner[2]) === "d";
    const turn = Number(corner[4]) * (corner[1] === "in" ? -1 : 1);
    const way = (turn * Math.PI) / 180;
    const [back, on] = [before, after].map((slanted) =>
      slanted ? SLANTED : STRAIGHT,
    );
    return BESIDE.flatMap((n) => [
      put(before, -(n + 2) * back, 0, 0),
      put(
        after,
        Math.cos(way) * (n + 1) * on,
        -Math.sin(way) * (n + 1) * on,
        turn,
      ),
    ]);
  }
  if (
    !/^(wall|edge|hull|rampart)-/.test(piece.name) ||
    piece.name === "edge-tower"
  )
    return [];
  if (piece.category === "Roof") return [];
  const slanted = /^\w+-d-/.test(piece.name);
  const own = slanted ? SLANTED : STRAIGHT;
  // One end of these is at a deck, and is seen.
  const end = piece.name.match(/^(?:hull|rampart)-(start|end)-([od])$/);
  if (end)
    return BESIDE.map((n) => {
      const step = end[2] === "d" ? SLANTED : STRAIGHT;
      return put(
        end[2] === "d",
        (end[1] === "end" ? -n - 2 : n + 1) * step,
        0,
        0,
      );
    });
  const long = piece.name.endsWith("-half") ? 1 : 2;
  return BESIDE.flatMap((n) => [
    put(slanted, -(n + 1) * own, 0, 0),
    put(slanted, (long + n) * own, 0, 0),
  ]);
}

/** How near each point of a grid is to the first front face behind it. */
function depths(
  { vertices, indices }: Mesh,
  view: THREE.Matrix4,
  step: number,
): Float32Array {
  const seen = new Float32Array(SIDE * SIDE).fill(-Infinity);
  const at = (corner: number) =>
    new THREE.Vector3().fromArray(vertices, corner * 8).applyMatrix4(view);
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => at(indices[k + n]));
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    // It faces away.
    if (area <= 1e-6) continue;
    const cells = (axis: "x" | "y") => {
      const all = [a, b, c].map((p) => p[axis] / step + SIDE / 2);
      return [
        Math.max(0, Math.ceil(Math.min(...all))),
        Math.min(SIDE - 1, Math.floor(Math.max(...all))),
      ];
    };
    const [x0, x1] = cells("x");
    const [y0, y1] = cells("y");
    for (let i = x0; i <= x1; i++)
      for (let j = y0; j <= y1; j++) {
        const x = (i - SIDE / 2) * step;
        const y = (j - SIDE / 2) * step;
        const u = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / area;
        const v = ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = a.z + u * (b.z - a.z) + v * (c.z - a.z);
        seen[i * SIDE + j] = Math.max(seen[i * SIDE + j], z);
      }
  }
  return seen;
}

/** The views from which a face that the piece hides can be seen, with how many points of the view
 *  show it. A bay and a corner stand between two others, as on a map. */
export function holesOf(
  piece: IndoorPiece,
  parts: ReadonlyMap<string, BuiltPart>,
): { round: number; above: number; points: number }[] {
  const whole = meshOf(piece, parts, true);
  const box = boxOf(whole);
  const middle = box.min.map((v, k) => (v + box.max[k]) / 2);
  const size = Math.sqrt(
    box.min.reduce((sum, v, k) => sum + (box.max[k] - v) ** 2, 0),
  );
  const step = size / (SIDE - 2);
  const beside = neighboursOf(piece, parts);
  const [all, kept] = [whole, meshOf(piece, parts)].map((mesh) =>
    joined([mesh, ...beside]),
  );
  return viewsOf(piece).flatMap(([round, above]) => {
    const view = new THREE.Matrix4()
      .makeRotationX((above * Math.PI) / 180)
      .multiply(new THREE.Matrix4().makeRotationY((-round * Math.PI) / 180))
      .multiply(
        new THREE.Matrix4().makeTranslation(-middle[0], -middle[1], -middle[2]),
      );
    const [full, less] = [all, kept].map((mesh) => depths(mesh, view, step));
    let points = 0;
    for (let k = 0; k < full.length; k++)
      if (full[k] - less[k] > SAME) points++;
    return points > 0 ? [{ round, above, points }] : [];
  });
}

export const allHoles = (parts: ReadonlyMap<string, BuiltPart>) =>
  INDOOR_PIECES.flatMap((piece) =>
    holesOf(piece, parts).map(
      ({ round, above, points }) =>
        `${piece.name} from ${round} and ${above} above: ${points}`,
    ),
  );
