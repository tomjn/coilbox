/** What a model picked off disk is called once it is read (#6824). */

import { describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({
  root: { name: "base", offset: [0, 0, 0], meshId: null, children: [] },
  texture: { key: null, name: "" },
  texture2: { key: null, name: "" },
  textures: [],
  missingTextures: [],
  radius: 1,
  height: 1,
  mid: [0, 0, 0],
}));
const dae = vi.hoisted(() => vi.fn());
const daeAsked = vi.hoisted(() => vi.fn());

vi.mock("../../bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../bindings")>()),
  legoRead3do: async () => model,
  legoReadDae: async () => model,
  legoImport3do: async () => model,
  legoImportDae: async (args: unknown) => {
    daeAsked(args);
    return { ...model, ...dae() };
  },
  legoImportGlb: async () => model,
}));

vi.mock("../../pack", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../pack")>()),
  loadPack: async () => ({ manifest: { id: "lego", version: "1" } }),
}));

import { readModel, stageProject } from "./ImportResult";

describe("readModel", () => {
  it.each([
    "3do",
    "dae",
    "obj",
    "3ds",
    "lwo",
    "blend",
    "glb",
    "DAE",
    "fbx",
    "STL",
  ])("names the unit after a .%s file without its extension", async (ext) => {
    const project = stageProject(await readModel({ path: `/x/armcom.${ext}` }));
    expect(project?.name).toBe("armcom");
    expect(project?.unitName).toBe("armcom");
  });
});

/** What the summary says of a file in one of the Assimp formats (#7284). */
describe("what readModel reports", () => {
  const report = async (path: string, result: object, own = true) => {
    dae.mockReturnValueOnce({
      meshes: 2,
      transformed: 0,
      imagesUsed: 1,
      droppedFaces: 0,
      unmapped: 0,
      animations: 0,
      embeddedTextures: 0,
      inventedRoot: false,
      unit: null,
      ...result,
    });
    const stage = await readModel({ path, own });
    if (stage.state !== "imported") throw new Error(stage.state);
    return stage;
  };

  it("counts an .fbx's animations", async () => {
    const stage = await report("/x/tank.fbx", { animations: 3 });
    expect(stage.file?.animations).toBe(3);
    expect(stage.refused).not.toContain("Assimp");
  });

  it("says a file is unmapped only when every piece is", async () => {
    const all = await report("/x/tank.stl", { unmapped: 2 });
    expect(all.file?.unmapped).toBe(true);
    expect(all.notes?.join()).toContain("2 pieces have no texture mapping");
    const one = await report("/x/tank.fbx", { unmapped: 1 });
    expect(one.file?.unmapped).toBe(false);
    expect(one.notes?.join()).toContain("1 piece has no texture mapping");
  });

  it("names the file for a picture stored inside an .fbx", async () => {
    const inside = { embeddedTextures: 1 };
    const missing = await report("/x/tank.fbx", {
      ...inside,
      texture: { key: null, name: "skin.png" },
    });
    expect(missing.imported.project.imported?.missingTexture).toBe("skin.png");
    expect(missing.notes?.join()).toContain("stored inside it");
    const found = await report("/x/tank.fbx", {
      ...inside,
      texture: { key: "abc.png", name: "skin.png" },
    });
    expect(found.notes).toEqual([]);
  });

  it("gives the unit a .dae states, but not for one out of a game", async () => {
    const own = await report("/x/tank.dae", { unit: 0.01 });
    expect(own.file?.unit).toBe(0.01);
    const game = await report("/x/tank.dae", { unit: 0.01 }, false);
    expect(game.file?.unit).toBeNull();
  });
});

/** A game's own model is drawn as the game draws it, with no texture out of its
 *  materials (#7311). */
describe("what readModel asks of an Assimp import", () => {
  it.each([
    ["/x/tank.dae", true, true],
    ["/x/tank.dae", false, false],
    ["/games/a.sdd/objects3d/tank.dae", true, false],
  ])("reads %s, own %s, as the maker's own: %s", async (path, own, asked) => {
    daeAsked.mockClear();
    await readModel({ path, own });
    expect(daeAsked).toHaveBeenCalledWith(
      expect.objectContaining({ path, own: asked }),
    );
  });
});
