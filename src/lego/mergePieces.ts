/**
 * Making several imported pieces one (#7281), the opposite of `splitPiece.ts`.
 *
 * `mergePieces` works out the new mesh and the whole edited document without
 * changing anything. The caller writes the mesh (`addMeshes`) and makes the
 * edit after. The merged piece names a new mesh, so the old ones are still in
 * the file for undo and for a duplicate that shares one.
 */

import { t } from "@lingui/core/macro";
import * as THREE from "three";

import { unitAtlas } from "./atlas";
import { freeMovedJoins, freePiece, transformOf } from "./connectors";
import { openedFrom } from "./liftPiece";
import { loadoutPieceIds } from "./loadouts";
import type { NewMesh } from "./meshGroups";
import { withoutDanglingTwins } from "./mirror";
import {
  isEffectivelyHidden,
  type LegoPiece,
  type LegoProject,
  pieceById,
  pieceTextures,
} from "./model";
import type { LoadedPack } from "./pack";
import {
  FLOATS_PER_VERTEX,
  getFixedPieceGeometry,
  type RawGeometry,
  type RawMesh,
  rawGeometryOf,
} from "./rawGeometry";
import { localFromWorld, worldMatrix } from "./reparent";
import { sameGame } from "./unitGame";

/** What a module instance is recorded as once some of it was merged with a
 *  piece from outside it. The prefix is the one `isGeneratedModule` knows, so
 *  nothing offers to update it. */
const MERGED_ID = "generated:merged";

/**
 * The selected pieces a merge takes: those that draw an imported mesh. A part
 * and a generated shape are a name or a set of numbers rather than a mesh, and
 * a mesh with no triangles is an emit point, so those stay as they are.
 */
export function mergeable(
  project: LegoProject,
  raw: RawGeometry | null,
  pieceIds: string[],
): LegoPiece[] {
  return pieceIds.flatMap((id) => {
    const piece = pieceById(project, id);
    const mesh = piece?.meshId ? raw?.byId.get(piece.meshId) : undefined;
    return piece && mesh && mesh.iCount > 0 ? [piece] : [];
  });
}

/** The piece a merge keeps unless the game maker says otherwise: the root,
 *  which can never go, or else the one selected last. */
export function defaultKept(
  project: LegoProject,
  pieces: LegoPiece[],
): string | undefined {
  return (
    pieces.find((piece) => piece.id === project.rootPieceId) ?? pieces.at(-1)
  )?.id;
}

/** Why these pieces cannot be one, or null when they can. */
export function mergeRefusal(
  project: LegoProject,
  pack: LoadedPack,
  pieces: LegoPiece[],
): string | null {
  // A hidden piece would come into view as part of one that is not.
  const hidden = pieces.find((piece) => isEffectivelyHidden(project, piece.id));
  if (hidden) {
    const pieceName = hidden.name;
    return t`${pieceName} is hidden. Show it first.`;
  }

  const owned = loadoutPieceIds(project);
  const inLoadout = pieces.find((piece) => owned.has(piece.id));
  const inAll = pieces.find((piece) => !owned.has(piece.id));
  if (inLoadout && inAll) {
    const loadoutPiece = inLoadout.name;
    const sharedPiece = inAll.name;
    return t`${loadoutPiece} is only in this loadout and ${sharedPiece} is in all of them.`;
  }

  const games = pieces.flatMap((piece) => {
    const from =
      piece.lifted ?? (piece.ownMesh ? undefined : openedFrom(project));
    return from ? [{ pieceName: piece.name, game: from.game }] : [];
  });
  const other = games.find(({ game }) => !sameGame(game, games[0].game));
  if (other) {
    const firstPiece = games[0].pieceName;
    const firstGame = games[0].game.name;
    const otherPiece = other.pieceName;
    const otherGame = other.game.name;
    return t`${firstPiece} is from ${firstGame} and ${otherPiece} is from ${otherGame}.`;
  }

  // A unit opened from a model draws every piece with its own pair, as
  // `pieceMaterials` does.
  if (project.imported) return null;
  const drawn = new Map<string, LegoPiece>();
  for (const piece of pieces) {
    const own = pieceTextures(piece);
    const key = own ? `${own.texture?.key}|${own.texture2?.key}` : "unit";
    if (!drawn.has(key)) drawn.set(key, piece);
  }
  if (drawn.size < 2) return null;
  const list = [...drawn.values()]
    .map((piece) => {
      const own = pieceTextures(piece);
      const textures = own
        ? [own.texture?.name, own.texture2?.name].filter(Boolean).join(" + ")
        : unitAtlas(project, pack.library.atlases).texture;
      return `${piece.name} (${textures})`;
    })
    .join(", ");
  return t`These draw with different textures: ${list}.`;
}

/** Whether two places are the same but for rounding. Far tighter than
 *  `framesAgree`, because the point is that nothing moves at all. */
function samePlace(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  const near = (from: number, to: number, least: number) => {
    const was = a.elements.slice(from, to);
    const size = Math.max(least, ...was.map(Math.abs));
    return was.every(
      (value, i) => Math.abs(value - b.elements[from + i]) <= size * 1e-6,
    );
  };
  return near(0, 12, 0) && near(12, 16, 1);
}

/** The piece hung off `parentId`, standing at `world`. */
function hang(
  project: LegoProject,
  owned: ReadonlySet<string>,
  pieceId: string,
  parentId: string,
  world: THREE.Matrix4,
): LegoProject {
  const place = transformOf(localFromWorld(project, parentId, world, false));
  return {
    ...project,
    pieces: project.pieces.map((piece) => {
      if (piece.id !== pieceId) return piece;
      // A body plan places a bone against its own parent bone, so the piece
      // leaves the plan, as `reparentPiece` has it.
      const { bone: _left, ...rest } = freePiece(piece);
      return {
        ...rest,
        ...place,
        parentId,
        ...(owned.has(pieceId) && !owned.has(parentId)
          ? { inLoadout: true as const }
          : {}),
      };
    }),
  };
}

/**
 * The document with the pieces in `gone` taken out and everything that hung off
 * them standing where it was. What hung off one now hangs off the kept piece.
 * The kept piece itself, and a piece it hangs under, go to the nearest parent
 * that stays, because a piece cannot hang off what it carries.
 */
function withoutMerged(
  project: LegoProject,
  gone: ReadonlySet<string>,
  keptId: string,
): LegoProject {
  const owned = loadoutPieceIds(project);
  const above: LegoPiece[] = [];
  for (
    let piece = pieceById(project, keptId);
    piece && !above.includes(piece);
    piece = piece.parentId ? pieceById(project, piece.parentId) : undefined
  )
    above.unshift(piece);

  let next = project;
  let stays = project.rootPieceId;
  for (const piece of above) {
    if (gone.has(piece.id)) continue;
    if (piece.parentId && gone.has(piece.parentId)) {
      const world = worldMatrix(project, piece.id);
      next = hang(next, owned, piece.id, stays, world);
    }
    stays = piece.id;
  }
  for (const piece of project.pieces) {
    if (gone.has(piece.id) || above.includes(piece)) continue;
    if (!piece.parentId || !gone.has(piece.parentId)) continue;
    const world = worldMatrix(project, piece.id);
    next = hang(next, owned, piece.id, keptId, world);
  }
  return {
    ...next,
    pieces: next.pieces.filter((piece) => !gone.has(piece.id)),
  };
}

/**
 * The pieces' triangles in one mesh, in the kept piece's own space. Each piece
 * is read with its texture and normal fixes worked in. `place` takes a piece's
 * space to the kept piece's, or is null for one whose numbers stay as they are.
 */
function mergedMesh(
  raw: RawGeometry,
  pieces: { piece: LegoPiece; place: THREE.Matrix4 | null }[],
  pivot: LegoPiece["pivot"],
  id: string,
): NewMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const to = new THREE.Vector3(...(pivot ?? [0, 0, 0]));
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  for (const { piece, place } of pieces) {
    const geometry = getFixedPieceGeometry(raw, piece);
    const index = geometry?.getIndex();
    if (!geometry || !index) continue;
    const position = geometry.getAttribute("position");
    const normals = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const from = new THREE.Vector3(...(piece.pivot ?? [0, 0, 0]));
    const turned = place && new THREE.Matrix3().getNormalMatrix(place);
    const mirrored = place !== null && place.determinant() < 0;

    const renumbered = new Map<number, number>();
    const vertex = (was: number): number => {
      const known = renumbered.get(was);
      if (known !== undefined) return known;
      const now = vertices.length / FLOATS_PER_VERTEX;
      renumbered.set(was, now);
      point.fromBufferAttribute(position, was);
      normal.fromBufferAttribute(normals, was);
      if (place && turned) {
        point.sub(from).applyMatrix4(place).add(to);
        normal.applyMatrix3(turned).normalize();
      }
      vertices.push(
        ...point.toArray(),
        ...normal.toArray(),
        uv.getX(was),
        uv.getY(was),
      );
      return now;
    };
    for (let at = 0; at + 2 < index.count; at += 3) {
      const [a, b, c] = [0, 1, 2].map((n) => vertex(index.getX(at + n)));
      // Mirroring turns a triangle inside out, so its corners go the other way.
      indices.push(a, ...(mirrored ? [c, b] : [b, c]));
    }
  }
  return {
    id,
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
  };
}

/** The kept piece drawing the merged mesh, with the records that hold for all
 *  of it. */
function mergedPiece(
  kept: LegoPiece,
  pieces: LegoPiece[],
  mesh: RawMesh,
): LegoPiece {
  const {
    uvFlip: _flip,
    uvMirror: _mirror,
    normalsAngle: _angle,
    lifted: _lifted,
    ownMesh,
    ...rest
  } = kept;
  const lifted = kept.lifted ?? pieces.find((piece) => piece.lifted)?.lifted;
  // The mesh is the game maker's own, and so can be shared, only when all of it
  // is.
  const allOwn = pieces.every((piece) => piece.ownMesh && !piece.lifted);
  return {
    ...rest,
    meshId: mesh.id,
    meshBox: mesh.bbox,
    ...(lifted ? { lifted } : {}),
    ...(ownMesh && allOwn ? { ownMesh } : {}),
  };
}

/**
 * The document with module instances that lost or took in geometry no longer
 * tied to their module, whose update would bring the old pieces back. Each
 * stays an instance, because its animations are per instance.
 */
function withoutModules(
  project: LegoProject,
  pieces: LegoPiece[],
): LegoProject {
  const instances = new Set(pieces.map((piece) => piece.module?.instance));
  if (instances.size < 2) return project;
  return {
    ...project,
    pieces: project.pieces.map((piece) =>
      piece.module && instances.has(piece.module.instance)
        ? {
            ...piece,
            module: { id: MERGED_ID, instance: piece.module.instance },
          }
        : piece,
    ),
  };
}

function wouldChange(project: LegoProject, pieceId: string): string {
  const pieceName = pieceById(project, pieceId)?.name ?? "";
  return t`${pieceName} would change shape. Merge into another piece instead.`;
}

/** The document with the pieces merged into `mesh`, or why that would move
 *  something. */
function mergedOn(
  project: LegoProject,
  pack: LoadedPack,
  pieces: LegoPiece[],
  keptId: string,
  mesh: RawMesh,
): { project: LegoProject } | { refused: string } {
  const gone = new Set(pieces.map((piece) => piece.id));
  gone.delete(keptId);
  const bare = withoutMerged(project, gone, keptId);
  const drawn = withoutModules(
    {
      ...bare,
      pieces: bare.pieces.map((piece) =>
        piece.id === keptId ? mergedPiece(piece, pieces, mesh) : piece,
      ),
    },
    pieces,
  );
  const merged = withoutDanglingTwins(freeMovedJoins(drawn, pack));

  // A piece turned under a parent with a different size on each axis is skewed,
  // which a position, a turn and a scale cannot say under another parent.
  const moved = merged.pieces.find(
    ({ id }) =>
      !samePlace(
        // The mesh has already taken up any difference in the kept piece.
        worldMatrix(id === keptId ? bare : project, id),
        worldMatrix(merged, id),
      ),
  );
  return moved
    ? { refused: wouldChange(project, moved.id) }
    : { project: merged };
}

/**
 * The mesh and the document that make `pieces` one piece, or why they cannot
 * be. Nothing moves. `chosenId` keeps its name, its parent and its turning
 * point, unless the root is one of them. The root can never go.
 */
export function mergePieces(
  project: LegoProject,
  pack: LoadedPack,
  raw: RawGeometry,
  pieceIds: string[],
  chosenId: string,
  meshId: string,
): { project: LegoProject; mesh: NewMesh } | { refused: string } {
  const pieces = mergeable(project, raw, pieceIds);
  const refused = mergeRefusal(project, pack, pieces);
  if (refused) return { refused };
  const keptId = pieces.some((piece) => piece.id === project.rootPieceId)
    ? project.rootPieceId
    : chosenId;
  const gone = new Set(pieces.map((piece) => piece.id));
  gone.delete(keptId);
  const keptWas = worldMatrix(project, keptId);
  const keptAt = worldMatrix(withoutMerged(project, gone, keptId), keptId);
  // A piece with no size has no inside to put the others in.
  if (keptAt.determinant() === 0) {
    return { refused: wouldChange(project, keptId) };
  }
  const intoKept = keptAt.clone().invert();
  const mesh = mergedMesh(
    raw,
    pieces.map((piece) => ({
      piece,
      place:
        piece.id === keptId && samePlace(keptWas, keptAt)
          ? null
          : intoKept.clone().multiply(worldMatrix(project, piece.id)),
    })),
    pieceById(project, keptId)?.pivot,
    meshId,
  );
  const measured = rawGeometryOf(meshId, mesh.vertices, mesh.indices).byId.get(
    meshId,
  ) as RawMesh;

  const here = mergedOn(project, pack, pieces, keptId, measured);
  if ("refused" in here) return here;
  const owned = loadoutPieceIds(project);
  if (!project.loadouts || owned.has(keptId)) {
    return { project: here.project, mesh };
  }

  // The parts of a loadout that is not on screen hang off the same pieces.
  const chassis = project.pieces.filter((piece) => !owned.has(piece.id));
  const loadouts: LegoProject["loadouts"] = [];
  for (const loadout of project.loadouts) {
    if (!loadout.content) {
      loadouts.push(loadout);
      continue;
    }
    const parked = new Set(loadout.content.pieces.map((piece) => piece.id));
    const there = mergedOn(
      { ...project, pieces: [...chassis, ...loadout.content.pieces] },
      pack,
      pieces,
      keptId,
      measured,
    );
    if ("refused" in there) return there;
    loadouts.push({
      ...loadout,
      content: {
        ...loadout.content,
        pieces: there.project.pieces.filter((piece) => parked.has(piece.id)),
      },
    });
  }
  return { project: { ...here.project, loadouts }, mesh };
}
