/**
 * The pieces of the mockup, built from the parts of the library. `mockup.json` says which part is
 * in the place of each entry of a piece, and the places come from the boxes of both.
 *
 * It proves that the parts are enough for every piece, and the first version of the pieces that
 * go into maps (#7495) can be made from it.
 */

import * as THREE from "three";
import { lathe, plane, prism, setPanels, strip } from "../indoor-kit/parts.js";
import kit from "../indoor-kit/pieces.json";
import resources from "../indoor-kit/resource-pieces.json";
import type { Vec3 } from "./generators";
import { type BuiltPart, SHEET, TURNS } from "./library";
import mockup from "./mockup.json";

/** A part in a piece, in the form of a piece in a unit's document. */
export interface PlacedPart {
  partId: string;
  position: Vec3;
  /** XYZ angles in radians. */
  rotation: Vec3;
  scale: Vec3;
}

/** One entry of a piece of the mockup, as `pieces.json` holds it. */
interface KitEntry {
  g: "strip" | "prism" | "lathe" | "plane" | "piece";
  name?: string;
  fx?: boolean;
  pos?: number[];
  rot?: number[];
  prof?: unknown;
  len?: number;
  ka?: number;
  rep?: number | { n: number; d: number[] };
}

/** An entry, the parts in its place, and what an entry and its parts look like. */
export interface Replaced {
  entry: KitEntry;
  /** Where the entry's own corners are, in the piece. */
  corners: THREE.Vector3[];
  placed: PlacedPart[];
}

type Stand =
  | string
  | { parts: string[]; turned?: true; mirrored?: true; move?: number[] };

const GENERATORS = { strip, prism, lathe, plane };
const KIT = {
  ...(kit.pieces as unknown as Record<string, { parts: KitEntry[] }>),
  ...(resources.pieces as unknown as Record<string, { parts: KitEntry[] }>),
};
const PROFILES: Record<string, unknown> = kit.profiles;
const NAMES: Record<string, string> = mockup.names;
const STANDS = mockup.pieces as Record<string, Stand[]>;

export const MOCKUP_PIECES = Object.keys(STANDS);
/** What the mockup calls a piece. */
export const kitName = (name: string) => NAMES[name] ?? name;

const QUARTER = new THREE.Matrix4().makeRotationY(Math.PI / 2);

function frameOf(entry: KitEntry, copy: number): THREE.Matrix4 {
  const [x = 0, y = 0, z = 0] = (entry.rot ?? []).map(
    (v) => (v * Math.PI) / 180,
  );
  const at = [0, 1, 2].map((k) => {
    const step = typeof entry.rep === "object" ? entry.rep.d[k] : 0;
    return (entry.pos?.[k] ?? 0) + step * copy;
  });
  return new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(x, y, z, "YXZ"))
    .setPosition(at[0], at[1], at[2]);
}

function placedAt(partId: string, matrix: THREE.Matrix4): PlacedPart {
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  matrix.decompose(position, turn, scale);
  const { x, y, z } = new THREE.Euler().setFromQuaternion(turn, "XYZ");
  const tidy = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  return {
    partId,
    position: position.toArray().map(tidy) as Vec3,
    rotation: [x, y, z].map(tidy) as Vec3,
    scale: scale.toArray().map(tidy) as Vec3,
  };
}

export const matrixOf = ({ position, rotation, scale }: PlacedPart) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(...scale),
  );

/** The entries of a piece with the parts in their place, those of pieces inside it too. */
export function replacedPiece(
  name: string,
  built: ReadonlyMap<string, BuiltPart>,
): Replaced[] {
  setPanels({
    elmos: SHEET.elmos,
    panels: Object.fromEntries(
      Object.entries(SHEET.panels).map(([id, [x, y, w, h]]) => [
        id,
        { x, y, w, h },
      ]),
    ),
  });
  const out: Replaced[] = [];
  const stands = [...STANDS[name]];
  for (const entry of KIT[kitName(name)].parts) {
    if (entry.fx) continue;
    if (entry.g === "piece") {
      const frame = frameOf(entry, 0);
      for (const inner of replacedPiece(entry.name as string, built))
        out.push({
          entry: inner.entry,
          corners: inner.corners.map((p) => p.clone().applyMatrix4(frame)),
          placed: inner.placed.map((part) =>
            placedAt(part.partId, frame.clone().multiply(matrixOf(part))),
          ),
        });
      continue;
    }
    const stand = stands.shift();
    if (stand === undefined) throw new Error(`${name} has an entry too many`);
    const {
      parts,
      turned,
      mirrored,
      move = [0, 0, 0],
    } = typeof stand === "string"
      ? { parts: stand ? stand.split(" + ") : [] }
      : stand;
    const raw = GENERATORS[entry.g]({
      ...entry,
      ...(typeof entry.prof === "string" ? { prof: PROFILES[entry.prof] } : {}),
    });
    const points: THREE.Vector3[] = [];
    for (let k = 0; k < raw.v.length; k += 8)
      points.push(new THREE.Vector3(raw.v[k], raw.v[k + 1], raw.v[k + 2]));
    const box = new THREE.Box3().setFromPoints(points);
    const copies = typeof entry.rep === "object" ? entry.rep.n : 1;
    for (let copy = 0; copy < copies; copy++) {
      const frame = frameOf(entry, copy);
      const placed: PlacedPart[] = [];
      let along = 0;
      for (const id of parts) {
        const part = built.get(id);
        if (!part) throw new Error(`${name} needs the part ${id}`);
        const { turn } = part.part;
        const middle = box.getCenter(new THREE.Vector3());
        const matrix = new THREE.Matrix4();
        const size = part.bbox.max.map((v) => v * 2);
        if (entry.g === "strip") {
          // Both are drawn from the wall line, so the frames are the same. The second arm of a
          // corner is cut at its start, and is the first one mirrored.
          middle.set(...part.middle);
          if (entry.ka) {
            middle.x = (entry.len as number) - middle.x;
            matrix.makeScale(-1, 1, 1);
          }
        } else {
          if (turned) matrix.copy(QUARTER);
          if (mirrored) matrix.makeScale(1, 1, -1);
          if (turn === "lie") middle.y = box.min.y + along + size[0] / 2;
          else {
            if (parts.length > 1) middle.x = box.min.x + along + size[0] / 2;
            middle.y = box.min.y + size[turn === "rib" ? 0 : 1] / 2;
          }
          along += size[0];
          if (turn) {
            const columns = TURNS[turn].map((c) => new THREE.Vector3(...c));
            matrix.makeBasis(columns[0], columns[1], columns[2]).transpose();
          }
        }
        const whole = frame
          .clone()
          .multiply(matrix.setPosition(middle))
          .premultiply(
            new THREE.Matrix4().makeTranslation(move[0], move[1], move[2]),
          );
        placed.push(placedAt(id, whole));
      }
      out.push({
        entry,
        corners: points.map((p) => p.clone().applyMatrix4(frame)),
        placed,
      });
    }
  }
  if (stands.length > 0) throw new Error(`${name} has an entry too few`);
  return out;
}

export const placedPiece = (
  name: string,
  built: ReadonlyMap<string, BuiltPart>,
): PlacedPart[] => replacedPiece(name, built).flatMap(({ placed }) => placed);

/** The corners of a part where a piece has it. */
export function cornersOf(part: BuiltPart, placed: PlacedPart) {
  const matrix = matrixOf(placed);
  const corners: THREE.Vector3[] = [];
  for (let k = 0; k < part.vertices.length; k += 8)
    corners.push(
      new THREE.Vector3(
        part.vertices[k],
        part.vertices[k + 1],
        part.vertices[k + 2],
      ).applyMatrix4(matrix),
    );
  return corners;
}
