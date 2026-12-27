import { describe, expect, it } from "vitest";

import { emptyDocument, reduceDocument } from "./document";
import { addLoadout, switchLoadout } from "./loadouts";
import { defaultKept, mergeable, mergePieces } from "./mergePieces";
import { cutGroups } from "./meshGroups";
import type { LegoLifted, LegoPiece, LegoProject } from "./model";
import { moduleUpdates } from "./moduleUpdates";
import type { RawMesh } from "./rawGeometry";
import { worldMatrix } from "./reparent";
import {
  boxesMesh,
  exported,
  geometryOf,
  meshPiece,
  NO_PARTS,
  pieceOf,
  unitOf,
} from "./splitFixtures";
import { splitPiece } from "./splitPiece";

const MESHES = [
  boxesMesh("a", [{ at: [0, 0, 0], half: 2 }]),
  boxesMesh("b", [{ at: [1, 0, 0], half: 1 }]),
  boxesMesh("c", [{ at: [0, 2, 0], half: 0.5 }]),
];
const RAW = geometryOf(MESHES);
const piece = (id: string, mesh: string, over: Partial<LegoPiece> = {}) =>
  meshPiece(RAW, id, mesh, over);

function tryMerge(project: LegoProject, ids: string[], kept: string) {
  return mergePieces(project, NO_PARTS, RAW, ids, kept, "new");
}

function merge(project: LegoProject, ids: string[], kept: string) {
  const made = tryMerge(project, ids, kept);
  if ("refused" in made) throw new Error(made.refused);
  return { project: made.project, raw: geometryOf([...MESHES, made.mesh]) };
}

/** Every number of a place, close enough to compare. */
const place = (project: LegoProject, id: string) =>
  worldMatrix(project, id).elements.map((n) => Number(n.toFixed(6)) + 0);

/**
 * Whether two exports hold the same triangles. They are read to four places, so
 * two readings of one number can be a step apart.
 */
function expectSameTriangles(after: string[], before: string[]) {
  const numbers = (triangle: string) => triangle.split(/[ ,]/).map(Number);
  const left = before.map(numbers);
  expect(after).toHaveLength(before.length);
  for (const triangle of after.map(numbers)) {
    const at = left.findIndex((other) =>
      other.every((value, i) => Math.abs(value - triangle[i]) < 1.5e-4),
    );
    expect(at, `no triangle at ${triangle}`).toBeGreaterThanOrEqual(0);
    left.splice(at, 1);
  }
}

/** Merges, and checks that the picture and every piece left stay put. */
function mergeInPlace(project: LegoProject, ids: string[], kept: string) {
  const merged = merge(project, ids, kept);
  expectSameTriangles(
    exported(merged.project, merged.raw),
    exported(project, RAW),
  );
  for (const { id } of merged.project.pieces)
    expect(place(merged.project, id)).toEqual(place(project, id));
  expect(merged.project.pieces).toHaveLength(
    project.pieces.length - ids.length + 1,
  );
  return merged;
}

const TURNED: Partial<LegoPiece> = {
  position: [3, 4, 5],
  rotation: [0.4, -1.1, 0.7],
  scale: [1.5, 0.5, 2],
  pivot: [1, -2, 0.5],
};
const MIRRORED: Partial<LegoPiece> = { ...TURNED, scale: [-1.5, 0.5, 2] };

describe("merging pieces", () => {
  it.each<[string, Partial<LegoPiece>, Partial<LegoPiece>]>([
    ["as they were imported", {}, { position: [5, 0, 0] }],
    ["one turned and scaled", {}, TURNED],
    ["the kept one turned and scaled", TURNED, { rotation: [0, 0.3, 0] }],
    ["one mirrored", {}, MIRRORED],
    ["the kept one mirrored", MIRRORED, { position: [1, 1, 1] }],
    ["both mirrored", MIRRORED, { scale: [1, 1, -1] }],
    ["one with flipped UVs", {}, { ...TURNED, uvFlip: true }],
    ["the kept one with mirrored UVs", { uvMirror: true }, TURNED],
    ["one with new normals", {}, { ...MIRRORED, normalsAngle: 100 }],
    ["the kept one with new normals", { ...TURNED, normalsAngle: 100 }, {}],
  ])("leaves every triangle where it was, with %s", (_, a, b) => {
    const unit = unitOf([piece("a", "a", a), piece("b", "b", b)]);
    const { project } = mergeInPlace(unit, ["a", "b"], "a");
    const { meshId, uvFlip, uvMirror, normalsAngle } = pieceOf(project, "a");
    expect({ meshId, uvFlip, uvMirror, normalsAngle }).toEqual({
      meshId: "new",
    });
  });

  it("keeps the name, parent and turning point of the chosen piece", () => {
    const kept = piece("b", "b", { ...TURNED, parentId: "arm" });
    const unit = unitOf([
      piece("a", "a"),
      piece("arm", "c", { position: [0, 9, 0] }),
      kept,
    ]);
    const { project } = mergeInPlace(unit, ["a", "b"], "b");
    const { meshId: _m, meshBox, ...rest } = pieceOf(project, "b");
    const { meshId: _was, meshBox: _box, ...before } = kept;
    expect(rest).toEqual(before);
    // The box is measured round all of it.
    expect(meshBox).not.toEqual(RAW.byId.get("b")?.bbox);
  });

  it("hangs the children of every piece off the merged one, in place", () => {
    const unit = unitOf([
      piece("a", "a"),
      piece("b", "b", { position: [5, 1, 0], rotation: [0, 1, 0] }),
      piece("onA", "c", { parentId: "a", position: [0, 3, 0] }),
      piece("onB", "c", { ...MIRRORED, parentId: "b" }),
      piece("under", "c", { parentId: "onB", position: [1, 0, 0] }),
    ]);
    const { project } = mergeInPlace(unit, ["a", "b"], "a");
    expect(pieceOf(project, "onA")).toEqual(pieceOf(unit, "onA"));
    expect(pieceOf(project, "onB").parentId).toBe("a");
    expect(pieceOf(project, "under")).toEqual(pieceOf(unit, "under"));
  });

  it("merges a piece into its parent and a parent into its child", () => {
    const unit = unitOf([
      piece("a", "a", { position: [1, 2, 3], rotation: [0, 0.5, 0] }),
      piece("b", "b", { parentId: "a", position: [4, 0, 0] }),
      piece("c", "c", { parentId: "b", rotation: [1, 0, 0] }),
    ]);
    const up = mergeInPlace(unit, ["a", "b"], "a").project;
    expect(pieceOf(up, "c").parentId).toBe("a");
    const down = mergeInPlace(unit, ["a", "b", "c"], "c").project;
    expect(pieceOf(down, "c").parentId).toBe("root");
  });

  it("leaves a piece between two merged ones carrying the kept one", () => {
    const unit = unitOf([
      piece("a", "a", { position: [1, 0, 0] }),
      piece("between", "c", { parentId: "a", position: [0, 3, 0] }),
      piece("b", "b", { parentId: "between", rotation: [0, 0, 1] }),
    ]);
    const { project } = mergeInPlace(unit, ["a", "b"], "b");
    expect(pieceOf(project, "between").parentId).toBe("root");
    expect(pieceOf(project, "b").parentId).toBe("between");
  });

  it("always keeps the root", () => {
    const base = unitOf([piece("b", "b", { position: [4, 0, 0] })]);
    const unit = {
      ...base,
      pieces: base.pieces.map((p) =>
        p.id === "root"
          ? { ...piece("root", "a"), name: p.name, parentId: null }
          : p,
      ),
    };
    expect(defaultKept(unit, mergeable(unit, RAW, ["root", "b"]))).toBe("root");
    const { project } = merge(unit, ["root", "b"], "b");
    expect(project.pieces.map((p) => p.id)).toEqual(["root"]);
    expect(defaultKept(unit, [piece("a", "a"), piece("b", "b")])).toBe("b");
  });

  it("leaves out parts, shapes, empty pieces and emit points", () => {
    const flare = boxesMesh("flare", [{ at: [0, 0, 0], half: 1 }]);
    const raw = geometryOf([
      ...MESHES,
      { ...flare, indices: new Uint32Array() },
    ]);
    const unit = unitOf([
      piece("a", "a"),
      piece("part", "a", { meshId: undefined, partId: "brick" }),
      piece("empty", "a", { meshId: undefined }),
      meshPiece(raw, "flare", "flare"),
      piece("lost", "gone"),
    ]);
    const ids = unit.pieces.map((p) => p.id);
    expect(mergeable(unit, raw, ids).map((p) => p.id)).toEqual(["a"]);
  });

  it("leaves a duplicate that shares a mesh as it was", () => {
    const copy = piece("copy", "b", { position: [20, 0, 0] });
    const unit = unitOf([piece("a", "a"), piece("b", "b"), copy]);
    const { project } = mergeInPlace(unit, ["a", "b"], "a");
    expect(pieceOf(project, "copy")).toEqual(copy);
  });

  it("frees a joined piece it would have moved, and no other", () => {
    const joined = (id: string, to: "+y" | "-y") => {
      const cube = geometryOf([
        boxesMesh("cube", [{ at: [0, 0, 0], half: 1 }]),
      ]);
      return meshPiece(cube, id, "cube", {
        parentId: "a",
        position: [0, to === "+y" ? 3 : -3, 0],
        connection: { connector: to === "+y" ? "-y" : "+y", to },
      });
    };
    // `b` goes above `a`, so only the top of the box moves.
    const unit = unitOf([
      piece("a", "a"),
      piece("b", "b", { position: [-1, 8, 0] }),
      joined("hat", "+y"),
      joined("foot", "-y"),
    ]);
    const { project } = merge(unit, ["a", "b"], "a");
    expect(pieceOf(project, "hat").connection).toBeUndefined();
    expect(place(project, "hat")).toEqual(place(unit, "hat"));
    expect(pieceOf(project, "foot")).toEqual(pieceOf(unit, "foot"));
    // And one joined to a piece that goes.
    const other = merge(unit, ["b", "a"], "b").project;
    expect(pieceOf(other, "foot")).toMatchObject({ parentId: "b" });
    expect(pieceOf(other, "foot").connection).toBeUndefined();
    expect(place(other, "foot")).toEqual(place(unit, "foot"));
  });

  it("refuses when a child could not keep its shape", () => {
    const unit = unitOf([
      piece("a", "a", { scale: [3, 1, 1] }),
      piece("b", "b"),
      piece("child", "c", { parentId: "b", rotation: [0, 0, 0.6] }),
    ]);
    expect(tryMerge(unit, ["a", "b"], "a")).toEqual({
      refused: "child would change shape. Merge into another piece instead.",
    });
    mergeInPlace(unit, ["a", "b"], "b");
  });

  it("lets go of a twin that went", () => {
    const unit = unitOf([
      piece("a", "a", { twin: "b" }),
      piece("b", "b", { twin: "a" }),
    ]);
    const { project } = mergeInPlace(unit, ["a", "b"], "a");
    expect(pieceOf(project, "a").twin).toBeUndefined();
  });

  it("is one step of undo, and the old meshes are there to go back to", () => {
    const unit = unitOf([piece("a", "a"), piece("b", "b", TURNED)]);
    const { project, raw } = merge(unit, ["a", "b"], "a");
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
    expect(undone.project).toBe(unit);
    expect(exported(unit, raw)).toEqual(exported(unit, RAW));
    expect(reduceDocument(undone, { type: "redo" }).project).toBe(project);
  });

  it("puts back what a split took apart", () => {
    const both = boxesMesh("both", [
      { at: [0, 0, 0], half: 2 },
      { at: [0, 5, 1], half: 1 },
    ]);
    const whole = geometryOf([both]);
    const unit = unitOf([meshPiece(whole, "hull", "both", MIRRORED)]);
    const cut = cutGroups(whole, "both", new Set([1]), {
      rest: "rest",
      cut: "cut",
    });
    if (!cut) throw new Error("not cut");
    const halves = geometryOf([both, cut.rest, cut.cut]);
    const split = splitPiece(
      unit,
      NO_PARTS,
      "hull",
      "both",
      {
        rest: halves.byId.get("rest") as RawMesh,
        cut: halves.byId.get("cut") as RawMesh,
      },
      "turret",
    );
    const ids = ["hull", "turret"];
    const made = mergePieces(split, NO_PARTS, halves, ids, "hull", "new");
    if ("refused" in made) throw new Error(made.refused);
    expectSameTriangles(
      exported(made.project, geometryOf([made.mesh])),
      exported(unit, whole),
    );
    const { meshId: _new, ...hull } = pieceOf(made.project, "hull");
    const { meshId: _old, ...was } = pieceOf(unit, "hull");
    expect(hull).toEqual(was);
  });
});

const lifted = (texture: string, game = "SF"): LegoLifted => ({
  game: { name: game, archive: `${game}.sdz` },
  member: "objects3d/tank.s3o",
  texture: { key: `${texture}-key`, name: texture },
});

describe("pieces that cannot be one", () => {
  const atlas = { ...unitOf([]), atlas: "lego.png" };
  const withAtlas = (pieces: LegoPiece[]): LegoProject => ({
    ...atlas,
    pieces: [...atlas.pieces, ...pieces],
  });
  const refusal = (project: LegoProject) => {
    const made = tryMerge(project, ["a", "b"], "a");
    return "refused" in made ? made.refused : null;
  };

  it("names the textures when they differ", () => {
    expect(
      refusal(
        withAtlas([
          piece("a", "a", { lifted: lifted("a.dds") }),
          piece("b", "b", { lifted: lifted("b.dds") }),
        ]),
      ),
    ).toBe("These draw with different textures: a (a.dds), b (b.dds).");
  });

  it("compares a piece with no texture of its own by the unit's", () => {
    const own = { lifted: lifted("a.dds") };
    expect(refusal(withAtlas([piece("a", "a", own), piece("b", "b")]))).toBe(
      "These draw with different textures: a (a.dds), b (lego.png).",
    );
    expect(refusal(withAtlas([piece("a", "a"), piece("b", "b")]))).toBeNull();
  });

  it("refuses two games, whatever the texture", () => {
    expect(
      refusal(
        withAtlas([
          piece("a", "a", { lifted: lifted("a.dds") }),
          piece("b", "b", { lifted: lifted("a.dds", "XTA") }),
        ]),
      ),
    ).toBe("a is from SF and b is from XTA.");
  });

  it("refuses a hidden piece, which would come into view", () => {
    expect(
      refusal(unitOf([piece("a", "a"), piece("b", "b", { hidden: true })])),
    ).toBe("b is hidden. Show it first.");
  });
});

describe("the records of a merged piece", () => {
  it("keeps the game a piece came from, whichever piece is kept", () => {
    const from = lifted("a.dds");
    const own = { file: "x.glb", texture: from.texture };
    const unit = unitOf([
      piece("a", "a", { ownMesh: own }),
      piece("b", "b", { lifted: from }),
    ]);
    for (const kept of ["a", "b"]) {
      const made = pieceOf(merge(unit, ["a", "b"], kept).project, kept);
      expect(made.lifted).toEqual(from);
      // Or it could be shared as the game maker's own.
      expect(made.ownMesh).toBeUndefined();
    }
  });

  it("is the game maker's own only when all of it is", () => {
    const own = { ownMesh: { file: "x.glb" } };
    const all = unitOf([piece("a", "a", own), piece("b", "b", own)]);
    expect(pieceOf(merge(all, ["a", "b"], "a").project, "a").ownMesh).toEqual(
      own.ownMesh,
    );
    const some = unitOf([piece("a", "a", own), piece("b", "b")]);
    expect(
      pieceOf(merge(some, ["a", "b"], "a").project, "a").ownMesh,
    ).toBeUndefined();
  });

  it("stops offering updates of a module it took a piece from", () => {
    const from = (instance: string) => ({
      module: { id: "mod", instance, rev: "old", fp: "x" },
    });
    const unit = unitOf([
      piece("a", "a", from("one")),
      piece("b", "b", from("two")),
      piece("child", "c", { parentId: "b", ...from("two") }),
    ]);
    expect(moduleUpdates(unit, []).missing).toHaveLength(2);
    const { project } = merge(unit, ["a", "b"], "a");
    expect(moduleUpdates(project, []).missing).toEqual([]);
    // The child still animates with its own instance.
    expect(pieceOf(project, "child").module?.instance).toBe("two");
  });
});

describe("a unit with loadouts", () => {
  /** A chassis of `a` and `b`, with a gun on `b` in the loadout not on
   *  screen. */
  function family(): LegoProject {
    const ids = ["one", "two"];
    const two = addLoadout(
      unitOf([
        piece("a", "a"),
        piece("b", "b", { position: [5, 1, 0], rotation: [0, 1, 0] }),
      ]),
      { newId: () => ids.shift() ?? "more" },
    );
    const armed = {
      ...two,
      pieces: [
        ...two.pieces,
        piece("gun", "c", {
          parentId: "b",
          position: [0, 2, 1],
          inLoadout: true,
        }),
      ],
    };
    const other = armed.loadouts?.find((l) => l.id !== armed.activeLoadout);
    return switchLoadout(armed, other?.id ?? "");
  }

  it("leaves the parts of the others where they were", () => {
    const unit = family();
    const away = unit.loadouts?.find((l) => l.content)?.id ?? "";
    expect(unit.pieces.some((p) => p.id === "gun")).toBe(false);
    const { project } = merge(unit, ["a", "b"], "a");
    const there = switchLoadout(project, away);
    expect(pieceOf(there, "gun").parentId).toBe("a");
    expect(place(there, "gun")).toEqual(
      place(switchLoadout(unit, away), "gun"),
    );
  });

  it("refuses to mix the chassis with one loadout", () => {
    const unit = family();
    const away = unit.loadouts?.find((l) => l.content)?.id ?? "";
    expect(tryMerge(switchLoadout(unit, away), ["a", "gun"], "a")).toEqual({
      refused: "gun is only in this loadout and a is in all of them.",
    });
  });
});
