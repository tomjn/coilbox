/**
 * The pieces of indoor maps as built in compound parts (issue #7495), so that an author can open
 * one and make a version of their own. They are made of the indoor library's parts, from the same
 * description as the features that go into maps.
 *
 * They are not among the starter modules, because the unit generator picks its turrets and legs
 * from those.
 */

import * as THREE from "three";
import { pieceConnectors } from "./connectors";
import {
  featureName,
  INDOOR_PIECES,
  type IndoorPart,
  type IndoorPiece,
} from "./indoorPieces";
import {
  LEGO_SCHEMA_VERSION,
  type LegoMount,
  type LegoPiece,
  type LegoProject,
  uniquePieceName,
} from "./model";
import type { LoadedPack } from "./pack";
import { quaternionFromEuler } from "./portableRotation";

/** The date that each of them carries, so that its document never changes by itself. */
const AUTHORED = "2026-12-30T00:00:00.000Z";

const RADIANS = Math.PI / 180;

function pieceOf(
  { part, at, turn = [0, 0, 0], mirror }: IndoorPart,
  id: string,
  parentId: string,
  name: string,
): LegoPiece {
  return {
    id,
    name,
    parentId,
    partId: part,
    position: [...at],
    rotation: [turn[0] * RADIANS, turn[1] * RADIANS, turn[2] * RADIANS],
    scale: [mirror ? -1 : 1, 1, 1],
  };
}

/** The lowest connector of the largest part, which is where most pieces stand on something. */
function mountOf(pack: LoadedPack, pieces: LegoPiece[]): LegoMount | null {
  const size = ({ partId }: LegoPiece) => {
    const [x, y, z] = pack.byId.get(partId ?? "")?.bbox.max ?? [0, 0, 0];
    return x * y * z;
  };
  const largest = pieces.reduce((best, piece) =>
    size(piece) > size(best) ? piece : best,
  );
  const turn = quaternionFromEuler(largest.rotation);
  const height = (position: readonly number[]) =>
    new THREE.Vector3(...position)
      .multiply(new THREE.Vector3(...largest.scale))
      .applyQuaternion(turn).y;
  const [first, ...others] = pieceConnectors(pack, largest);
  if (!first) return null;
  const lowest = others.reduce(
    (best, one) => (height(one.position) < height(best.position) ? one : best),
    first,
  );
  return { piece: largest.id, connector: lowest.id };
}

function moduleOf(pack: LoadedPack, piece: IndoorPiece): LegoProject | null {
  if (!piece.parts.every(({ part }) => pack.byId.has(part))) return null;
  const id = `builtin.indoor.${piece.name}`;
  const name = uniquePieceName(piece.name, []);
  // An empty piece at the origin holds the parts, so that they move and turn as one.
  const root: LegoPiece = {
    id: `${id}.0`,
    name,
    parentId: null,
    partId: null,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  const taken = new Set([name]);
  const parts = piece.parts.map((part, k) => {
    const own = uniquePieceName(part.part, taken);
    taken.add(own);
    return pieceOf(part, `${id}.${k + 1}`, root.id, own);
  });
  const mount = mountOf(pack, parts);
  return {
    schemaVersion: LEGO_SCHEMA_VERSION,
    id,
    name: piece.label,
    unitName: featureName(piece.name),
    packId: pack.manifest.id,
    packVersion: pack.manifest.version,
    createdAt: AUTHORED,
    updatedAt: AUTHORED,
    rootPieceId: root.id,
    pieces: [root, ...parts],
    ...(mount ? { mount } : {}),
    category: piece.category,
    ...(piece.tags.length > 0 ? { tags: [...piece.tags] } : {}),
  };
}

const built = new WeakMap<LoadedPack, LegoProject[]>();

/** The indoor pieces that this library has all parts of. Another library has none. */
export function indoorModules(pack: LoadedPack): LegoProject[] {
  const cached = built.get(pack);
  if (cached) return cached;
  const modules = INDOOR_PIECES.flatMap((piece) => moduleOf(pack, piece) ?? []);
  built.set(pack, modules);
  return modules;
}
