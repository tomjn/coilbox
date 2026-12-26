import { describe, expect, it, vi } from "vitest";
import type { FormDraft } from "./drafts";
import { cardPictures, type MapProject } from "./projects";

vi.mock("./bindings", () => ({ mcReadMapDoc: vi.fn() }));

const project = (own: Partial<MapProject>): MapProject => ({
  id: "/p",
  name: "m",
  folderPath: "/p",
  outDir: "/p/maps",
  kind: "compile",
  compileOpts: {
    maintexture: "/art/old.png",
    outSuffix: "m",
    noclamp: false,
    smooth: false,
  },
  previewPath: "/art/old.png",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastUsedAt: "2026-01-01T00:00:00.000Z",
  ...own,
});
const form = (own: Partial<FormDraft>) =>
  ({ maintexture: "/art/new.png", ...own }) as FormDraft;

describe("the pictures of a project's card", () => {
  it("start with the map as it was last compiled", () => {
    const p = project({ compiledPicture: "/elsewhere/n.jpg" });
    expect(cardPictures(p, form({}))[0]).toBe("/elsewhere/n.jpg");
  });

  it("find what an older coilbox compiled, also in another output folder", () => {
    expect(cardPictures(project({}), undefined)[0]).toBe("/p/maps/m.jpg");
    expect(cardPictures(project({}), form({ outDir: "/out" }))[0]).toBe(
      "/out/m.jpg",
    );
    expect(cardPictures(project({ outDir: "C:\\maps" }), undefined)[0]).toBe(
      "C:\\maps\\m.jpg",
    );
  });

  it("then have the ground picture that the project has now", () => {
    expect(cardPictures(project({}), form({}))).toEqual([
      "/p/maps/m.jpg",
      "/art/new.png",
    ]);
    expect(cardPictures(project({}), undefined)[1]).toBe("/art/old.png");
    // One that was taken away does not come back.
    expect(cardPictures(project({}), form({ maintexture: "" }))).toEqual([
      "/p/maps/m.jpg",
    ]);
  });

  it("have a decompiled map's own minimap after its ground picture", () => {
    const p = project({
      kind: "decompiled",
      compileOpts: undefined,
      outDir: undefined,
      previewPath: "/d/texture.png",
    });
    expect(cardPictures(p, undefined)).toEqual([
      "/d/texture.png",
      "/d/minimap.png",
    ]);
  });
});
