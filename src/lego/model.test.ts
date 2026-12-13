import { describe, expect, it } from "vitest";
import {
  descendantIds,
  isEffectivelyHidden,
  isLooseArchive,
  LEGO_SCHEMA_VERSION,
  type LegoPiece,
  type LegoProject,
  newProject,
  normalisePieceName,
  orderedPieces,
  parseLegoProjectJson,
  pieceKind,
  projectProblems,
  uniquePieceName,
  walkPieces,
} from "./model";
import { problemTexts } from "./problems";

function piece(id: string, parentId: string | null, name = id): LegoPiece {
  return {
    id,
    name,
    parentId,
    partId: null,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
}

function project(pieces: LegoPiece[], rootPieceId = "root"): LegoProject {
  return {
    schemaVersion: LEGO_SCHEMA_VERSION,
    id: "p1",
    name: "Test",
    unitName: "test",
    packId: "pack",
    packVersion: "1",
    createdAt: "2026-07-28T00:00:00.000Z",
    updatedAt: "2026-07-28T00:00:00.000Z",
    rootPieceId,
    pieces,
  };
}

describe("isLooseArchive", () => {
  it("is only a .sdd, whatever case it is written in", () => {
    expect(isLooseArchive("SplinterFaction.SDD")).toBe(true);
    expect(isLooseArchive("balanced_annihilation-v15.9.8.sdz")).toBe(false);
    expect(isLooseArchive("abc123.sdp")).toBe(false);
    // A map's archive is named rather than spelled as a file, which is not a
    // folder either.
    expect(isLooseArchive("Ancient Vault v1.4")).toBe(false);
  });
});

describe("normalisePieceName", () => {
  it("produces something a unit script can use as a local", () => {
    expect(normalisePieceName("Left Foot")).toBe("left_foot");
    expect(normalisePieceName("BARREL-01")).toBe("barrel_01");
    expect(normalisePieceName("  spaced  ")).toBe("spaced");
    // A leading digit is not an identifier, so it gains a prefix.
    expect(normalisePieceName("1foot")).toBe("p1foot");
    expect(normalisePieceName("!!!")).toBe("piece");
  });
});

describe("uniquePieceName", () => {
  it("takes the free name, then the smallest suffix", () => {
    expect(uniquePieceName("Turret", [])).toBe("turret");
    expect(uniquePieceName("Turret", ["turret"])).toBe("turret2");
    expect(uniquePieceName("Turret", ["turret", "turret2"])).toBe("turret3");
  });
});

describe("walkPieces", () => {
  it("walks depth first from the root, which is the export order", () => {
    const doc = project([
      piece("root", null),
      piece("a", "root"),
      piece("a1", "a"),
      piece("b", "root"),
    ]);
    expect(walkPieces(doc).map((p) => p.id)).toEqual(["root", "a", "a1", "b"]);
  });

  it("stops rather than looping when a piece is its own ancestor", () => {
    // `a` and `b` point at each other, so neither is reachable.
    const doc = project([
      piece("root", null),
      piece("a", "b"),
      piece("b", "a"),
    ]);
    expect(walkPieces(doc).map((p) => p.id)).toEqual(["root"]);
  });
});

describe("orderedPieces", () => {
  it("puts a piece after its parent even when the array does not", () => {
    // Reparenting moves a piece in the tree but leaves it where it was in the
    // array, so `a1` sits ahead of its parent `a` here.
    const doc = project([
      piece("root", null),
      piece("a1", "a"),
      piece("a", "root"),
      piece("b", "root"),
    ]);
    expect(orderedPieces(doc).map((p) => p.id)).toEqual([
      "root",
      "a",
      "a1",
      "b",
    ]);
  });

  it("keeps a piece a cycle leaves unreachable, rather than dropping it", () => {
    const doc = project([
      piece("root", null),
      piece("a", "b"),
      piece("b", "a"),
    ]);
    expect(orderedPieces(doc).map((p) => p.id)).toEqual(["root", "a", "b"]);
  });
});

describe("descendantIds", () => {
  it("returns the piece and everything under it", () => {
    const doc = project([
      piece("root", null),
      piece("a", "root"),
      piece("a1", "a"),
      piece("b", "root"),
    ]);
    expect(descendantIds(doc, "a")).toEqual(["a", "a1"]);
  });
});

describe("isEffectivelyHidden", () => {
  it("is false when neither a piece nor its ancestors are hidden", () => {
    const doc = project([piece("root", null), piece("a", "root")]);
    expect(isEffectivelyHidden(doc, "a")).toBe(false);
  });

  it("is true for a piece hidden on itself", () => {
    const doc = project([
      piece("root", null),
      { ...piece("a", "root"), hidden: true },
    ]);
    expect(isEffectivelyHidden(doc, "a")).toBe(true);
  });

  it("is true for a piece whose ancestor is hidden, even though its own flag is unset", () => {
    const doc = project([
      piece("root", null),
      { ...piece("a", "root"), hidden: true },
      piece("a1", "a"),
    ]);
    expect(isEffectivelyHidden(doc, "a1")).toBe(true);
  });

  it("does not hide a sibling of a hidden piece", () => {
    const doc = project([
      piece("root", null),
      { ...piece("a", "root"), hidden: true },
      piece("b", "root"),
    ]);
    expect(isEffectivelyHidden(doc, "b")).toBe(false);
  });

  it("stops rather than looping when a piece is its own ancestor", () => {
    const doc = project([
      piece("root", null),
      piece("a", "b"),
      piece("b", "a"),
    ]);
    expect(isEffectivelyHidden(doc, "a")).toBe(false);
  });
});

describe("pieceKind", () => {
  it("is geometry when a piece references a part", () => {
    expect(pieceKind({ ...piece("a", null), partId: "leg" })).toBe("geometry");
  });

  it("is geometry when a piece is a generated shape (#3325)", () => {
    const shape = {
      kind: "cylinder",
      size: [1, 2, 1] as [number, number, number],
      swatch: "green",
    };
    expect(pieceKind({ ...piece("a", null), shape })).toBe("geometry");
  });

  it("is geometry when a piece references an imported mesh", () => {
    expect(pieceKind({ ...piece("a", null), meshId: "m3" })).toBe("geometry");
  });

  it("is empty for a hierarchy node, flare, aim point or emitter", () => {
    expect(pieceKind(piece("a", null))).toBe("empty");
  });

  it("is empty for an imported emit point, a mesh with no triangles", () => {
    const mesh = {
      vFirst: 0,
      vCount: 2,
      iFirst: 0,
      bbox: {
        min: [0, 0, 0] as [number, number, number],
        max: [0, 0, 1] as [number, number, number],
      },
    };
    const raw = {
      byId: new Map([
        ["m1", { ...mesh, id: "m1", iCount: 0 }],
        ["m2", { ...mesh, id: "m2", iCount: 3 }],
      ]),
      vertices: new Float32Array(),
      indices: new Uint32Array(),
    };
    expect(pieceKind({ ...piece("a", null), meshId: "m1" }, raw)).toBe("empty");
    expect(pieceKind({ ...piece("a", null), meshId: "m2" }, raw)).toBe(
      "geometry",
    );
  });
});

describe("projectProblems", () => {
  it("says nothing about a sound project", () => {
    expect(
      projectProblems(project([piece("root", null), piece("a", "root")])),
    ).toEqual([]);
  });

  it("catches duplicate names, because a script would address both at once", () => {
    const doc = project([
      piece("root", null),
      piece("a", "root", "turret"),
      piece("b", "root", "turret"),
    ]);
    expect(problemTexts(projectProblems(doc))).toContain(
      '2 pieces are called "turret".',
    );
  });

  it("catches a name a unit script could not use", () => {
    const doc = project([piece("root", null), piece("a", "root", "Left Foot")]);
    expect(problemTexts(projectProblems(doc)).join(" ")).toMatch(
      /not usable as a name/,
    );
  });

  it("catches a lifted piece in a unit for another game, naming it", () => {
    const lifted = {
      game: { name: "Splinter Faction", archive: "sf.sdz", shortname: "SF" },
      member: "objects3d/armcom.s3o",
    };
    const turret = { ...piece("a", "root", "turret"), meshId: "x/m2", lifted };
    const xta = { name: "XTA", archive: "xta.sdz", shortname: "XTA" };
    expect(
      problemTexts(
        projectProblems({
          ...project([piece("root", null), turret]),
          game: xta,
        }),
      ),
    ).toEqual([
      "This piece is from Splinter Faction. This unit is for XTA. Pieces from a game: turret.",
    ]);
    expect(
      projectProblems({
        ...project([piece("root", null), turret]),
        game: {
          ...lifted.game,
          name: "Splinter Faction 2",
          archive: "sf2.sdz",
        },
      }),
    ).toEqual([]);
  });

  it("catches a cycle rather than recursing forever", () => {
    const doc = project([
      piece("root", null),
      piece("a", "b"),
      piece("b", "a"),
    ]);
    expect(problemTexts(projectProblems(doc)).join(" ")).toMatch(
      /in a loop or detached/,
    );
  });

  it("catches a second root", () => {
    const doc = project([piece("root", null), piece("other", null)]);
    expect(problemTexts(projectProblems(doc)).join(" ")).toMatch(
      /have no parent/,
    );
  });

  it("records the pieces a problem is about and how bad it is", () => {
    const dup = projectProblems(
      project([
        piece("root", null),
        piece("a", "root", "turret"),
        piece("b", "root", "turret"),
      ]),
    ).find((p) => p.message.includes("are called"));
    expect(dup).toMatchObject({
      source: "document",
      severity: "error",
      pieceIds: ["a", "b"],
    });

    const orphan = projectProblems(
      project([piece("root", null), piece("a", "gone")]),
    ).find((p) => p.message.includes("no longer exists"));
    expect(orphan?.pieceIds).toEqual(["a"]);

    const name = projectProblems(
      project([piece("root", null), piece("a", "root", "Left Foot")]),
    )[0];
    expect(name).toMatchObject({ severity: "warning", pieceIds: ["a"] });
  });

  it("has no piece for a missing root", () => {
    const missing = projectProblems({
      ...project([piece("a", null)]),
      rootPieceId: "none",
    }).find((p) => p.message === "The root piece is missing.");
    expect(missing).toMatchObject({ severity: "error", pieceIds: [] });
  });

  it("catches a missing parent", () => {
    const doc = project([piece("root", null), piece("a", "gone")]);
    expect(problemTexts(projectProblems(doc)).join(" ")).toMatch(
      /no longer exists/,
    );
  });
});

describe("newProject", () => {
  it("starts with one empty root, which is what an s3o needs", () => {
    const doc = newProject({
      id: "p1",
      rootPieceId: "r1",
      name: "My Tank",
      packId: "pack",
      packVersion: "1",
      now: "2026-07-28T00:00:00.000Z",
    });

    expect(doc.unitName).toBe("my_tank");
    expect(doc.pieces).toHaveLength(1);
    expect(doc.pieces[0]).toMatchObject({
      id: "r1",
      name: "base",
      partId: null,
    });
    expect(projectProblems(doc)).toEqual([]);
  });

  it("records an atlas only when one was asked for", () => {
    const options = {
      id: "p1",
      rootPieceId: "r1",
      name: "My Tank",
      packId: "pack",
      packVersion: "1",
      now: "2026-07-28T00:00:00.000Z",
    };
    // The base pack's atlas is the absence of the key, so a unit built with one
    // atlas installed is stored exactly as it was before atlases were a choice.
    expect(newProject(options)).not.toHaveProperty("atlas");
    expect(newProject({ ...options, atlas: "desert.png" }).atlas).toBe(
      "desert.png",
    );
  });
});

/**
 * A unit opened from a `.3do` before #4174 holds UVs that count its sheet's
 * rows from the bottom. The engine and the builder both count them from the
 * top now, so those meshes are turned round once, through the same flag the
 * Flip UVs button sets.
 */
describe("parseLegoProjectJson on a texture stored inverted", () => {
  it("keeps the flag a refresh needs", () => {
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/games/g.sdd/objects3d/tank.dae",
        texture: {
          key: "aa.png",
          name: "skin_inverted.png",
          source: "/games/g.sdd/unittextures/skin.png",
          invertAlpha: true,
        },
      },
    };
    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.imported?.texture?.invertAlpha,
    ).toBe(true);
  });
});

describe("parseLegoProjectJson on a .3do imported before #4174", () => {
  function opened(source: string, extra: Record<string, unknown> = {}) {
    return {
      ...project([
        piece("root", null),
        { ...piece("hull", "root"), meshId: "m1" },
        { ...piece("gun", "root"), meshId: "m2", uvFlip: true },
        piece("flare", "root"),
      ]),
      imported: { source, ...extra },
    };
  }

  const flips = (doc: unknown) =>
    parseLegoProjectJson(JSON.stringify(doc))?.pieces.map(
      (p) => p.uvFlip ?? false,
    );

  it("turns every imported mesh round, undoing a flip somebody made", () => {
    const doc = opened("/games/ba.sdd/objects3d/armcom.3do");
    expect(flips(doc)).toEqual([false, true, false, false]);
    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.imported?.sheetFromTop,
    ).toBe(true);
  });

  it("does it once, so the document it saves is left alone", () => {
    const once = parseLegoProjectJson(
      JSON.stringify(opened("/games/ba.sdd/objects3d/ARMCOM.3DO")),
    );
    expect(flips(once)).toEqual([false, true, false, false]);
  });

  it("leaves a .3do imported since alone", () => {
    const doc = opened("/games/ba.sdd/objects3d/armcom.3do", {
      sheetFromTop: true,
    });
    expect(flips(doc)).toEqual([false, false, true, false]);
  });

  it("leaves an .s3o alone, whose UVs were never the sheet's", () => {
    expect(flips(opened("/games/sf.sdd/objects3d/enuke.s3o"))).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });
});

describe("parseLegoProjectJson", () => {
  it("round-trips a generated shape (#3325)", () => {
    const doc = project([
      piece("root", null),
      {
        ...piece("a", "root"),
        shape: {
          kind: "cylinder",
          size: [1, 2, 3],
          swatch: "tan",
          options: { axis: 0, sides: 16 },
        },
      },
    ]);
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("keeps a shape kind it does not know (#3325)", () => {
    const shape = {
      kind: "torus",
      size: [1, 1, 1] as [number, number, number],
      swatch: "grey",
    };
    const doc = project([
      piece("root", null),
      { ...piece("a", "root"), shape },
    ]);
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed?.pieces[1].shape).toEqual(shape);
  });

  it("drops a shape with no usable size, and a shape on a piece with a part", () => {
    const doc = project([
      piece("root", null),
      { ...piece("a", "root"), shape: { kind: "cylinder", size: [1, 0, 1] } },
      {
        ...piece("b", "root"),
        partId: "abc",
        shape: { kind: "cylinder", size: [1, 1, 1] },
      },
    ] as LegoPiece[]);
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed?.pieces[1].shape).toBeUndefined();
    expect(parsed?.pieces[2].shape).toBeUndefined();
    expect(parsed?.pieces[2].partId).toBe("abc");
  });

  it("round-trips a project it wrote", () => {
    const doc = project([
      piece("root", null),
      { ...piece("a", "root"), partId: "abc", role: "turret" },
    ]);
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("round-trips a skeleton and its bones (#3246)", () => {
    const doc: LegoProject = {
      ...project([
        { ...piece("root", null), bone: "base" },
        { ...piece("a", "root"), role: "leg.l1.thigh", bone: "thigh.l" },
        piece("b", "a"),
      ]),
      skeleton: { plan: "biped", proportions: { legLength: 12, stance: 4 } },
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("gives the track role to a tracked plan's unroled track bones", () => {
    const doc: LegoProject = {
      ...project([
        { ...piece("root", null), bone: "base" },
        { ...piece("l", "root"), bone: "track.l" },
        { ...piece("r", "root"), bone: "track.r", role: "base" },
        { ...piece("w", "l"), bone: "wheel.l1", role: "wheel" },
      ]),
      skeleton: { plan: "tracked", proportions: {} },
    };
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    const role = (bone: string) =>
      parsed?.pieces.find((p) => p.bone === bone)?.role;
    expect(role("track.l")).toBe("track");
    expect(role("track.r")).toBe("base");
    expect(role("wheel.l1")).toBe("wheel");
    expect(role("base")).toBeUndefined();
  });

  it("leaves a track bone of another plan without a role", () => {
    const doc: LegoProject = {
      ...project([
        { ...piece("root", null), bone: "base" },
        { ...piece("l", "root"), bone: "track.l" },
      ]),
      skeleton: { plan: "wheeled", proportions: {} },
    };
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed?.pieces[1].role).toBeUndefined();
  });

  it("gives the wake point role to a ship's and a hovercraft's unroled wake bone", () => {
    for (const plan of ["ship", "hover"]) {
      const doc: LegoProject = {
        ...project([
          { ...piece("root", null), bone: "hull", role: "base" },
          { ...piece("w", "root"), bone: "wake" },
          { ...piece("x", "root"), bone: "deck" },
        ]),
        skeleton: { plan, proportions: {} },
      };
      const parsed = parseLegoProjectJson(JSON.stringify(doc));
      const role = (bone: string) =>
        parsed?.pieces.find((p) => p.bone === bone)?.role;
      expect(role("wake")).toBe("wake");
      expect(role("deck")).toBeUndefined();
    }
  });

  it("leaves a wake bone of another plan, or with a role, as it is", () => {
    const other: LegoProject = {
      ...project([
        { ...piece("root", null), bone: "base" },
        { ...piece("w", "root"), bone: "wake" },
      ]),
      skeleton: { plan: "wheeled", proportions: {} },
    };
    expect(
      parseLegoProjectJson(JSON.stringify(other))?.pieces[1].role,
    ).toBeUndefined();
    const own: LegoProject = {
      ...project([
        { ...piece("root", null), bone: "hull" },
        { ...piece("w", "root"), bone: "wake", role: "rudder" },
      ]),
      skeleton: { plan: "ship", proportions: {} },
    };
    expect(parseLegoProjectJson(JSON.stringify(own))?.pieces[1].role).toBe(
      "rudder",
    );
  });

  it("round-trips a skeleton's target (#3254)", () => {
    const doc: LegoProject = {
      ...project([{ ...piece("root", null), bone: "base" }]),
      skeleton: {
        plan: "biped",
        proportions: { legLength: 12 },
        target: { footprint: { x: 3, z: 5 }, height: 40 },
      },
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it.each([
    ["a fractional footprint", { footprint: { x: 2.5, z: 3 }, height: 40 }],
    ["a footprint of nothing", { footprint: { x: 0, z: 3 }, height: 40 }],
    ["a missing footprint", { height: 40 }],
    ["a height of nothing", { footprint: { x: 3, z: 3 }, height: 0 }],
    ["a height that is text", { footprint: { x: 3, z: 3 }, height: "tall" }],
  ])("drops a target with %s and keeps the skeleton", (_name, target) => {
    const parsed = parseLegoProjectJson(
      JSON.stringify({
        ...project([{ ...piece("root", null), bone: "base" }]),
        skeleton: { plan: "biped", proportions: {}, target },
      }),
    );
    expect(parsed?.skeleton).toEqual({ plan: "biped", proportions: {} });
  });

  it("opens a unit saved before skeletons with neither field", () => {
    const parsed = parseLegoProjectJson(
      JSON.stringify(project([piece("root", null), piece("a", "root")])),
    );
    expect(parsed && "skeleton" in parsed).toBe(false);
    expect(parsed?.pieces.some((p) => "bone" in p)).toBe(false);
  });

  it("keeps a skeleton whose plan this version does not have", () => {
    const doc: LegoProject = {
      ...project([{ ...piece("root", null), bone: "base" }]),
      skeleton: { plan: "from.the.future", proportions: {} },
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))?.skeleton).toEqual(
      doc.skeleton,
    );
  });

  it("drops proportions that are not numbers", () => {
    const parsed = parseLegoProjectJson(
      JSON.stringify({
        ...project([piece("root", null)]),
        skeleton: {
          plan: "biped",
          proportions: { legLength: 12, stance: "wide", height: null },
        },
      }),
    );
    expect(parsed?.skeleton).toEqual({
      plan: "biped",
      proportions: { legLength: 12 },
    });
  });

  it("drops a skeleton with no plan, and the bones with it", () => {
    const parsed = parseLegoProjectJson(
      JSON.stringify({
        ...project([{ ...piece("root", null), bone: "base" }]),
        skeleton: { plan: "", proportions: {} },
      }),
    );
    expect(parsed && "skeleton" in parsed).toBe(false);
    expect(parsed?.pieces[0] && "bone" in parsed.pieces[0]).toBe(false);
  });

  it("gives a bone to one piece only", () => {
    const parsed = parseLegoProjectJson(
      JSON.stringify({
        ...project([
          piece("root", null),
          { ...piece("a", "root"), bone: "thigh.l" },
          { ...piece("b", "root"), bone: "thigh.l" },
        ]),
        skeleton: { plan: "biped", proportions: {} },
      }),
    );
    expect(parsed?.pieces.map((p) => p.bone)).toEqual([
      undefined,
      "thigh.l",
      undefined,
    ]);
  });

  it("round-trips the weapon a turret fires and its arc (#3274)", () => {
    const doc = project([
      piece("root", null),
      {
        ...piece("a", "root"),
        role: "turret",
        weapon: {
          fires: { from: "library", projectId: "w1", key: "laser_copy" },
          arc: 180,
          heading: -90,
        },
      },
      {
        ...piece("b", "root"),
        role: "turret",
        weapon: { fires: { from: "game", name: "armpw_emg" } },
      },
      { ...piece("c", "root"), role: "turret", weapon: {} },
    ]);
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("drops a weapon reference it cannot read but keeps the arc", () => {
    const doc = project([
      piece("root", null),
      {
        ...piece("a", "root"),
        weapon: { fires: { from: "game", name: "" }, arc: 90 },
      } as LegoPiece,
    ]);
    expect(parseLegoProjectJson(JSON.stringify(doc))?.pieces[1].weapon).toEqual(
      { arc: 90 },
    );
  });

  it("round-trips the export receipt the workshop reads (#2651)", () => {
    const doc = {
      ...project([piece("root", null)]),
      exported: {
        dir: "/games/BA.sdd",
        at: "2026-09-07T12:00:00.000Z",
        unitName: "skyfort",
        def: { name: "Sky Fortress", canmove: false, maxdamage: 1000 },
        files: [{ path: "/games/BA.sdd/units/skyfort.lua", sha256: "abc" }],
      },
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  /**
   * A receipt written before the digests were recorded has no file list, and
   * comes back with an empty one: nothing under that name is provably coilbox's,
   * which is what an empty list means everywhere it is read (issue #2680).
   */
  it("reads a receipt written before the files were recorded", () => {
    const doc = {
      ...project([piece("root", null)]),
      exported: {
        dir: "/games/BA.sdd",
        at: "",
        unitName: "skyfort",
        def: { name: "Sky Fortress" },
      },
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))?.exported?.files).toEqual(
      [],
    );
  });

  it("round-trips the receipts for the other folders (#4267)", () => {
    const receipt = (dir: string) => ({
      dir,
      at: "2026-09-07T12:00:00.000Z",
      unitName: "skyfort",
      def: { maxdamage: 1000 },
      files: [{ path: `${dir}/units/skyfort.lua`, sha256: "abc" }],
    });
    const doc = {
      ...project([piece("root", null)]),
      exported: receipt("/games/SF.sdd"),
      exportedElsewhere: [receipt("/games/BA.sdd")],
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("loads a project that holds only the single receipt it was saved with (#4267)", () => {
    const doc = {
      ...project([piece("root", null)]),
      exported: {
        dir: "/games/BA.sdd",
        at: "",
        unitName: "skyfort",
        def: { maxdamage: 1000 },
        files: [],
      },
    };
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed?.exported?.dir).toBe("/games/BA.sdd");
    expect(parsed?.exportedElsewhere).toBeUndefined();
  });

  it("keeps one receipt per folder and none for the latest export's folder (#4267)", () => {
    const receipt = (dir: string) => ({
      dir,
      at: "",
      unitName: "skyfort",
      def: {},
      files: [],
    });
    const parsed = parseLegoProjectJson(
      JSON.stringify({
        ...project([piece("root", null)]),
        exported: receipt("/games/SF.sdd"),
        exportedElsewhere: [
          receipt("/games/sf.sdd/"),
          receipt("/games/BA.sdd"),
          receipt("/games/BA.sdd/"),
          { dir: "", unitName: "x", def: {} },
        ],
      }),
    );
    expect(parsed?.exportedElsewhere?.map((r) => r.dir)).toEqual([
      "/games/BA.sdd",
    ]);
  });

  it("round-trips the names a rename left behind (#2680)", () => {
    const doc = {
      ...project([piece("root", null)]),
      staleExports: [
        {
          dir: "/games/BA.sdd",
          at: "2026-09-07T12:00:00.000Z",
          unitName: "skyfort",
          files: [{ path: "/games/BA.sdd/units/skyfort.lua", sha256: "abc" }],
        },
      ],
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("drops a leftover naming no folder or no unit", () => {
    const doc = {
      ...project([piece("root", null)]),
      staleExports: [
        { dir: "", at: "", unitName: "skyfort", files: [] },
        { dir: "/games/BA.sdd", at: "", unitName: "", files: [] },
      ],
    };
    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.staleExports,
    ).toBeUndefined();
  });

  /**
   * A receipt naming no folder or no unit points at nothing, so the workshop
   * would have a unit it could not attribute to a game. Dropped rather than
   * rejecting the whole project, the way every other half-written field here is.
   */
  it("drops a receipt that names no folder or no unit", () => {
    const base = project([piece("root", null)]);
    const def = { name: "Sky Fortress" };
    for (const exported of [
      { dir: "", at: "", unitName: "skyfort", def },
      { dir: "/games/BA.sdd", at: "", unitName: "", def },
      { dir: "/games/BA.sdd", at: "", unitName: "skyfort", def: null },
      "not an object",
    ]) {
      const parsed = parseLegoProjectJson(
        JSON.stringify({ ...base, exported }),
      );
      expect(parsed).not.toBeNull();
      expect(parsed?.exported).toBeUndefined();
    }
  });

  it("round-trips a piece's preserved original name (#2613)", () => {
    const doc = project([
      piece("root", null),
      { ...piece("a", "root", "beacon_1"), originalName: "Beacon_1" },
    ]);
    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("round-trips a piece's own collision volume (#1842)", () => {
    const doc = project([
      piece("root", null),
      {
        ...piece("dish", "root"),
        collision: {
          hit: true,
          volume: {
            type: "box" as const,
            scales: [30, 4, 30] as [number, number, number],
            offsets: [0, 2, 0] as [number, number, number],
          },
        },
      },
    ]);

    expect(parseLegoProjectJson(JSON.stringify(doc))).toEqual(doc);
  });

  it("round-trips a piece switched off with no volume of its own", () => {
    const doc = project([
      piece("root", null),
      { ...piece("aerial", "root"), collision: { hit: false } },
    ]);

    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.pieces[1].collision,
    ).toEqual({ hit: false });
  });

  it("drops a collision record that says nothing, so overrides stay countable", () => {
    // A piece switched off and back on again leaves { hit: true } behind, which
    // is the derived box. Keeping it would make "does this unit override
    // anything" answer yes for a unit that overrides nothing, and that question
    // decides whether the script gets an include line.
    const doc = project([
      piece("root", null),
      { ...piece("aerial", "root"), collision: { hit: true } },
    ]);

    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.pieces[1].collision,
    ).toBeUndefined();
  });

  it("drops a half-written piece volume rather than keeping half a shape", () => {
    // Half derived and half set, with nothing to say which half, is the same
    // call the unit's own volume makes. Written as text because the type will
    // not let a half-written volume be built here.
    const json = JSON.stringify(
      project([piece("root", null), piece("dish", "root")]),
    ).replace(
      '"name":"dish"',
      '"name":"dish","collision":{"hit":true,"volume":{"type":"box"}}',
    );

    expect(parseLegoProjectJson(json)?.pieces[1].collision).toBeUndefined();
  });

  it("round-trips an imported unit's meshes and textures", () => {
    const doc = {
      ...project([
        piece("root", null),
        { ...piece("a", "root"), meshId: "m1" },
      ]),
      imported: {
        source: "/game/objects3d/Beacon.s3o",
        texture: {
          key: "aa11.dds",
          name: "Beacon_1.dds",
          source: "/game/unittextures/Beacon_1.dds",
        },
        texture2: { key: "bb22.dds", name: "Beacon_2.dds" },
        missingTexture2: undefined,
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.texture?.key).toBe("aa11.dds");
    expect(parsed?.imported?.texture2?.name).toBe("Beacon_2.dds");
    expect(parsed?.pieces[1].meshId).toBe("m1");
  });

  it("reads a second texture written under the old teamMask name", () => {
    // Every unit saved before #1910 spells it that way. Reading it here is the
    // whole migration: the parse writes the new name out, so a unit moves over
    // the next time it is saved without anybody re-importing it.
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/game/objects3d/Beacon.s3o",
        texture: { key: "aa11.dds", name: "Beacon_1.dds" },
        teamMask: { key: "bb22.dds", name: "Beacon_2.dds" },
        missingTeamMask: "Beacon_3.dds",
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.texture2).toEqual({
      key: "bb22.dds",
      name: "Beacon_2.dds",
    });
    expect(parsed?.imported?.missingTexture2).toBe("Beacon_3.dds");
    // The old spellings do not survive the trip, so a saved document carries
    // one name for the field rather than two free to disagree.
    expect(JSON.stringify(parsed)).not.toContain("teamMask");
  });

  it("prefers the new name when a document somehow carries both", () => {
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/game/objects3d/Beacon.s3o",
        texture2: { key: "new.dds", name: "New_2.dds" },
        teamMask: { key: "old.dds", name: "Old_2.dds" },
      },
    };

    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.imported?.texture2?.key,
    ).toBe("new.dds");
  });

  it("round-trips the game an imported unit was opened out of", () => {
    // Written by the picker and read by the units page, so a field that does
    // not survive the trip through disk is a field nothing ever sees.
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/games/Game.sdd/objects3d/armcom.s3o",
        game: {
          name: "Some Game",
          archive: "Game.sdd",
          member: "objects3d/armcom.s3o",
          unit: "armcom",
        },
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.game).toEqual(doc.imported.game);
  });

  it("keeps an imported unit when half a game is recorded on it", () => {
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/games/Game.sdd/objects3d/armcom.s3o",
        game: { name: "Some Game" },
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.source).toBe(
      "/games/Game.sdd/objects3d/armcom.s3o",
    );
    expect(parsed?.imported?.game).toBeUndefined();
  });

  it("takes a game with no unitdef naming it, which is a feature or a wreck", () => {
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/games/Game.sdd/objects3d/wreck.s3o",
        game: {
          name: "Some Game",
          archive: "Game.sdd",
          member: "objects3d/wreck.s3o",
        },
      },
    };

    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.imported?.game?.unit,
    ).toBe(undefined);
    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.imported?.game?.archive,
    ).toBe("Game.sdd");
  });

  it("drops the texture source of a unit that came out of a packed archive", () => {
    // Saved before the import stopped recording one. The path is a temp folder
    // that has long since gone, so a Refresh against it can only fail (#1903).
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/games/game.sdz/objects3d/armcom.s3o",
        game: {
          name: "Some Game",
          archive: "game.sdz",
          member: "objects3d/armcom.s3o",
        },
        texture: {
          key: "aa11.dds",
          name: "Beacon_1.dds",
          source: "/tmp/coilbox-lego-model-1/unittextures/Beacon_1.dds",
        },
        texture2: {
          key: "bb22.dds",
          name: "Beacon_2.dds",
          source: "/tmp/coilbox-lego-model-1/unittextures/Beacon_2.dds",
        },
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.texture).toEqual({
      key: "aa11.dds",
      name: "Beacon_1.dds",
    });
    expect(parsed?.imported?.texture2?.source).toBeUndefined();
  });

  it("keeps the texture source of a unit out of a loose game folder", () => {
    // A `.sdd` is a folder, so the file it named is still that file.
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/games/Game.sdd/objects3d/armcom.s3o",
        game: {
          name: "Some Game",
          archive: "Game.sdd",
          member: "objects3d/armcom.s3o",
        },
        texture: {
          key: "aa11.dds",
          name: "Beacon_1.dds",
          source: "/games/Game.sdd/unittextures/Beacon_1.dds",
        },
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.texture?.source).toBe(
      "/games/Game.sdd/unittextures/Beacon_1.dds",
    );
  });

  it("keeps the texture source of a model chosen with the file dialog", () => {
    // No game recorded at all, so the path is one somebody pointed at.
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/home/me/Beacon.s3o",
        texture: {
          key: "aa11.dds",
          name: "Beacon_1.dds",
          source: "/home/me/unittextures/Beacon_1.dds",
        },
      },
    };

    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.imported?.texture?.source,
    ).toBe("/home/me/unittextures/Beacon_1.dds");
  });

  it("keeps an imported unit when one of its textures will not parse", () => {
    const doc = {
      ...project([piece("root", null)]),
      imported: {
        source: "/game/objects3d/Beacon.s3o",
        // Half a texture is not one, and losing the whole unit over it would be
        // worse than drawing it untextured.
        texture: { name: "Beacon_1.dds" },
      },
    };

    const parsed = parseLegoProjectJson(JSON.stringify(doc));

    expect(parsed?.imported?.source).toBe("/game/objects3d/Beacon.s3o");
    expect(parsed?.imported?.texture).toBeUndefined();
  });

  it("keeps the atlas a unit names, and leaves it off when there is none", () => {
    const doc = { ...project([piece("root", null)]), atlas: "desert.png" };
    expect(parseLegoProjectJson(JSON.stringify(doc))?.atlas).toBe("desert.png");
    // An empty string is not an atlas, and would stop the base one resolving.
    expect(
      parseLegoProjectJson(JSON.stringify({ ...doc, atlas: "" })),
    ).not.toHaveProperty("atlas");
    expect(
      parseLegoProjectJson(JSON.stringify(project([piece("root", null)]))),
    ).not.toHaveProperty("atlas");
  });

  it("keeps a collision volume the unit was saved with", () => {
    const doc = {
      ...project([piece("root", null)]),
      collisionVolume: {
        type: "cylz" as const,
        scales: [10, 10, 40] as [number, number, number],
        offsets: [0, 2, 0] as [number, number, number],
      },
    };
    expect(parseLegoProjectJson(JSON.stringify(doc))?.collisionVolume).toEqual(
      doc.collisionVolume,
    );
  });

  it("leaves a unit saved before volumes existed without one", () => {
    // Absent rather than filled in, so the volume stays derived from whatever
    // the unit's geometry is now rather than frozen at what it was on load.
    expect(
      parseLegoProjectJson(JSON.stringify(project([piece("root", null)]))),
    ).not.toHaveProperty("collisionVolume");
  });

  it("drops a collision volume that is not a whole one", () => {
    const doc = project([piece("root", null)]);
    for (const broken of [
      { type: "cube", scales: [1, 2, 3], offsets: [0, 0, 0] },
      { type: "box", scales: [1, 2], offsets: [0, 0, 0] },
      { type: "box", scales: [1, 2, 3] },
    ]) {
      expect(
        parseLegoProjectJson(
          JSON.stringify({ ...doc, collisionVolume: broken }),
        ),
      ).not.toHaveProperty("collisionVolume");
    }
  });

  it("keeps piece collision on, and leaves it off for everyone else", () => {
    const doc = project([piece("root", null)]);
    expect(
      parseLegoProjectJson(JSON.stringify({ ...doc, pieceCollision: true }))
        ?.pieceCollision,
    ).toBe(true);
    expect(parseLegoProjectJson(JSON.stringify(doc))).not.toHaveProperty(
      "pieceCollision",
    );
  });

  it("keeps piece selection on, and leaves it off for everyone else", () => {
    const doc = project([piece("root", null)]);
    expect(
      parseLegoProjectJson(JSON.stringify({ ...doc, pieceSelection: true }))
        ?.pieceSelection,
    ).toBe(true);
    expect(parseLegoProjectJson(JSON.stringify(doc))).not.toHaveProperty(
      "pieceSelection",
    );
  });

  it("puts pieces parent-first, for a document saved before that was true", () => {
    const doc = project([
      piece("root", null),
      piece("a1", "a"),
      piece("a", "root"),
    ]);
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed?.pieces.map((p) => p.id)).toEqual(["root", "a", "a1"]);
  });

  it("carries the unit's own script through a save and a load", () => {
    const own = "-- mine\nfunction script.Create()\nend\n";
    const doc = { ...project([piece("root", null)]), script: own };

    expect(parseLegoProjectJson(JSON.stringify(doc))?.script).toBe(own);
  });

  it("leaves a unit that owns no script without one", () => {
    const doc = project([piece("root", null)]);

    expect(parseLegoProjectJson(JSON.stringify(doc))).not.toHaveProperty(
      "script",
    );
  });

  /**
   * A unit whose game compiled its animation carries the bytecode, because it
   * is the only copy of that animation coilbox has: the game archive it came
   * out of may not be installed the next time the project is opened.
   */
  it("carries a compiled script through a save and a load", () => {
    const compiled = { member: "scripts/armcom.cob", bytes: [4, 0, 0, 0] };
    const doc = { ...project([piece("root", null)]), compiledScript: compiled };

    expect(parseLegoProjectJson(JSON.stringify(doc))?.compiledScript).toEqual(
      compiled,
    );
  });

  /** A script may read its own definition, and the game it came out of may not
   *  be installed the next time the project is opened. */
  it("carries the game's definition of the unit through a save and a load", () => {
    const def = { customparams: { litelab: "1" }, health: 1000 };
    const doc = { ...project([piece("root", null)]), gameUnitDef: def };

    expect(parseLegoProjectJson(JSON.stringify(doc))?.gameUnitDef).toEqual(def);
  });

  /** A script that pulls in its game's library stops without it, and the game
   *  may not be installed the next time the project is opened. */
  it("carries the script's libraries through a save and a load", () => {
    const files = { "include/util.lua": "function smoke_unit() end\n" };
    const doc = {
      ...project([piece("root", null)]),
      gameScriptIncludes: files,
    };

    expect(
      parseLegoProjectJson(JSON.stringify(doc))?.gameScriptIncludes,
    ).toEqual(files);
  });

  /** A file that is not text is not a file a script could have been given. */
  it("drops a library whose source is not text", () => {
    const doc = {
      ...project([piece("root", null)]),
      gameScriptIncludes: { "include/util.lua": 12 },
    };

    expect(parseLegoProjectJson(JSON.stringify(doc))).not.toHaveProperty(
      "gameScriptIncludes",
    );
  });

  it("drops a compiled script with nothing in it", () => {
    const doc = {
      ...project([piece("root", null)]),
      compiledScript: { member: "scripts/armcom.cob", bytes: [] },
    };

    expect(parseLegoProjectJson(JSON.stringify(doc))).not.toHaveProperty(
      "compiledScript",
    );
  });

  it("loads a project that has problems, rather than refusing to open it", () => {
    // `a` hangs off a parent that no longer exists. Refusing to open the
    // project would leave no way to fix it.
    const doc = project([piece("root", null), piece("a", "ghost")]);
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed).not.toBeNull();
    expect(projectProblems(parsed as LegoProject)).not.toEqual([]);
  });

  it("normalises an imported piece name, the same way the editor does", () => {
    // `parsePiece` is the only write path that does not already go through
    // `normalisePieceName`, since it is reachable from clipboard/JSON import
    // rather than the editor UI. A name with punctuation would otherwise
    // become an invalid Lua identifier the moment the document is a script.
    const doc = project([
      piece("root", null),
      piece("a", "root", 'wheel"); os.execute("rm'),
    ]);
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    expect(parsed?.pieces[1].name).toBe(
      normalisePieceName('wheel"); os.execute("rm'),
    );
    expect(projectProblems(parsed as LegoProject)).toEqual([]);
  });

  it("makes two imported pieces that normalise the same way unique", () => {
    // Two different hostile names, "wheel!" and "wheel?", both collapse to
    // "wheel" under normalisePieceName. Left alone that is two pieces sharing
    // one Lua local, and the second declaration silently shadows the first,
    // binding the wrong piece to any code that references it by name.
    const doc = project([
      piece("root", null),
      piece("a", "root", "wheel!"),
      piece("b", "root", "wheel?"),
    ]);
    const parsed = parseLegoProjectJson(JSON.stringify(doc));
    const names = parsed?.pieces.slice(1).map((p) => p.name);
    expect(names).toEqual(["wheel", "wheel2"]);
    expect(new Set(names).size).toBe(2);
    expect(projectProblems(parsed as LegoProject)).toEqual([]);
  });

  it("fills in transforms a hand-edited file left out", () => {
    const parsed = parseLegoProjectJson(
      JSON.stringify({
        schemaVersion: 1,
        id: "p",
        name: "n",
        rootPieceId: "r",
        pieces: [{ id: "r", name: "base" }],
      }),
    );
    expect(parsed?.pieces[0]).toMatchObject({
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      parentId: null,
      partId: null,
    });
  });

  it("rejects what is not a project at all", () => {
    expect(parseLegoProjectJson("not json")).toBeNull();
    expect(parseLegoProjectJson("[]")).toBeNull();
    expect(
      parseLegoProjectJson(JSON.stringify({ schemaVersion: 99 })),
    ).toBeNull();
    // A version we do not understand, rather than one we can guess at.
    const doc = project([piece("root", null)]);
    expect(
      parseLegoProjectJson(JSON.stringify({ ...doc, schemaVersion: 2 })),
    ).toBeNull();
  });
});

describe("the unit's game (#3257)", () => {
  const sf = {
    name: "Splinter Faction 0.1.89",
    archive: "SplinterFaction_0.1.89.sdz",
    shortname: "SF",
    version: "0.1.89",
  };
  const parse = (extra: Record<string, unknown>) =>
    parseLegoProjectJson(
      JSON.stringify({ ...project([piece("root", null)]), ...extra }),
    );

  it("keeps a recorded game, with the game a mutator builds on", () => {
    const game = {
      name: "SF Hover 1",
      archive: "sfhover.sdd",
      shortname: "SFH",
      base: sf,
    };
    expect(parse({ game })?.game).toEqual(game);
  });

  it("keeps no game as a choice of its own", () => {
    const parsed = parse({ game: null });
    expect(parsed).not.toBeNull();
    expect(parsed?.game).toBeNull();
  });

  it("leaves a unit saved before this with no game recorded", () => {
    expect(parse({})).not.toHaveProperty("game");
  });

  it("drops a record with no archive rather than failing the unit", () => {
    const parsed = parse({ game: { name: "Splinter Faction" } });
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty("game");
  });

  it("drops a base that is only half there", () => {
    expect(parse({ game: { ...sf, base: { name: "x" } } })?.game).toEqual(sf);
  });

  it("is written by newProject only when given", () => {
    const base = {
      id: "p",
      rootPieceId: "r",
      name: "N",
      packId: "pack",
      packVersion: "1",
      now: "2026-10-17T00:00:00Z",
    };
    expect(newProject(base)).not.toHaveProperty("game");
    expect(newProject({ ...base, game: null }).game).toBeNull();
    expect(newProject({ ...base, game: sf }).game).toEqual(sf);
  });
});

// Issue #4515.
describe("parseLegoProjectJson's builtBy", () => {
  const parsed = (builtBy: unknown) =>
    parseLegoProjectJson(
      JSON.stringify({ ...project([piece("root", null)]), builtBy }),
    )?.builtBy;

  it("keeps the builders lowercased, each once", () => {
    expect(
      parsed(["FedLandFac", "fedlandfac", " fedengineer ", 3, ""]),
    ).toEqual(["fedlandfac", "fedengineer"]);
  });

  it("drops an empty or malformed list", () => {
    expect(parsed([])).toBeUndefined();
    expect(parsed("fedlandfac")).toBeUndefined();
  });
});
