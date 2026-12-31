import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FeatureLight } from "@/lib/mapFeatures/gameLight";
import type { UnitModelResult, UnitModelTexture } from "./bindings";

/**
 * The texture loader and the shader patch, stood in for.
 *
 * Loading a real texture wants a DOM and a webview to serve `coilbox://`, and
 * neither says anything about the question here: which of a model's textures the
 * viewer asks for, and which materials get the team-colour patch.
 */
const loaded: string[] = [];
const held: (boolean | undefined)[] = [];
const painted: THREE.Material[] = [];
const masked: THREE.Material[] = [];
const inversions: (boolean | undefined)[] = [];
const lit: string[] = [];

vi.mock("@/lib/springTexture", () => ({
  TEAM_COLOUR: 0x1028cc,
  springTexture: (url: string, holdEdge?: boolean) => {
    loaded.push(url);
    held.push(holdEdge);
    return new THREE.Texture();
  },
  springTextureFailed: () => false,
  paintTeamColour: (
    material: THREE.Material,
    _colour: unknown,
    invert?: boolean,
  ) => {
    painted.push(material);
    inversions.push(invert);
  },
  cutOutHiddenPixels: (material: THREE.Material) => {
    masked.push(material);
  },
  linearTexture: (url: string) => {
    loaded.push(`${url} as numbers`);
    return new THREE.Texture();
  },
  lightAsMetal: (_material: THREE.Material, normal?: THREE.Texture) => {
    lit.push(normal ? "bumps" : "metal");
  },
  lightAsEngine: () => {
    lit.push("engine");
  },
}));

const {
  buildModel,
  countVertices,
  MIRRORS,
  missingTextures,
  modelFormatLabel,
  prepareTextureAtlas,
} = await import("./unitModel");
type UnitTextureAtlas = NonNullable<
  Awaited<ReturnType<typeof prepareTextureAtlas>>
>;

function texture(name: string, file = ""): UnitModelTexture {
  return {
    name,
    source: file ? `unittextures/${name}` : "",
    file,
    teamColour: false,
  };
}

function model(over: Partial<UnitModelResult> = {}): UnitModelResult {
  return {
    format: "s3o",
    path: "objects3d/test.s3o",
    radius: 0,
    height: 0,
    mid: [0, 0, 0],
    root: {
      name: "base",
      offset: [0, 0, 0],
      groups: [
        {
          texture: "skin.dds",
          positions: [0, 0, 0, 1, 0, 0, 1, 1, 0],
          normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
          uvs: [0, 0, 1, 0, 1, 1],
          indices: [0, 1, 2],
        },
      ],
      children: [],
    },
    textures: [texture("skin.dds", "abc_skin_dds.dds")],
    texture2: texture("skin_glow.dds", "abc_skin_glow_dds.dds"),
    paletteFaces: 0,
    errors: [],
    ...over,
  };
}

beforeEach(() => {
  loaded.length = 0;
  held.length = 0;
  painted.length = 0;
  masked.length = 0;
  inversions.length = 0;
  lit.length = 0;
});

describe("buildModel", () => {
  /**
   * An `.s3o` keeps its team-colour mask in the alpha of the texture the unit is
   * painted with, which is the material's own map, so the patch goes on every
   * textured material whether or not the model names a second texture.
   */
  it("paints team colour on an s3o's textured material", () => {
    const built = buildModel(model());
    expect(painted).toHaveLength(1);
    built.dispose();
  });

  it("paints it with no second texture named at all", () => {
    const built = buildModel(model({ texture2: undefined }));
    expect(painted).toHaveLength(1);
    built.dispose();
  });

  /**
   * The engine reads an Assimp model's mask from the first texture's alpha too,
   * inverted when the worker says so: the metafile's `invertteamcolor`, unset or
   * true, on a texture that is not a `.dds`.
   */
  it.each([
    ["inverted", true, true],
    ["as it is", false, false],
    ["as it is when the worker says nothing", undefined, false],
  ])("paints an Assimp model's mask %s", (_, invertTeamColour, inverted) => {
    const built = buildModel(
      model({
        format: "dae",
        path: "objects3d/test.dae",
        texture2: undefined,
        invertTeamColour,
      }),
    );
    expect(painted).toHaveLength(1);
    expect(inversions).toEqual([inverted]);
    built.dispose();
  });

  /**
   * The second texture is loaded for its alpha alone, which is the mask the
   * engine discards on (issue #1911). It costs a second upload of what can be a
   * 64 MiB atlas, and the alternative is drawing faces the game hides.
   */
  it("loads both of an s3o's textures", () => {
    const built = buildModel(model());
    expect(loaded).toEqual([
      "coilbox://localhost/unitmodel/abc_skin_dds.dds",
      "coilbox://localhost/unitmodel/abc_skin_glow_dds.dds",
    ]);
    expect(masked).toHaveLength(1);
    built.dispose();
  });

  /**
   * The engine draws an Assimp model with the `.s3o` shader, so it discards on
   * the metafile's `tex2` the same way (issue #5919).
   */
  it.each(["dae", "obj", "3ds", "lwo", "blend"])(
    "cuts out a %s model by its second texture",
    (format) => {
      const built = buildModel(model({ format }));
      expect(loaded).toContain(
        "coilbox://localhost/unitmodel/abc_skin_glow_dds.dds",
      );
      expect(masked).toHaveLength(1);
      built.dispose();
    },
  );

  it("draws an Assimp model whole when the metafile names no tex2", () => {
    const built = buildModel(model({ format: "dae", texture2: undefined }));
    expect(masked).toHaveLength(0);
    built.dispose();
  });

  /** No second texture is no reason to stop drawing: the engine stands a
   *  missing one in as a single opaque pixel. */
  it("draws the model whole when there is no second texture", () => {
    const built = buildModel(model({ texture2: undefined }));
    expect(masked).toHaveLength(0);
    built.dispose();
  });

  /** Named but not in the archive is the same case. */
  it("draws the model whole when the second texture was not found", () => {
    const built = buildModel(model({ texture2: texture("skin_glow.dds") }));
    expect(masked).toHaveLength(0);
    expect(loaded).toEqual(["coilbox://localhost/unitmodel/abc_skin_dds.dds"]);
    built.dispose();
  });

  /**
   * A `.3do` keeps reflectivity in its texture's alpha, not a mask. Mixing on it
   * would paint a unit's shiniest parts in the player's colour, and the engine
   * moves that alpha into the second texture's green rather than reading either
   * as a cut-out.
   */
  it("leaves a 3do's materials alone", () => {
    const built = buildModel(
      model({ format: "3do", path: "objects3d/test.3do", texture2: undefined }),
    );
    expect(painted).toHaveLength(0);
    expect(masked).toHaveLength(0);
    built.dispose();
  });

  /** A `.3do` that somehow names a second texture is still a `.3do`. */
  it("leaves a 3do alone even with a second texture named", () => {
    const built = buildModel(
      model({ format: "3do", path: "objects3d/test.3do" }),
    );
    expect(masked).toHaveLength(0);
    built.dispose();
  });

  /** A face with no texture behind it is drawn plain, not painted. */
  it("leaves an untextured material alone", () => {
    const built = buildModel(model({ textures: [texture("skin.dds")] }));
    expect(painted).toHaveLength(0);
    built.dispose();
  });
});

describe("the light of the game", () => {
  const normalTexture = texture("bumps.dds", "abc_bumps_dds.dds");
  /** What a model is lit as, what it loads, and whether it mirrors. */
  const look = (of: UnitModelResult, light?: FeatureLight) => {
    lit.length = 0;
    loaded.length = 0;
    const built = buildModel(of, undefined, { merge: true, light });
    const all = meshes(built.object);
    const mirrors = all.map(
      ({ material }) => (material as THREE.Material).userData[MIRRORS] === true,
    );
    built.dispose();
    return { lit: [...lit], loaded: [...loaded], mirrors };
  };

  it("shows a feature with a normal map as each kind of game does", () => {
    const of = model({ normalTexture });
    const asToday = look(of);
    expect(asToday.lit).toEqual(["bumps"]);
    expect(look(of, "bumps")).toEqual(asToday);
    expect(look(of, "metal").lit).toEqual(["metal"]);
    const engine = look(of, "engine");
    expect(engine.lit).toEqual(["engine"]);
    // One mesh and one material whatever the game, and no picture that is not shown.
    expect(engine.mirrors).toEqual(asToday.mirrors);
    expect(engine.loaded.join()).not.toContain("bumps");
  });

  it("mirrors the sky on a feature with a second texture only by the engine", () => {
    const asToday = look(model());
    expect(asToday).toMatchObject({ lit: [], mirrors: [false] });
    expect(look(model(), "bumps")).toEqual(asToday);
    expect(look(model(), "metal")).toEqual(asToday);
    expect(look(model(), "engine")).toMatchObject({
      lit: ["engine"],
      mirrors: [true],
    });
  });

  it("changes nothing on a feature with one texture", () => {
    const of = model({ texture2: undefined });
    const asToday = look(of);
    expect(asToday).toMatchObject({ lit: [], mirrors: [false] });
    for (const light of ["bumps", "metal", "engine"] as const)
      expect(look(of, light)).toEqual(asToday);
  });
});

/** A triangle, offset along x so two of them can be told apart. */
function face(texture: string | undefined, x: number) {
  return {
    texture,
    positions: [x, 0, 0, x + 1, 0, 0, x + 1, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 0, 1, 0, 1, 1],
    indices: [0, 1, 2],
  };
}

/**
 * Three faces over two pieces and two textures: enough for a merge to have
 * something to join, something it must keep apart, and a piece offset it has to
 * carry into the vertices.
 */
function twoPieces(): UnitModelResult {
  return model({
    root: {
      name: "base",
      offset: [0, 0, 0],
      groups: [face("skin.dds", 0)],
      children: [
        {
          name: "turret",
          offset: [0, 10, 0],
          groups: [face("skin.dds", 2), face("other.dds", 4)],
          children: [],
        },
      ],
    },
    textures: [
      texture("skin.dds", "abc_skin_dds.dds"),
      texture("other.dds", "abc_other_dds.dds"),
    ],
  });
}

function meshes(object: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  object.traverse((node) => {
    if (node instanceof THREE.Mesh) out.push(node);
  });
  return out;
}

function triangles(object: THREE.Object3D): number {
  let total = 0;
  for (const mesh of meshes(object)) {
    const index = mesh.geometry.getIndex();
    total += (index?.count ?? 0) / 3;
  }
  return total;
}

describe("buildModel merged", () => {
  it("draws one mesh per material rather than one per piece", () => {
    const tree = buildModel(twoPieces());
    const merged = buildModel(twoPieces(), undefined, { merge: true });
    expect(meshes(tree.object)).toHaveLength(3);
    expect(meshes(merged.object)).toHaveLength(2);
    tree.dispose();
    merged.dispose();
  });

  it("keeps every triangle", () => {
    const merged = buildModel(twoPieces(), undefined, { merge: true });
    expect(triangles(merged.object)).toBe(3);
    merged.dispose();
  });

  /** The pieces stop being separate objects, so where the tree stood each one
   *  has to end up in its vertices instead. */
  it("bakes the piece offsets into the vertices", () => {
    const merged = buildModel(twoPieces(), undefined, { merge: true });
    const box = new THREE.Box3().setFromObject(merged.object);
    expect(box.max.y).toBe(11);
    merged.dispose();
  });

  it("reports the same extent as the piece tree", () => {
    const tree = buildModel(twoPieces());
    const merged = buildModel(twoPieces(), undefined, { merge: true });
    expect(merged.box.min.toArray()).toEqual(tree.box.min.toArray());
    expect(merged.box.max.toArray()).toEqual(tree.box.max.toArray());
    tree.dispose();
    merged.dispose();
  });

  /** Asked for by the map alone, so the lone-model viewer still gets the tree
   *  the file describes. */
  it("leaves the piece tree alone when it is not asked for", () => {
    const built = buildModel(twoPieces());
    expect(built.object.getObjectByName("turret")).toBeDefined();
    built.dispose();
  });
});

/** The same two pieces and two textures, as the `.3do` an atlas is built for. */
function twoPieces3do(over: Partial<UnitModelResult> = {}): UnitModelResult {
  return {
    ...twoPieces(),
    format: "3do",
    path: "objects3d/test.3do",
    texture2: undefined,
    ...over,
  };
}

/** Both of `twoPieces3do`'s textures in one sheet, each a quarter of it. */
function bothInOneSheet(): UnitTextureAtlas {
  return {
    texture: new THREE.Texture(),
    place: new Map([
      ["abc_skin_dds.dds", { u: 0, v: 0, du: 0.5, dv: 0.5 }],
      ["abc_other_dds.dds", { u: 0.5, v: 0.5, du: 0.5, dv: 0.5 }],
    ]),
  };
}

function uvsOf(mesh: THREE.Mesh): number[] {
  return [...(mesh.geometry.getAttribute("uv").array as Float32Array)];
}

describe("modelFormatLabel", () => {
  it("expands the format names a reader would not recognise", () => {
    expect(modelFormatLabel("3do")).toBe("3do (Total Annihilation)");
    expect(modelFormatLabel("dae")).toBe("dae (Collada)");
  });

  it("names a format it has no expansion for rather than calling it s3o", () => {
    // Every panel used to ask whether the format was `3do` and call everything
    // else `s3o`. That held while coilbox read two formats and was wrong the
    // moment it read a third.
    expect(modelFormatLabel("obj")).toBe("obj");
    expect(modelFormatLabel("s3o")).toBe("s3o");
  });
});

describe("missingTextures", () => {
  /**
   * The bug this guards: a resolved palette entry has no `file`, on purpose,
   * because nothing in the archive backs it. Reporting it as missing tells the
   * user the opposite of what happened (issue #2570).
   */
  it("does not report a resolved palette entry as missing", () => {
    const resolved = model({
      textures: [{ ...texture("/palette/3"), paletteColour: [10, 20, 30] }],
    });
    expect(missingTextures(resolved)).toHaveLength(0);
  });

  it("does not report a team-colour region as missing", () => {
    const team = model({
      textures: [{ ...texture("logo"), teamColour: true }],
    });
    expect(missingTextures(team)).toHaveLength(0);
  });

  it("does not report a texture that resolved to a file as missing", () => {
    expect(missingTextures(model())).toHaveLength(0);
  });

  it("still reports a texture with no file, no team colour and no palette colour", () => {
    const unresolved = texture("skin.dds");
    expect(missingTextures(model({ textures: [unresolved] }))).toEqual([
      unresolved,
    ]);
  });
});

describe("prepareTextureAtlas", () => {
  /** An `.s3o` names one texture for the whole model, so it is already down to
   *  one material and a sheet would only copy that texture. */
  it("has nothing to pack for an s3o", async () => {
    expect(await prepareTextureAtlas(twoPieces())).toBeNull();
  });

  it("has nothing to pack for a 3do naming a single texture", async () => {
    const one = twoPieces3do({
      textures: [texture("skin.dds", "abc_skin_dds.dds")],
    });
    expect(await prepareTextureAtlas(one)).toBeNull();
  });

  /** A `.3do` names its team-colour regions rather than painting them, so those
   *  have no file behind them and nothing to pack. */
  it("has nothing to pack when only one texture resolved to a file", async () => {
    const mostlyTeam = twoPieces3do({
      textures: [
        texture("skin.dds", "abc_skin_dds.dds"),
        { ...texture("logo"), teamColour: true },
      ],
    });
    expect(await prepareTextureAtlas(mostlyTeam)).toBeNull();
  });
});

describe("buildModel with an atlas", () => {
  /** The whole point: two textures were two materials and two draw calls, and
   *  one sheet makes them one of each (issue #2311). */
  it("merges the faces of two textures into one mesh", () => {
    const built = buildModel(twoPieces3do(), undefined, {
      merge: true,
      atlas: bothInOneSheet(),
    });
    expect(meshes(built.object)).toHaveLength(1);
    expect(triangles(built.object)).toBe(3);
    built.dispose();
  });

  /**
   * A `.3do` face is stretched over the whole of its texture, so its corners are
   * the corners of the unit square and have to come out as the corners of its
   * tile. A face left on the unit square would sample the whole sheet.
   */
  it("rewrites the texture coordinates into the tile", () => {
    const built = buildModel(twoPieces3do(), undefined, {
      atlas: bothInOneSheet(),
    });
    const [skin, , other] = meshes(built.object);
    expect(uvsOf(skin)).toEqual([0, 0, 0.5, 0, 0.5, 0.5]);
    expect(uvsOf(other)).toEqual([0.5, 0.5, 1, 0.5, 1, 1]);
    built.dispose();
  });

  /** A texture the sheet does not hold keeps the material it always had, so a
   *  model the packer only partly covered still draws whole. */
  it("leaves a texture that is not in the sheet on its own material", () => {
    const half = bothInOneSheet();
    half.place.delete("abc_other_dds.dds");
    const built = buildModel(twoPieces3do(), undefined, {
      merge: true,
      atlas: half,
    });
    expect(meshes(built.object)).toHaveLength(2);
    const [, other] = meshes(built.object);
    expect(uvsOf(other)).toEqual([0, 0, 1, 0, 1, 1]);
    built.dispose();
  });

  /** No sheet is exactly what it was before, which is what the lone-model
   *  viewer and every `.s3o` on the map get. */
  it("draws a mesh per texture with no sheet at all", () => {
    const built = buildModel(twoPieces3do(), undefined, { merge: true });
    expect(meshes(built.object)).toHaveLength(2);
    built.dispose();
  });
});

describe("buildModel materials", () => {
  /**
   * A `.3do` names its team-colour regions face by face, and a real one names
   * several: Balanced Annihilation's `armpw` names five. They are all the same
   * flat colour, so one material is enough and five was five draw calls.
   */
  it("paints every team-colour region from one material", () => {
    const many = twoPieces3do({
      root: {
        name: "base",
        offset: [0, 0, 0],
        groups: [face("logo", 0), face("stripe", 2), face("badge", 4)],
        children: [],
      },
      textures: [
        { ...texture("logo"), teamColour: true },
        { ...texture("stripe"), teamColour: true },
        { ...texture("badge"), teamColour: true },
      ],
    });
    const built = buildModel(many, undefined, { merge: true });
    expect(meshes(built.object)).toHaveLength(1);
    expect(triangles(built.object)).toBe(3);
    built.dispose();
  });

  /** Two names on one file are the same material too. */
  it("draws two names sharing a file from one material", () => {
    const shared = twoPieces3do({
      root: {
        name: "base",
        offset: [0, 0, 0],
        groups: [face("skin.dds", 0), face("alias.dds", 2)],
        children: [],
      },
      textures: [
        texture("skin.dds", "abc_skin_dds.dds"),
        texture("alias.dds", "abc_skin_dds.dds"),
      ],
    });
    const built = buildModel(shared, undefined, { merge: true });
    expect(meshes(built.object)).toHaveLength(1);
    built.dispose();
  });

  /** A palette face and a team-colour one are different colours, so they stay
   *  apart however many names each of them goes under. */
  it("keeps a palette face off the team-colour material", () => {
    const mixed = twoPieces3do({
      root: {
        name: "base",
        offset: [0, 0, 0],
        groups: [face("logo", 0), face("ta_color5", 2), face(undefined, 4)],
        children: [],
      },
      textures: [{ ...texture("logo"), teamColour: true }],
    });
    const built = buildModel(mixed, undefined, { merge: true });
    expect(meshes(built.object)).toHaveLength(2);
    expect(triangles(built.object)).toBe(3);
    built.dispose();
  });

  /** The specimen this issue is about: a resolved palette entry draws in its
   *  own colour rather than the generic untextured grey. */
  it("draws a resolved palette entry in its real colour", () => {
    const withPalette = twoPieces3do({
      root: {
        name: "base",
        offset: [0, 0, 0],
        groups: [face("/palette/3", 0)],
        children: [],
      },
      textures: [{ ...texture("/palette/3"), paletteColour: [10, 20, 30] }],
    });
    const built = buildModel(withPalette, undefined, { merge: true });
    const [mesh] = meshes(built.object);
    const material = mesh.material as THREE.MeshStandardMaterial;
    expect(material.color.equals(new THREE.Color(0x0a141e))).toBe(true);
    built.dispose();
  });

  /** Two different entries are two different colours, so they must stay two
   *  different materials rather than collapsing onto one, the way two
   *  team-colour names collapse onto the one stand-in colour above. */
  it("draws two different palette entries as two different materials", () => {
    const twoColours = twoPieces3do({
      root: {
        name: "base",
        offset: [0, 0, 0],
        groups: [face("/palette/3", 0), face("/palette/9", 2)],
        children: [],
      },
      textures: [
        { ...texture("/palette/3"), paletteColour: [10, 20, 30] },
        { ...texture("/palette/9"), paletteColour: [200, 5, 5] },
      ],
    });
    const built = buildModel(twoColours, undefined, { merge: true });
    expect(meshes(built.object)).toHaveLength(2);
    built.dispose();
  });
});

describe("countVertices", () => {
  it("adds the vertices of every group in every piece", () => {
    const group = (vertices: number) => ({
      positions: new Array(vertices * 3).fill(0),
      normals: [],
      uvs: [],
      indices: [],
    });
    const root = {
      name: "base",
      offset: [0, 0, 0] as [number, number, number],
      groups: [group(3), group(4)],
      children: [
        {
          name: "turret",
          offset: [0, 0, 0] as [number, number, number],
          groups: [group(5)],
          children: [],
        },
      ],
    };
    expect(countVertices(root)).toBe(12);
  });
});

describe("how a model's textures wrap", () => {
  it.each(["s3o", "dae"])("repeats those of a .%s", (format) => {
    buildModel(model({ format }));
    expect(held).toEqual([false, false]);
  });

  it("holds the edge of a .3do's tiles", () => {
    buildModel(model({ format: "3do" }));
    expect(held).toEqual([true]);
  });
});
