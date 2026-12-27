import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { resolveConnections } from "./connectors";
import { emptyDocument, reduceDocument } from "./document";
import { cutGroups } from "./meshGroups";
import type { LegoPiece, LegoProject } from "./model";
import {
  getFixedPieceGeometry,
  type RawGeometry,
  type RawMesh,
} from "./rawGeometry";
import { framesAgree, worldMatrix } from "./reparent";
import { bakedPieces } from "./s3oBuild";
import {
  boxesMesh,
  geometryOf,
  meshPiece,
  NO_PARTS,
  unitOf,
} from "./splitFixtures";
import { splitPiece } from "./splitPiece";

/** A hull with a turret above it and a wheel beside it, in that order of
 *  groups. */
const MESH = boxesMesh("m", [
  { at: [0, 0, 0], half: 2 },
  { at: [0, 5, 1], half: 1 },
  { at: [4, -1, 0], half: 0.5 },
]);

function split(
  project: LegoProject,
  picked: number[] = [1],
): { project: LegoProject; raw: RawGeometry } {
  const cut = cutGroups(geometryOf([MESH]), "m", new Set(picked), {
    rest: "rest",
    cut: "cut",
  });
  if (!cut) throw new Error("not cut");
  const raw = geometryOf([MESH, cut.rest, cut.cut]);
  const meshes = {
    rest: raw.byId.get("rest") as RawMesh,
    cut: raw.byId.get("cut") as RawMesh,
  };
  return {
    project: splitPiece(project, NO_PARTS, "hull", "m", meshes, "new"),
    raw,
  };
}

function pieceOf(project: LegoProject, id: string): LegoPiece {
  return project.pieces.find((piece) => piece.id === id) as LegoPiece;
}

/** Every triangle an export of the unit would hold, in the unit's space. */
function exported(project: LegoProject, raw: RawGeometry): string[] {
  const { pieces } = bakedPieces(project, NO_PARTS, raw);
  const origin = (id: string | null): THREE.Vector3 =>
    id === null
      ? new THREE.Vector3()
      : origin(pieceOf(project, id).parentId).add(
          new THREE.Vector3(...(pieces.get(id)?.offset ?? [0, 0, 0])),
        );
  const out: string[] = [];
  for (const [id, { vertices, indices }] of pieces) {
    const at = origin(id);
    const corners = indices.map((index) => {
      const { pos, normal, uv } = vertices[index];
      const placed = at.clone().add(new THREE.Vector3(...pos));
      return [...placed.toArray(), ...normal, ...uv]
        .map((value) => (Math.round(value * 1e4) / 1e4 + 0).toFixed(4))
        .join(",");
    });
    for (let t = 0; t < corners.length; t += 3)
      out.push(corners.slice(t, t + 3).join(" "));
  }
  return out.sort();
}

const BEFORE = geometryOf([MESH]);
const hull = (over: Partial<LegoPiece> = {}) =>
  meshPiece(BEFORE, "hull", "m", over);

const TURNED: Partial<LegoPiece> = {
  position: [3, 4, 5],
  rotation: [0.4, -1.1, 0.7],
  scale: [1.5, 0.5, 2],
  pivot: [1, -2, 0.5],
};
const MIRRORED: Partial<LegoPiece> = { ...TURNED, scale: [-1.5, 0.5, 2] };
const FIXED: Partial<LegoPiece> = {
  uvFlip: true,
  uvMirror: true,
  normalsAngle: 40,
};

describe("splitting a piece", () => {
  it.each([
    ["as it was imported", {}],
    ["turned, scaled and turning about a point of its own", TURNED],
    ["mirrored", MIRRORED],
    ["with fixed textures and normals", FIXED],
  ])("leaves every triangle where it was on a piece %s", (_, over) => {
    const unit = unitOf([hull(over)]);
    const { project, raw } = split(unit, [1, 2]);
    expect(project.pieces).toHaveLength(3);
    const triangles = exported(project, raw);
    expect(triangles).toHaveLength(36);
    expect(triangles).toEqual(exported(unit, BEFORE));
  });

  it("hangs the new piece off the old one, turning about its own middle", () => {
    const { project } = split(unitOf([hull({ pivot: [1, 0, 0] })]));
    expect(pieceOf(project, "new")).toMatchObject({
      name: "hull2",
      parentId: "hull",
      meshId: "cut",
      pivot: [0, 5, 1],
      position: [-1, 5, 1],
      meshBox: { min: [-1, 4, 0], max: [1, 6, 2] },
    });
    expect(pieceOf(project, "hull")).toMatchObject({
      name: "hull",
      meshId: "rest",
      pivot: [1, 0, 0],
      meshBox: { min: [-2, -2, -2], max: [4.5, 2, 2] },
    });
  });

  it("leaves the children on the old piece, where they were", () => {
    const child = meshPiece(BEFORE, "child", "m", {
      parentId: "hull",
      position: [1, 2, 3],
    });
    const unit = unitOf([hull(TURNED), child]);
    const { project } = split(unit);
    expect(pieceOf(project, "child")).toEqual(child);
    expect(worldMatrix(project, "child")).toEqual(worldMatrix(unit, "child"));
  });

  it("leaves a duplicate that shares the mesh as it was", () => {
    const copy = meshPiece(BEFORE, "copy", "m", { position: [20, 0, 0] });
    const { project, raw } = split(unitOf([hull(), copy]));
    expect(pieceOf(project, "copy")).toEqual(copy);
    expect(raw.byId.get("m")?.iCount).toBe(MESH.indices.length);
  });

  it("keeps the record of the game and the fixes on both halves", () => {
    const kept: Partial<LegoPiece> = {
      lifted: {
        game: { name: "SF", archive: "sf.sdz" },
        member: "objects3d/tank.s3o",
        texture: { key: "a.dds", name: "a.dds" },
      },
      uvFlip: true,
      uvMirror: false,
      normalsAngle: 30,
    };
    const { project } = split(unitOf([hull(kept)]));
    expect(pieceOf(project, "hull")).toMatchObject(kept);
    expect(pieceOf(project, "new")).toMatchObject(kept);
  });

  it("does not copy what the old piece does", () => {
    const { project } = split(
      unitOf([
        hull({
          role: "body",
          ownMesh: { file: "tank.glb" },
          module: { id: "mod", instance: "one", fp: "there" },
          limits: { yaw: { min: -10, max: 10 } },
        }),
      ]),
    );
    const made = pieceOf(project, "new");
    expect(made.role).toBeUndefined();
    expect(made.limits).toBeUndefined();
    expect(made.ownMesh).toEqual({ file: "tank.glb" });
    expect(made.module).toEqual({ id: "mod", instance: "one" });
    expect(pieceOf(project, "hull").module?.fp).toBe("there");
  });

  it("frees a joined piece the smaller box would have moved, and no other", () => {
    // The turret is the top of the hull's box, and the bottom does not change.
    const joined = (id: string, to: "+y" | "-y") => {
      const half = 1;
      const face = to === "+y" ? 6 : -2;
      const raw = geometryOf([boxesMesh("cube", [{ at: [0, 0, 0], half }])]);
      return meshPiece(raw, id, "cube", {
        parentId: "hull",
        position: [1.25, to === "+y" ? face + half : face - half, 0],
        connection: { connector: to === "+y" ? "-y" : "+y", to },
      });
    };
    const unit = unitOf([hull(), joined("hat", "+y"), joined("foot", "-y")]);
    const { project } = split(unit);
    const { connection: _join, ...freed } = pieceOf(unit, "hat");
    expect(pieceOf(project, "hat")).toEqual(freed);
    expect(pieceOf(project, "foot")).toEqual(pieceOf(unit, "foot"));
  });

  it("keeps a join, and the old box it sits on, when no free transform holds it", () => {
    const raw = geometryOf([boxesMesh("cube", [{ at: [0, 0, 0], half: 1 }])]);
    const { project: unit } = resolveConnections(
      unitOf([
        hull({ scale: [3, 1, 1] }),
        meshPiece(raw, "hat", "cube", {
          parentId: "hull",
          scale: [1, 2, 3],
          connection: { connector: "-y", to: "+y", twist: 0.5 },
        }),
      ]),
      NO_PARTS,
    );
    const { project } = split(unit);
    expect(pieceOf(project, "hat")).toEqual(pieceOf(unit, "hat"));
    expect(pieceOf(project, "hull").meshBox).toEqual(
      pieceOf(unit, "hull").meshBox,
    );
    expect(pieceOf(project, "hull").meshId).toBe("rest");
    // The next edit works every join out again.
    const next = resolveConnections(project, NO_PARTS).project;
    expect(
      framesAgree(worldMatrix(next, "hat"), worldMatrix(unit, "hat")),
    ).toBe(true);
  });

  it("changes nothing when the piece has gone or draws another mesh now", () => {
    const gone = unitOf([]);
    expect(split(gone).project).toBe(gone);
    const other = unitOf([hull({ meshId: "other" })]);
    expect(split(other).project).toBe(other);
  });

  it.each([
    ["flipped UVs", { uvFlip: true }],
    ["normals worked out again", { normalsAngle: 40 }],
  ])("draws all of a piece with %s again after an undo", (_, fix) => {
    const unit = unitOf([hull(fix)]);
    const { project, raw } = split(unit);
    const drawn = (shown: LegoProject) =>
      (getFixedPieceGeometry(raw, pieceOf(shown, "hull"))?.getIndex()?.count ??
        0) / 3;
    expect(drawn(project)).toBe(24);
    expect(drawn(unit)).toBe(36);
    expect(drawn(project)).toBe(24);
  });

  it("is one step of undo, and the old mesh is there to go back to", () => {
    const unit = unitOf([hull(TURNED)]);
    const { project, raw } = split(unit);
    const opened = reduceDocument(emptyDocument, {
      type: "open",
      project: unit,
    });
    const done = reduceDocument(opened, {
      type: "edit",
      change: () => project,
      at: 1,
      alone: true,
    });
    const undone = reduceDocument(done, { type: "undo" });
    expect(undone.project?.pieces).toEqual(unit.pieces);
    expect(exported(undone.project as LegoProject, raw)).toEqual(
      exported(unit, BEFORE),
    );
    const redone = reduceDocument(undone, { type: "redo" });
    expect(redone.project?.pieces).toEqual(project.pieces);
  });
});
