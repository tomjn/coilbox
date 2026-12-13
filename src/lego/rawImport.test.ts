import { describe, expect, it } from "vitest";

import type { ImportedPiece, ImportedTexture, S3oImport } from "./bindings";
import type { LegoProject } from "./model";
import {
  blenderTextures,
  importedTextures,
  ownMeshFor,
  pngName,
  projectFromImport,
  texturesInUse,
  writableSource,
} from "./rawImport";

function piece(
  name: string,
  meshId: string | null,
  children: ImportedPiece[] = [],
): ImportedPiece {
  return { name, offset: [1, 2, 3], meshId, children };
}

function texture(
  key: string | null,
  name: string,
  source: string | null = null,
): ImportedTexture {
  return { key, name, source };
}

function result(overrides: Partial<S3oImport> = {}): S3oImport {
  return {
    radius: 12.5,
    height: 7.25,
    mid: [0, 3, 0],
    root: piece("Base", null, [piece("Hull", "m1", [piece("Gun", "m2")])]),
    texture: texture(
      "aa11.dds",
      "Beacon_1.dds",
      "/game/unittextures/Beacon_1.dds",
    ),
    texture2: texture(
      "bb22.dds",
      "Beacon_2.dds",
      "/game/unittextures/Beacon_2.dds",
    ),
    meshes: 2,
    vertices: 930,
    triangles: 610,
    converted: 0,
    bytes: 4096,
    ...overrides,
  };
}

function build(overrides: Partial<S3oImport> = {}, unpacked = false) {
  let n = 0;
  return projectFromImport(result(overrides), {
    id: "unit-1",
    source: "/game/objects3d/Beacon.s3o",
    name: "Beacon",
    unitName: "Beacon",
    packId: "coilbox-lego",
    packVersion: "1",
    now: "2026-07-31T00:00:00.000Z",
    newId: () => `p${n++}`,
    ...(unpacked ? { unpacked: true } : {}),
  });
}

describe("projectFromImport", () => {
  /** What tells a document's loader its UVs need no turning round (#4174). */
  it("marks a .3do as counting its sheet's rows from the top", () => {
    let n = 0;
    const options = {
      id: "unit-1",
      name: "armcom",
      unitName: "armcom",
      packId: "coilbox-lego",
      packVersion: "1",
      now: "2026-10-16T00:00:00.000Z",
      newId: () => `p${n++}`,
    };
    const three = projectFromImport(result(), {
      ...options,
      source: "/game/objects3d/armcom.3do",
    });
    expect(three.project.imported?.sheetFromTop).toBe(true);
    expect(build().project.imported?.sheetFromTop).toBeUndefined();
  });

  /** A refresh has to turn the file over again, so the flag stays beside it. */
  it("keeps that a texture was stored with its alpha turned over", () => {
    const { project } = build({
      texture: {
        ...texture("aa11.png", "skin_inverted.png", "/game/skin.png"),
        invertAlpha: true,
      },
    });
    expect(project.imported?.texture?.invertAlpha).toBe(true);
    expect(project.imported?.texture2?.invertAlpha).toBeUndefined();
  });

  it("keeps the tree, and names every piece as a script can address it", () => {
    const { project } = build({
      root: piece("Base Plate", null, [
        piece("hull", "m1"),
        // The same name twice, which a shipped model is free to do and a unit
        // script is not.
        piece("Hull", "m2"),
      ]),
    });

    expect(project.pieces.map((p) => p.name)).toEqual([
      "base_plate",
      "hull",
      "hull2",
    ]);
    expect(project.rootPieceId).toBe("p0");
    expect(project.pieces[1].parentId).toBe("p0");
  });

  it("keeps a real shipped piece name a save would otherwise silently rename (#2613)", () => {
    // Balanced Annihilation's armcom.3do and BOTA's own Commander are the
    // usual specimens, but their piece names are already lower case and
    // underscore-safe. `mercury.3do`'s left gun turret is a real one that
    // is not: `coilbox_3do::read` (crates/coilbox-3do), pointed at the file
    // extracted from balanced_annihilation-v15.9.8.sdz, reads its piece as
    // literally `leftgun-barrel`, hyphen included, and coilbox-3do's own
    // reader is the only place a `.3do`'s case is normalised, so this is
    // exactly what reaches `projectFromImport`.
    const { project } = build({
      root: piece("groundplate", null, [
        piece("turret", null, [piece("leftgun-barrel", "m1")]),
      ]),
    });

    const barrel = project.pieces.find((p) => p.name === "leftgun_barrel");
    expect(barrel?.originalName).toBe("leftgun-barrel");
  });

  it("keeps a piece's own name for a save with no edits, only where normalising changed it (#2613)", () => {
    const { project } = build({
      root: piece("Base Plate", null, [
        piece("hull", "m1"),
        piece("Hull", "m2"),
      ]),
    });

    expect(project.pieces[0].originalName).toBe("Base Plate");
    expect(project.pieces[1].originalName).toBeUndefined();
    // "Hull" normalises and dedupes to "hull2", so both differ from the file.
    expect(project.pieces[2].originalName).toBe("Hull");
  });

  it("puts geometry on a mesh key and never on a part", () => {
    const { project } = build();

    const hull = project.pieces.find((p) => p.name === "hull");
    expect(hull?.meshId).toBe("m1");
    expect(hull?.partId).toBeNull();
    // A piece with no geometry carries no key at all, which is how the format
    // expresses hierarchy, flares and aim points.
    expect(project.pieces[0].meshId).toBeUndefined();
  });

  it("takes each piece's offset as its position, with no rotation or scale", () => {
    const { project } = build();

    expect(project.pieces[1].position).toEqual([1, 2, 3]);
    expect(project.pieces[1].rotation).toEqual([0, 0, 0]);
    expect(project.pieces[1].scale).toEqual([1, 1, 1]);
  });

  it("pins the header the model came in with", () => {
    const { project } = build();

    expect(project.radius).toBe(12.5);
    expect(project.height).toBe(7.25);
    expect(project.mid).toEqual([0, 3, 0]);
  });

  /**
   * A `.glb` has no header to pin, and sends null for all three. Pinning a
   * measured number would leave the unit carrying a collision sphere that
   * stops matching it the moment a piece moves, where leaving all three unset
   * has the builder measure it as it goes, the same as a unit built out of
   * parts.
   */
  it("pins nothing for a format with no header to take one from", () => {
    const { project } = build({ radius: null, height: null, mid: null });

    expect(project.radius).toBeUndefined();
    expect(project.height).toBeUndefined();
    expect(project.mid).toBeUndefined();
  });

  it("records both textures and where they were read from", () => {
    const { project } = build();

    expect(project.imported?.source).toBe("/game/objects3d/Beacon.s3o");
    expect(project.imported?.texture).toEqual({
      key: "aa11.dds",
      name: "Beacon_1.dds",
      source: "/game/unittextures/Beacon_1.dds",
    });
    expect(project.imported?.texture2?.key).toBe("bb22.dds");
  });

  it("records no source for a model unpacked out of a packed archive", () => {
    const { project } = build(
      {
        texture: texture(
          "aa11.dds",
          "Beacon_1.dds",
          "/tmp/coilbox-lego-model-1/unittextures/Beacon_1.dds",
        ),
      },
      true,
    );

    // The temp folder goes when the operating system decides it does, so a path
    // into it is a promise the unit cannot keep.
    expect(project.imported?.texture).toEqual({
      key: "aa11.dds",
      name: "Beacon_1.dds",
    });
    expect(project.imported?.texture2?.source).toBeUndefined();
    // What the unit is drawn with is unaffected: coilbox has its own copy.
    expect(project.imported?.texture2?.key).toBe("bb22.dds");
  });

  it("remembers the name of a texture that could not be found", () => {
    const { project } = build({
      texture: texture(null, "Beacon_1.dds"),
      texture2: texture(null, ""),
    });

    expect(project.imported?.texture).toBeUndefined();
    expect(project.imported?.missingTexture).toBe("Beacon_1.dds");
    // A model that names no second texture is not missing one.
    expect(project.imported?.missingTexture2).toBeUndefined();
  });

  it("carries the counts the drawer reports", () => {
    const imported = build({ converted: 27, vertices: 4657, triangles: 3044 });

    expect(imported.converted).toBe(27);
    expect(imported.vertices).toBe(4657);
    expect(imported.triangles).toBe(3044);
  });
});

describe("ownMeshFor (#4360)", () => {
  it("records the file name of a model picked off disk", () => {
    expect(ownMeshFor("/Users/me/models/hull.s3o")).toEqual({
      file: "hull.s3o",
    });
    expect(ownMeshFor("C:\\models\\hull.obj")).toEqual({ file: "hull.obj" });
  });

  it("records nothing for a model inside a game kept as a folder", () => {
    expect(ownMeshFor("/spring/games/bar.sdd/objects3d/armcom.s3o")).toBe(null);
    expect(ownMeshFor("C:\\games\\XTA.SDD\\objects3d\\a.3do")).toBe(null);
  });
});

describe("own meshes on import (#4360)", () => {
  it("records the file on every piece with a mesh, and only those", () => {
    let n = 0;
    const { project } = projectFromImport(result(), {
      id: "unit-1",
      source: "/me/Beacon.s3o",
      ownMesh: { file: "Beacon.s3o" },
      name: "Beacon",
      unitName: "Beacon",
      packId: "coilbox-lego",
      packVersion: "1",
      now: "2026-07-31T00:00:00.000Z",
      newId: () => `p${n++}`,
    });
    expect(project.pieces.map((p) => p.ownMesh?.file ?? null)).toEqual([
      null,
      "Beacon.s3o",
      "Beacon.s3o",
    ]);
  });

  it("records nothing when the import is not the maker's own", () => {
    expect(build().project.pieces.some((p) => p.ownMesh)).toBe(false);
  });
});

describe("importedTextures", () => {
  it("names and places both textures under the game's own names", () => {
    const { project } = build();

    const out = importedTextures(project.imported as never);

    expect(out.texture1).toBe("Beacon_1.dds");
    expect(out.texture2).toBe("Beacon_2.dds");
    expect(out.place).toEqual([
      { key: "aa11.dds", writeAs: "Beacon_1.dds" },
      { key: "bb22.dds", writeAs: "Beacon_2.dds" },
    ]);
  });

  it("still names a texture it has no copy of, and places nothing", () => {
    const { project } = build({
      texture: texture(null, "Beacon_1.dds"),
      texture2: texture(null, ""),
    });

    const out = importedTextures(project.imported as never);

    // Installing the file later puts the exported unit right without the unit
    // having to change.
    expect(out.texture1).toBe("Beacon_1.dds");
    expect(out.texture2).toBe("");
    expect(out.place).toEqual([]);
  });
});

describe("pngName", () => {
  it("renames whatever the model calls a texture to the PNG it becomes", () => {
    expect(pngName("Beacon_1.dds")).toBe("Beacon_1.png");
    expect(pngName("Beacon_1.PNG")).toBe("Beacon_1.png");
    // A header naming a path, which s3o files out of some games do.
    expect(pngName("unittextures\\Beacon_1.dds")).toBe("Beacon_1.png");
    // A dotless name gains an extension rather than losing its name.
    expect(pngName("Beacon")).toBe("Beacon.png");
  });
});

describe("blenderTextures", () => {
  it("names both as PNGs, since Blender reads no dds", () => {
    const { project } = build();

    const out = blenderTextures(project.imported as never);

    // The role travels with each: Rust reads it to decide what happens to the
    // alpha channel, which the two textures mean different things by.
    expect(out.colour).toEqual({
      key: "aa11.dds",
      writeAs: "Beacon_1.png",
      role: "colour",
    });
    expect(out.mask).toEqual({
      key: "bb22.dds",
      writeAs: "Beacon_2.png",
      role: "mask",
    });
  });

  it("has nothing for a texture the import could not find", () => {
    const { project } = build({
      texture: texture(null, "Beacon_1.dds"),
      texture2: texture(null, ""),
    });

    const out = blenderTextures(project.imported as never);

    expect(out.colour).toBeNull();
    expect(out.mask).toBeNull();
  });

  it("has a colour and no mask for a model carrying one texture", () => {
    const { project } = build({ texture2: texture(null, "") });

    const out = blenderTextures(project.imported as never);

    expect(out.colour?.writeAs).toBe("Beacon_1.png");
    expect(out.mask).toBeNull();
  });
});

describe("texturesInUse", () => {
  it("is every key across every unit, once each", () => {
    const one = build().project;
    const two: LegoProject = {
      ...one,
      id: "unit-2",
      imported: {
        source: "/game/objects3d/Other.s3o",
        // The same texture as the first unit, which is the whole reason the
        // store is shared and keyed by content.
        texture: { key: "aa11.dds", name: "Beacon_1.dds" },
      },
    };

    expect(texturesInUse([one, two]).sort()).toEqual(["aa11.dds", "bb22.dds"]);
    // A unit built out of parts names none.
    expect(texturesInUse([{ ...one, imported: undefined }])).toEqual([]);
  });

  it("keeps the textures a lifted piece in a unit of parts draws with", () => {
    const one = build().project;
    const parts: LegoProject = {
      ...one,
      imported: undefined,
      pieces: one.pieces.map((p) => ({
        ...p,
        lifted: {
          game: { name: "SF", archive: "sf.sdz" },
          member: "objects3d/armcom.s3o",
          texture: { key: "cc33.dds", name: "arm_1.dds" },
          texture2: { key: "dd44.dds", name: "arm_2.dds" },
        },
      })),
    };
    expect(texturesInUse([parts]).sort()).toEqual(["cc33.dds", "dd44.dds"]);
  });
});

describe("writableSource", () => {
  it("is the source itself for a file opened by hand", () => {
    expect(writableSource({ source: "/home/user/tank.s3o" })).toBe(
      "/home/user/tank.s3o",
    );
  });

  it("is the source for a model picked out of a loose .sdd", () => {
    expect(
      writableSource({
        source: "/games/Example.sdd/objects3d/tank.s3o",
        game: {
          name: "Example",
          archive: "Example.sdd",
          member: "objects3d/tank.s3o",
        },
      }),
    ).toBe("/games/Example.sdd/objects3d/tank.s3o");
  });

  it("is null for a model picked out of a packed archive", () => {
    expect(
      writableSource({
        source: "Example.sdz/objects3d/tank.s3o",
        game: {
          name: "Example",
          archive: "Example.sdz",
          member: "objects3d/tank.s3o",
        },
      }),
    ).toBeNull();
  });
});
