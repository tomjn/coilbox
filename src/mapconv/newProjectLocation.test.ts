import { describe, expect, it, vi } from "vitest";
import { outsideProjects, suggestedLocation } from "./newProjectLocation";
import type { MapProject } from "./projects";

/** Folders holding a `coilbox-map.json`. */
const marked = new Set<string>();
/** Folders that are read only or not on the disk. */
const refused = new Set<string>();

vi.mock("./bindings", () => ({
  mcReadMapDoc: async ({ folder }: { folder: string }) => ({
    text: marked.has(folder) ? "{}" : null,
  }),
  mcCanMakeProject: async ({ parent }: { parent: string }) => {
    if (parent === "/broken") throw new Error("no answer");
    return { can: !refused.has(parent) };
  },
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

  it("steps out of a folder that a project writes its map to (#6641)", async () => {
    const projects = [listed("/work/A")];
    expect(
      await outsideProjects("/games/map/maps", projects, ["/games/map"]),
    ).toBe("/games");
    expect(
      await suggestedLocation({ lastOutDir: "/games/map" }, projects, [
        "/games/map",
      ]),
    ).toBe("/games");
  });

  it("steps out of a folder holding a project marker", async () => {
    marked.add("C:\\work\\A");
    expect(await outsideProjects("C:\\work\\A\\maps", [])).toBe("C:\\work");
  });
});

describe("suggestedLocation", () => {
  it("is empty for a folder no project can be made in (#6669)", async () => {
    refused.add("/locked").add("/gone");
    expect(await suggestedLocation({ lastOutDir: "/locked" }, [])).toBe("");
    expect(
      await suggestedLocation({ lastProjectParent: "/gone" }, [listed("/a")]),
    ).toBe("");
    expect(await suggestedLocation({ lastOutDir: "/broken" }, [])).toBe("");
  });

  it("checks the folder around a project, not the project", async () => {
    refused.add("/work/A/maps");
    expect(
      await suggestedLocation({ lastOutDir: "/work/A/maps" }, [
        listed("/work/A"),
      ]),
    ).toBe("/work");
  });

  it("is empty when nothing was used yet", async () => {
    expect(await suggestedLocation({}, [])).toBe("");
  });
});
