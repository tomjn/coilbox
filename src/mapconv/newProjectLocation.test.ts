import { describe, expect, it, vi } from "vitest";
import { outsideProjects } from "./newProjectLocation";
import type { MapProject } from "./projects";

/** Folders holding a `coilbox-map.json`. */
const marked = new Set<string>();

vi.mock("./bindings", () => ({
  mcReadMapDoc: async ({ folder }: { folder: string }) => ({
    text: marked.has(folder) ? "{}" : null,
  }),
}));

const listed = (folderPath: string, rest: Partial<MapProject> = {}) =>
  ({ folderPath, kind: "compile", ...rest }) as MapProject;

describe("outsideProjects", () => {
  it("keeps a folder no project is at or above", async () => {
    expect(await outsideProjects("/work/out", [listed("/work/A")])).toBe(
      "/work/out",
    );
    expect(await outsideProjects("", [])).toBe("");
  });

  it("steps out of a listed project and its maps folder", async () => {
    const projects = [listed("/work/A", { outDir: "/work/A/maps" })];
    expect(await outsideProjects("/work/A/maps", projects)).toBe("/work");
    expect(await outsideProjects("/work/A", projects)).toBe("/work");
    expect(await outsideProjects("/work/A/maps/B/maps", projects)).toBe(
      "/work",
    );
  });

  it("takes a listed maps folder as the project around it", async () => {
    expect(
      await outsideProjects("/work/A/maps", [listed("/work/A/maps")]),
    ).toBe("/work");
  });

  it("steps out of a folder holding a project marker", async () => {
    marked.add("C:\\work\\A");
    expect(await outsideProjects("C:\\work\\A\\maps", [])).toBe("C:\\work");
  });
});
