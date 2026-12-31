import { beforeEach, describe, expect, it, vi } from "vitest";

const { tree, file, evaluate } = vi.hoisted(() => ({
  tree: vi.fn(),
  file: vi.fn(),
  evaluate: vi.fn(),
}));
vi.mock("@/content/bindings", () => ({
  unitsyncArchiveTree: tree,
  unitsyncArchiveFile: file,
}));
vi.mock("./bindings", () => ({ scenarioEvalMission: evaluate }));

import { readMapRooms } from "./readMapRooms";

/** Issue #7510: the rooms and doors of an installed map. */
const target = { enginePath: "/engine", dataDir: "/data" };
const rooms = { across: 1, down: 1, rows: ["rrrr"], doors: [] };

/** A map with these files, by what each returns. An error is what its Lua throws. */
function map(files: Record<string, unknown>) {
  tree.mockResolvedValue({
    files: Object.keys(files).map((path) => ({ path, size: 1 })),
    archivePath: "/data/maps/base.sd7",
    errors: [],
  });
  file.mockImplementation(async (args: { file: string }) => ({
    dataUrl: `data:application/octet-stream;base64,${btoa(args.file)}`,
    errors: [],
  }));
  evaluate.mockImplementation(async ({ source }: { source: string }) => {
    if (files[source] instanceof Error) throw files[source];
    return { mission: files[source] };
  });
}
const read = () => readMapRooms(target, "Base 1.0");

beforeEach(() => vi.clearAllMocks());

describe("reading the rooms of a map", () => {
  it("reads nothing of a map without the file, which has no rooms", async () => {
    map({ "mapinfo.lua": {} });
    expect(await read()).toBeNull();
    expect(file).not.toHaveBeenCalled();
  });

  it("finds the file whatever its case, and reads all of it from the archive's own file", async () => {
    map({ "MapConfig/Coilbox_Rooms.lua": rooms });
    expect(await read()).toEqual({ ...rooms, deformable: true });
    expect(file).toHaveBeenCalledWith({
      ...target,
      ...{ archive: "base.sd7", file: "MapConfig/Coilbox_Rooms.lua" },
      raw: true,
    });
  });

  it.each([
    [{ notDeformable: true }, false],
    [{ notdeformable: 1 }, false],
    [{ notDeformable: false }, true],
    [new Error("needs the engine"), true],
  ])(
    "takes from mapinfo.lua whether the ground can change: %o",
    async (info, deformable) => {
      map({ "mapconfig/coilbox_rooms.lua": rooms, "mapinfo.lua": info });
      expect((await read())?.deformable).toBe(deformable);
    },
  );

  it("fails for what it cannot read, which is not a map without rooms", async () => {
    map({});
    await expect(read()).rejects.toThrow("Base 1.0 has no files");
    map({ "mapconfig/coilbox_rooms.lua": new Error("syntax error") });
    await expect(read()).rejects.toThrow("syntax error");
    map({ "mapconfig/coilbox_rooms.lua": 3 });
    await expect(read()).rejects.toThrow("has no rooms in it");
    map({ "mapconfig/coilbox_rooms.lua": rooms });
    file.mockResolvedValue({ errors: [], failure: "could not read member" });
    await expect(read()).rejects.toThrow("could not read member");
  });
});
