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

vi.mock("../../bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../bindings")>()),
  legoRead3do: async () => model,
  legoReadDae: async () => model,
  legoImport3do: async () => model,
  legoImportDae: async () => model,
  legoImportGlb: async () => model,
}));

vi.mock("../../pack", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../pack")>()),
  loadPack: async () => ({ manifest: { id: "lego", version: "1" } }),
}));

import { readModel, stageProject } from "./ImportResult";

describe("readModel", () => {
  it.each(["3do", "dae", "obj", "3ds", "lwo", "blend", "glb", "DAE"])(
    "names the unit after a .%s file without its extension",
    async (ext) => {
      const project = stageProject(
        await readModel({ path: `/x/armcom.${ext}` }),
      );
      expect(project?.name).toBe("armcom");
      expect(project?.unitName).toBe("armcom");
    },
  );
});
