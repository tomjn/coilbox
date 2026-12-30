import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));

import { addShape, newShape, shapeOnShow } from "./addShape";
import { exportTextureName, unitAtlas } from "./atlas";
import { filterParts } from "./filter";
import { twoLibraries } from "./fixtures/secondLibrary";
import { categoryMenu } from "./inventoryCategory";
import {
  everyModule,
  knownPartsIn,
  libraryRefusal,
  listedElsewhere,
  listedWith,
  piecesMissingParts,
  rebuiltFrom,
  rerollLibraryRefusal,
} from "./libraries";
import {
  type LegoPiece,
  type LegoProject,
  newProject,
  parseLegoProjectJson,
} from "./model";
import {
  assembleLibraries,
  colourwayLabel,
  type LoadedPack,
  libraryOf,
  mergeLibrary,
  projectPackProblems,
  setShapeLists,
  shippedLibraryName,
} from "./pack";
import { packShapeGroups } from "./partOrder";
import { rerollPart, rerollRefusal } from "./rerollPart";
import { buildS3o } from "./s3oBuild";
import {
  SHAPE_KINDS,
  setShapeRoundPanels,
  setShapeSwatches,
  shapeMesh,
} from "./shapes";
import { starterModules } from "./starterModules";
import { styleFromUnit, styleRefusal } from "./styleFromUnit";
import { bundledSource } from "./testPack";

const libraries = twoLibraries();
const [lego, indoor] = libraries.all as unknown as [LoadedPack, LoadedPack];

beforeAll(() => setShapeLists(libraries));
afterAll(() => {
  setShapeSwatches([]);
  setShapeRoundPanels([]);
});

function piece(id: string, over: Partial<LegoPiece>): LegoPiece {
  return {
    id,
    name: id,
    parentId: "root",
    partId: null,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...over,
  };
}

/** A unit of this library with these pieces under its root. */
function unit(pack: { manifest: { id: string } }, ...pieces: LegoPiece[]) {
  const project = newProject({
    id: "unit",
    rootPieceId: "root",
    name: "Bay",
    packId: pack.manifest.id,
    packVersion: "1",
    now: "2026-12-30T00:00:00Z",
  });
  return { ...project, pieces: [...project.pieces, ...pieces] };
}

const anyPart = (pack: LoadedPack) =>
  unit(pack, piece("a", { partId: pack.parts[0].id }));

/** Every vertex of a built model. */
function vertices(project: LegoProject, pack: LoadedPack) {
  const { texture } = unitAtlas(project, pack.library.atlases);
  const model = buildS3o(project, pack, null, {
    texture1: exportTextureName(texture),
  });
  if (!model) throw new Error("no model");
  const found: { uv: [number, number] }[] = [];
  const walk = (at: typeof model.root) => {
    found.push(...at.vertices);
    at.children.forEach(walk);
  };
  walk(model.root);
  return { model, found };
}

describe("a unit of each library, side by side", () => {
  it.each([
    ["lego", lego, "coilbox_atlas.png"],
    ["indoor", indoor, "coilbox_indoor.png"],
  ])("saves, opens and exports a unit of %s", (_name, pack, texture) => {
    const info = SHAPE_KINDS[0];
    const made = addShape(anyPart(pack), info, pack, "root", "shape");
    if (!made) throw new Error("no shape");
    const opened = parseLegoProjectJson(JSON.stringify(made));
    if (!opened) throw new Error("did not open");

    const home = libraryOf(libraries, opened.packId);
    expect(home).toBe(pack);
    expect(projectPackProblems(opened, home)).toEqual([]);

    const { model, found } = vertices(opened, home);
    expect(model.texture1).toBe(texture);
    const part = pack.parts[0];
    const shape = opened.pieces.find((p) => p.id === "shape")?.shape;
    const shapeVertices = (shape && shapeMesh(shape)?.vCount) ?? 0;
    expect(shapeVertices).toBeGreaterThan(0);
    expect(found.length).toBe(part.vCount + shapeVertices);
  });

  it("changes a unit's style to one of its own library", () => {
    const style = indoor.library.atlases[1];
    const styled = { ...anyPart(indoor), atlas: style.tex1 };

    expect(projectPackProblems(styled, indoor)).toEqual([]);
    expect(vertices(styled, indoor).model.texture1).toBe(
      "coilbox_indoor-rust.png",
    );
    expect(lego.library.atlases.map(({ tex1 }) => tex1)).toEqual(["atlas.png"]);
  });

  it("finds a library's parts and never the other's", () => {
    expect(filterParts(indoor.parts, "lamp", null).map((p) => p.id)).toEqual([
      "lens-8-glow",
    ]);
    expect(filterParts(indoor.parts, "", "wall").map((p) => p.id)).toEqual([
      "wall-panel-64",
    ]);
    const ids = new Set(lego.parts.map((p) => p.id));
    expect(indoor.parts.some((p) => ids.has(p.id))).toBe(false);
  });

  it("samples each library's own swatch in its shapes", () => {
    const within = (pack: LoadedPack) => {
      const swatch = pack.manifest.swatches?.[0];
      const mesh = shapeMesh(shapeOnShow(SHAPE_KINDS[0], pack));
      if (!swatch || !mesh) throw new Error("no swatch");
      const { min, max } = swatch.uv;
      return Array.from({ length: mesh.vCount }, (_, i) => i).every((i) =>
        [0, 1].every((axis) => {
          const at = mesh.vertices[i * 8 + 6 + axis];
          return at >= min[axis] - 1e-6 && at <= max[axis] + 1e-6;
        }),
      );
    };
    expect(within(lego)).toBe(true);
    expect(within(indoor)).toBe(true);
  });
});

describe("a shape with no swatch, or one its library does not have", () => {
  const uvsOf = (pack: LoadedPack, swatch: string | undefined) => {
    const shape = {
      ...shapeOnShow(SHAPE_KINDS[0], pack),
      swatch,
    } as LegoPiece["shape"];
    return vertices(unit(pack, piece("s", { shape })), pack).found.map(
      ({ uv }) => uv,
    );
  };
  const own = (pack: LoadedPack) => pack.manifest.swatches?.[0]?.id;

  it.each([
    ["none", undefined],
    ["an unknown one", "gone"],
    ["the first library's", "green"],
  ])("is drawn with the second library's own, given %s", (_name, swatch) => {
    expect(uvsOf(indoor, swatch)).toEqual(uvsOf(indoor, own(indoor)));
  });

  it.each([
    ["none", undefined],
    ["an unknown one", "gone"],
    ["the second library's", "hull"],
  ])("is drawn with the first library's own, given %s", (_name, swatch) => {
    expect(uvsOf(lego, swatch)).toEqual(uvsOf(lego, own(lego)));
  });

  it("takes no other library's when its own has none", () => {
    const bare = {
      ...indoor,
      manifest: { ...indoor.manifest, swatches: [] },
    };
    // The export turns v over, so a v of 0 is written as 1.
    expect(uvsOf(bare, "hull").every(([u, v]) => u === 0 && v === 1)).toBe(
      true,
    );
  });
});

describe("a unit whose library ships with coilbox and is not there", () => {
  const alone = assembleLibraries(
    [mergeLibrary([bundledSource()], lego.library.atlases)],
    { dir: "/packs", problems: [] },
  );
  const [only] = alone.all;
  const absent = libraryOf(alone, "coilbox-indoor");

  it("opens with every piece, and is told which pack is missing", () => {
    const said = projectPackProblems(anyPart(indoor), absent);
    expect(said.map(({ message }) => message)).toEqual([
      expect.stringContaining('"coilbox-indoor" pack, and that pack is not'),
      expect.stringContaining("1 piece names a part no installed pack has"),
    ]);
    expect(absent.manifest.id).toBe("coilbox-indoor");
  });

  it("takes nothing from the library that is there", () => {
    expect(absent.parts).toEqual([]);
    expect(newShape(anyPart(indoor), SHAPE_KINDS[0], absent)).toBeNull();
    expect(listedWith(absent, anyPart(lego))).toBe(false);
    expect(libraryRefusal(absent, anyPart(lego))).toMatch(
      /parts from Lego blocks, and this unit is built from Indoor/,
    );
    expect(libraryRefusal(absent, anyPart(indoor))).toBeNull();
    expect(starterModules(absent)).toEqual([]);
    expect(rerollLibraryRefusal(absent)).not.toBeNull();
  });

  it("gives nothing to a unit of the library that is there", () => {
    expect(libraryRefusal(only, anyPart(indoor))).toMatch(/parts from Indoor/);
    expect(listedWith(only, anyPart(indoor))).toBe(true);
  });

  it("is right again when the library is back", () => {
    expect(projectPackProblems(anyPart(indoor), indoor)).toEqual([]);
    expect(libraries.absent).toEqual([]);
  });

  it("is no matter for a pack that a player took away", () => {
    const old = { ...anyPart(lego), packId: "coilbox-lego" };
    expect(libraryOf(alone, "coilbox-lego")).toBe(only);
    expect(libraryRefusal(only, old)).toBeNull();
  });

  it("is told by a list that has every library that ships", () => {
    const folder = `${process.cwd()}/src-tauri/legoparts/packs`;
    const names = existsSync(folder) ? readdirSync(folder) : [];
    const ids = names
      .filter((name) => existsSync(`${folder}/${name}/pack.json`))
      .map((name) =>
        JSON.parse(readFileSync(`${folder}/${name}/pack.json`, "utf8")),
      )
      .filter((raw) => !raw.extends && !raw.reskins)
      .map((raw) => raw.id);
    expect(ids.filter((id) => !shippedLibraryName(id))).toEqual([]);
  });
});

describe("a unit with no part and no shape yet", () => {
  const empty = { ...unit(lego), atlas: "desert.png" };
  const meshes = unit(lego, piece("m", { meshId: "m0" }));

  it("can be built from another library, in that one's own atlas", () => {
    const next = rebuiltFrom(indoor, empty);
    expect(next).toMatchObject({ packId: "coilbox-indoor", packVersion: "1" });
    expect(next).not.toHaveProperty("atlas");
    expect(rebuiltFrom(indoor, meshes).packId).toBe("coilbox-indoor");
    expect(rebuiltFrom(indoor, meshes).pieces).toBe(meshes.pieces);
  });

  it("stays as it is once it has one, or when the library is its own", () => {
    const built = anyPart(lego);
    expect(rebuiltFrom(indoor, built)).toBe(built);
    expect(rebuiltFrom(lego, empty)).toBe(empty);
  });
});

describe("libraryRefusal", () => {
  const cylinder = { kind: "cylinder", size: [1, 1, 1] } as const;
  const shape = { ...cylinder, size: [...cylinder.size] } as LegoPiece["shape"];

  it("refuses a part of the other library, and names both", () => {
    expect(libraryRefusal(indoor, anyPart(lego))).toMatch(
      /parts from Lego blocks, and this unit is built from Indoor/,
    );
    expect(libraryRefusal(lego, anyPart(indoor))).toMatch(
      /parts from Indoor, and this unit is built from Lego blocks/,
    );
  });

  it("refuses a shape of the other library", () => {
    expect(
      libraryRefusal(indoor, unit(lego, piece("s", { shape }))),
    ).not.toBeNull();
  });

  it("takes what is made of the unit's own library", () => {
    expect(libraryRefusal(lego, anyPart(lego))).toBeNull();
    expect(libraryRefusal(indoor, anyPart(indoor))).toBeNull();
  });

  it("takes a mesh alone, whichever library its document names", () => {
    const mesh = unit(lego, piece("m", { meshId: "m0" }));
    expect(libraryRefusal(indoor, mesh)).toBeNull();
  });

  it("takes a part of a pack that is not installed, to be reported", () => {
    const unknown = { ...anyPart(lego), packId: "gone" };
    expect(libraryRefusal(lego, unknown)).toBeNull();
    expect(libraryRefusal(indoor, unknown)).toBeNull();
  });

  it("refuses nothing while there is one library", () => {
    const alone: LoadedPack = {
      ...lego,
      library: { ...lego.library, others: undefined },
    };
    expect(
      libraryRefusal(alone, { ...anyPart(indoor), packId: "gone" }),
    ).toBeNull();
  });
});

describe("the compound part list", () => {
  it("lists a saved one with its own library", () => {
    expect(listedWith(lego, anyPart(lego))).toBe(true);
    expect(listedWith(indoor, anyPart(lego))).toBe(false);
    expect(listedWith(lego, anyPart(indoor))).toBe(false);
    expect(listedWith(indoor, anyPart(indoor))).toBe(true);
  });

  it("lists one of an unknown pack with the first library", () => {
    const unknown = { ...anyPart(lego), packId: "" };
    expect(listedWith(lego, unknown)).toBe(true);
    expect(listedWith(indoor, unknown)).toBe(false);
  });

  it("lists one of meshes alone with every library", () => {
    const mesh = unit(lego, piece("m", { meshId: "m0" }));
    expect(listedWith(lego, mesh)).toBe(true);
    expect(listedWith(indoor, mesh)).toBe(true);
  });

  it("says which list a loaded one is in when that is not the one shown", () => {
    expect(listedElsewhere(libraries, lego, anyPart(indoor))).toBe("Indoor");
    expect(listedElsewhere(libraries, indoor, anyPart(lego))).toBe(
      "Lego blocks",
    );
    expect(listedElsewhere(libraries, lego, anyPart(lego))).toBeNull();
    expect(listedElsewhere(null, null, anyPart(lego))).toBeNull();
  });

  it("counts the ones it leaves out when a loaded one is checked", () => {
    const [shown, hidden] = [
      { ...anyPart(indoor), id: "shown" },
      { ...anyPart(lego), id: "hidden" },
    ];
    expect(everyModule([shown], [hidden, shown])).toEqual([shown, hidden]);
  });

  it("looks for a loaded one's parts in the library it names", () => {
    const known = knownPartsIn(libraries);
    expect(piecesMissingParts(anyPart(indoor), known)).toEqual([]);
    expect(piecesMissingParts(anyPart(lego), known)).toEqual([]);
    expect(piecesMissingParts(anyPart(lego), knownPartsIn(null))).toEqual([
      "a",
    ]);
  });
});

describe("what knows the first library's parts only", () => {
  it("offers no built in compound parts for another", () => {
    expect(starterModules(lego).length).toBeGreaterThan(0);
    expect(starterModules(indoor)).toEqual([]);
  });

  it("does not reroll a unit of another, and says so", () => {
    const project = anyPart(indoor);
    const said = "Reroll does not work on a unit built from Indoor.";
    expect(rerollLibraryRefusal(lego)).toBeNull();
    expect(rerollRefusal(project, indoor, "a", [])).toBe(said);
    expect(rerollPart(project, indoor, "a", { modules: [] })).toEqual({
      status: "failed",
      message: said,
    });
  });

  it("makes no style from a unit of another", () => {
    expect(styleRefusal(anyPart(lego), lego)).toBeNull();
    expect(styleRefusal(anyPart(indoor), indoor)).toBe("library");
    expect(styleFromUnit(anyPart(indoor), indoor).status).toBe("refused");
  });
});

describe("a pack that lists its colourways apart", () => {
  const menu = (pack: LoadedPack) =>
    categoryMenu({
      kind: "all",
      pack,
      compounds: [],
      current: null,
      shapes: true,
    })[0];

  it("has categories that say what a part is, with no chip", () => {
    expect(menu(indoor)).toEqual({
      label: "Part categories",
      entries: [
        { value: "colourway:wall", label: "Walls" },
        { value: "colourway:light", label: "Lamps" },
      ],
    });
    expect(menu(lego).label).toBe("Colourways");
    expect(menu(lego).entries.every((entry) => entry.colourway)).toBe(true);
  });

  it("names a colourway by the list it is in", () => {
    expect(colourwayLabel(indoor, "glow")).toBe("White light");
    expect(colourwayLabel(lego, "green")).toBe("Team colour");
  });

  it("takes a colourway off the front of a name to match shapes by", () => {
    const [panel] = indoor.parts;
    const part = (id: string, shapeId: string, colourway: string) => ({
      ...panel,
      id,
      shapeId,
      colourway,
      name: `${colourway === "hull" ? "hull" : "white light"} ${id.slice(0, 4)}`,
    });
    // The post is one shape in both colours. The beam is two shapes that differ
    // in their mesh, so only its name and size bring them together.
    const parts = [
      part("post-hull", "post", "hull"),
      part("post-glow", "post", "glow"),
      part("beam-hull", "beam-a", "hull"),
      part("beam-glow", "beam-b", "glow"),
    ];
    const groups = packShapeGroups({ ...indoor, parts });
    expect(groups.map((group) => group.parts.map(({ id }) => id))).toEqual([
      ["post-hull", "post-glow"],
      ["beam-hull", "beam-glow"],
    ]);
  });
});
