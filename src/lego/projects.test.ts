import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./bindings", () => ({
  legoDelete: vi.fn().mockResolvedValue(undefined),
  legoList: vi.fn().mockResolvedValue({
    projects: [],
    compounds: [],
    unread: [],
    root: "/data/lego",
  }),
  legoPictureSave: vi.fn(),
  legoSave: vi.fn().mockResolvedValue(undefined),
  legoThumbSave: vi.fn(),
}));

import { legoDelete, legoList, legoSave, legoThumbSave } from "./bindings";
import { type LegoProject, newProject } from "./model";
import {
  deleteCompound,
  deleteProject,
  documentBeingSaved,
  documentsBeingSaved,
  getCachedProject,
  refreshProjects,
  saveCompound,
  savedCompounds,
  savedUnitsAndModules,
  saveProject,
  saveThumbnailPng,
} from "./projects";

const builtIn = {
  ...newProject({
    id: "builtin.wheel",
    rootPieceId: "w",
    name: "Wheel",
    packId: "lego",
    packVersion: "1",
    now: "2026-10-17T00:00:00.000Z",
  }),
  category: "Wheel",
};

beforeEach(() => {
  vi.mocked(legoSave).mockClear();
  vi.mocked(legoDelete).mockClear();
});

describe("built in modules in the store", () => {
  it("saves a change to a built in module as the user's own copy", async () => {
    const saved = await saveCompound({ ...builtIn, tags: ["mine"] });
    expect(saved.id).not.toBe("builtin.wheel");
    expect(saved.name).toBe("Wheel copy");
    expect(saved.tags).toEqual(["mine"]);
    const call = vi.mocked(legoSave).mock.calls[0]?.[0];
    expect(call?.kind).toBe("compound");
    expect(call?.id).toBe(saved.id);
  });

  it("saves the user's own module under its own id", async () => {
    const saved = await saveCompound({ ...builtIn, id: "mine" });
    expect(saved.id).toBe("mine");
    expect(saved.name).toBe("Wheel");
  });

  it("refuses to delete a built in module", async () => {
    await expect(deleteCompound("builtin.wheel")).rejects.toThrow(
      "cannot be deleted",
    );
    expect(legoDelete).not.toHaveBeenCalled();
  });
});

describe("the saved compound parts, for a check before one is saved", () => {
  const answer = (over: object) =>
    vi.mocked(legoList).mockResolvedValueOnce({
      projects: [],
      compounds: [
        { id: "mine", json: JSON.stringify({ ...builtIn, id: "mine" }) },
      ],
      unread: [],
      root: "/data/lego",
      ...over,
    });

  it("are read from the disk each time", async () => {
    answer({});
    expect((await savedCompounds("other")).map(({ id }) => id)).toEqual([
      "mine",
    ]);
    answer({ compounds: [] });
    expect(await savedCompounds("other")).toEqual([]);
  });

  it("are no answer when the folder or that file could not be read", async () => {
    answer({ unread: ["compounds"] });
    await expect(savedCompounds("other")).rejects.toThrow("could not be read");
    answer({ compounds: [{ id: "broken", json: "{" }] });
    await expect(savedCompounds("broken")).rejects.toThrow("could not be read");
    answer({ compounds: [{ id: "broken", json: "{" }] });
    expect(await savedCompounds("other")).toEqual([]);
  });
});

describe("saves of one unit that overlap (#6715)", () => {
  const named = (name: string): LegoProject => ({
    ...builtIn,
    id: "walker",
    name,
  });
  /** A disk whose writes and reads finish when the test says so. */
  function slowDisk() {
    let disk: string | null = null;
    const writes: (() => void)[] = [];
    const reads: (() => void)[] = [];
    vi.mocked(legoSave).mockImplementation(
      ({ json }) =>
        new Promise((resolve) =>
          writes.push(() => {
            disk = json;
            resolve({});
          }),
        ),
    );
    vi.mocked(legoList).mockImplementation(() => {
      const found = {
        projects: disk ? [{ id: "walker", json: disk }] : [],
        compounds: [],
        unread: [],
        root: "/data/lego",
      };
      return new Promise((resolve) => reads.push(() => resolve(found)));
    });
    return { writes, reads, name: () => disk && JSON.parse(disk).name };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  afterEach(() => {
    vi.mocked(legoSave).mockResolvedValue({});
    vi.mocked(legoList).mockResolvedValue({
      projects: [],
      compounds: [],
      unread: [],
      root: "/data/lego",
    });
  });

  it("are written in the order they were asked for", async () => {
    const disk = slowDisk();
    const first = saveProject(named("one"));
    const second = saveProject(named("two"));
    // The second does not start until the first is on disk.
    expect(disk.writes).toHaveLength(1);
    disk.writes[0]();
    await settle();
    disk.writes[1]();
    await settle();
    for (const read of disk.reads) read();
    await Promise.all([first, second]);

    expect(disk.name()).toBe("two");
  });

  it("leave the list on the last one when an earlier read of the disk ends later", async () => {
    const disk = slowDisk();
    const first = saveProject(named("one"));
    const second = saveProject(named("two"));
    disk.writes[0]();
    await settle();
    disk.writes[1]();
    await settle();
    disk.reads[1]();
    await second;
    disk.reads[0]();
    await first;

    expect(getCachedProject("walker")?.name).toBe("two");
  });

  it("count a save that ends during the read before a clearing", async () => {
    const disk = slowDisk();
    const saving = saveProject(named("one"));
    const inUse = savedUnitsAndModules();
    disk.writes[0]();
    await settle();
    disk.reads[1]();
    await saving;
    // Started before the write, so it found nothing.
    disk.reads[0]();
    expect((await inUse)?.map((p) => p.name)).toContain("one");
  });

  it("offer the last version, and count it as in use, until the list has it", async () => {
    const disk = slowDisk();
    const saving = saveProject(named("three"));
    expect(documentBeingSaved("walker")?.name).toBe("three");
    const inUse = savedUnitsAndModules();
    disk.reads[0]();
    expect((await inUse)?.map((p) => p.name)).toContain("three");
    disk.writes[0]();
    await settle();
    expect(documentBeingSaved("walker")?.name).toBe("three");
    disk.reads[1]();
    await saving;
    expect(documentBeingSaved("walker")).toBeUndefined();
  });

  it("all count while they are on their way, and not only the last (#7302)", async () => {
    const disk = slowDisk();
    const first = saveProject(named("one"));
    const second = saveProject(named("two"));
    const both = documentsBeingSaved("walker").map((p) => p.name);
    const others = documentsBeingSaved("other");
    disk.writes[0]();
    await settle();
    disk.writes[1]();
    await settle();
    for (const read of disk.reads) read();
    await Promise.all([first, second]);
    // Checked at the end, since a write left waiting holds up the next test.
    expect(both).toEqual(["one", "two"]);
    expect(others).toEqual([]);
    expect(documentsBeingSaved("walker")).toEqual([]);
  });

  it("still write the next one when one fails", async () => {
    vi.mocked(legoSave).mockRejectedValueOnce(new Error("disk full"));
    const first = saveProject(named("one"));
    const second = saveProject(named("two"));
    await expect(first).rejects.toThrow("disk full");
    await expect(second).resolves.toMatchObject({ name: "two" });
  });
});

describe("a folder that cannot be read after a write (#7029)", () => {
  const walker = { ...builtIn, id: "walker", name: "old" };
  beforeEach(async () => {
    vi.mocked(legoList).mockResolvedValue({
      projects: [{ id: "walker", json: JSON.stringify(walker) }],
      compounds: [],
      unread: [],
      root: "/data/lego",
    });
    await refreshProjects();
    vi.mocked(legoList).mockRejectedValue(new Error("could not read"));
  });
  afterEach(() => {
    vi.mocked(legoList).mockResolvedValue({
      projects: [],
      compounds: [],
      unread: [],
      root: "/data/lego",
    });
  });

  it("does not fail the save, and lists the saved version", async () => {
    await expect(
      saveProject({ ...walker, name: "new" }),
    ).resolves.toMatchObject({ name: "new" });
    expect(getCachedProject("walker")?.name).toBe("new");
  });

  it("does not fail the delete, and drops the unit", async () => {
    await deleteProject("walker");
    expect(getCachedProject("walker")).toBeUndefined();
  });
});

describe("a list with one folder that could not be read (#7029)", () => {
  const walker = { ...builtIn, id: "walker", name: "old" };
  const wheel = { ...builtIn, id: "wheel" };
  const item = (d: LegoProject) => ({ id: d.id, json: JSON.stringify(d) });
  const answer = (found: Partial<Awaited<ReturnType<typeof legoList>>>) =>
    vi.mocked(legoList).mockResolvedValue({
      projects: [],
      compounds: [],
      unread: [],
      root: "/data/lego",
      ...found,
    });
  beforeEach(async () => {
    answer({ projects: [item(walker)], compounds: [item(wheel)] });
    await refreshProjects();
  });
  afterEach(() => {
    answer({});
  });

  it("still lists the units when the compound parts cannot be read", async () => {
    answer({ projects: [item(walker)], unread: ["compounds"] });
    const found = await refreshProjects();
    expect(found.projects.map((p) => p.id)).toEqual(["walker"]);
    expect(found.compounds.map((p) => p.id)).toEqual(["wheel"]);
    expect(await savedUnitsAndModules()).toBeNull();
  });

  it("keeps the listed units, and takes a save and a delete, when theirs cannot", async () => {
    answer({ unread: ["projects"] });
    await refreshProjects();
    expect(getCachedProject("walker")?.name).toBe("old");
    await saveProject({ ...walker, name: "new" });
    expect(getCachedProject("walker")?.name).toBe("new");
    await deleteProject("walker");
    expect(getCachedProject("walker")).toBeUndefined();
  });

  it("stays on the last of two saves when the first one's read ends later", async () => {
    const reads: (() => void)[] = [];
    vi.mocked(legoList).mockImplementation(
      () =>
        new Promise((resolve) =>
          reads.push(() =>
            resolve({
              projects: [],
              compounds: [],
              unread: ["projects"],
              root: "/data/lego",
            }),
          ),
        ),
    );
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const first = saveProject({ ...walker, name: "one" });
    await settle();
    const second = saveProject({ ...walker, name: "two" });
    await settle();
    reads[1]();
    await second;
    reads[0]();
    await first;
    expect(getCachedProject("walker")?.name).toBe("two");
  });
});

describe("saveThumbnailPng (#3239)", () => {
  it("stores the bytes of a PNG data URL as the unit's thumbnail", async () => {
    // The PNG signature's first four bytes.
    await saveThumbnailPng("unit-1", "data:image/png;base64,iVBORw==");
    expect(vi.mocked(legoThumbSave)).toHaveBeenCalledWith({
      id: "unit-1",
      png: [0x89, 0x50, 0x4e, 0x47],
    });
  });

  it("refuses anything that is not a PNG data URL", async () => {
    vi.mocked(legoThumbSave).mockClear();
    await expect(
      saveThumbnailPng("unit-1", "data:image/jpeg;base64,AA=="),
    ).rejects.toThrow();
    expect(vi.mocked(legoThumbSave)).not.toHaveBeenCalled();
  });
});
