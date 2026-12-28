import { gunzipSync, gzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { legoGeometryUrl } from "../lib/assetUrl";
import {
  addMeshes,
  clearUnusedMeshes,
  geometryChanges,
  liftIntoUnit,
  pasteIntoUnit,
  trimLiftedMeshes,
} from "./liftIntoUnit";
import { type LegoProject, newProject } from "./model";
import {
  encodeRawGeometry,
  parseRawGeometry,
  type RawGeometry,
  type RawMesh,
} from "./rawGeometry";
import { geometryOf } from "./splitFixtures";

const save = vi.hoisted(() => vi.fn());
const list = vi.hoisted(() => vi.fn());
vi.mock("./bindings", () => ({
  legoGeometrySave: (args: unknown) => save(args),
  legoList: () => list(),
}));

/** One mesh of one vertex under `id`, at `x`. */
function geometry(id: string, x: number): RawGeometry {
  return {
    byId: new Map([
      [
        id,
        {
          id,
          vFirst: 0,
          vCount: 1,
          iFirst: 0,
          iCount: 3,
          bbox: { min: [x, 0, 0], max: [x, 0, 0] },
        },
      ],
    ]),
    vertices: new Float32Array([x, 0, 0, 0, 1, 0, 0, 0]),
    indices: new Uint32Array([0, 0, 0]),
  };
}

function base(id: string): LegoProject {
  return newProject({
    id,
    rootPieceId: `${id}-root`,
    name: id,
    packId: "lego",
    packVersion: "1",
    now: "2026-10-17T00:00:00Z",
  });
}

/** A module lifted from a game: one turret naming mesh `m0`. */
function turret(): LegoProject {
  const module = base("mod");
  return {
    ...module,
    pieces: [
      {
        ...module.pieces[0],
        name: "turret",
        meshId: "m0",
        lifted: {
          game: { name: "SF", archive: "sf.sdz" },
          member: "objects3d/armcom.s3o",
        },
      },
    ],
  };
}

let files: Map<string, RawGeometry>;

beforeEach(() => {
  files = new Map();
  save.mockReset();
  save.mockResolvedValue({ bytes: 0 });
  vi.stubGlobal("fetch", async (url: string) => {
    for (const [id, raw] of files) {
      if (url === legoGeometryUrl(id)) {
        return new Response(gzipSync(encodeRawGeometry(raw)));
      }
    }
    return new Response(null, { status: 404 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What was written, read back. */
function written(): RawGeometry {
  const { bytes } = save.mock.calls[0][0] as { bytes: number[] };
  return parseRawGeometry(gunzipSync(new Uint8Array(bytes)));
}

describe("liftIntoUnit", () => {
  it("starts the unit's own geometry file with the module's meshes", async () => {
    files.set("mod", geometry("m0", 5));

    const { module, raw } = await liftIntoUnit("unit", turret());

    expect(module.pieces[0].meshId).toBe("mod/m0");
    expect([...(raw?.byId.keys() ?? [])]).toEqual(["mod/m0"]);
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0][0] as { id: string }).id).toBe("unit");
    expect(written().byId.get("mod/m0")?.bbox.min).toEqual([5, 0, 0]);
  });

  it("records the box of each mesh on the module's pieces (#3269)", async () => {
    files.set("mod", geometry("m0", 5));

    const { module } = await liftIntoUnit("unit", turret());

    expect(module.pieces[0].meshBox).toEqual({
      min: [5, 0, 0],
      max: [5, 0, 0],
    });
  });

  it("keeps what the unit's file already holds", async () => {
    files.set("mod", geometry("m0", 5));
    files.set("unit", geometry("other/m0", 9));

    await liftIntoUnit("unit", turret());

    expect([...written().byId.keys()]).toEqual(["other/m0", "mod/m0"]);
  });

  it("writes nothing when the unit already holds the meshes", async () => {
    files.set("mod", geometry("m0", 5));
    files.set("unit", geometry("mod/m0", 5));

    const { raw } = await liftIntoUnit("unit", turret());

    expect(save).not.toHaveBeenCalled();
    expect([...(raw?.byId.keys() ?? [])]).toEqual(["mod/m0"]);
  });

  it("needs no file for a module of parts", async () => {
    const { raw } = await liftIntoUnit("unit", base("parts"));
    expect(raw).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("says which module's meshes are missing, and writes nothing", async () => {
    await expect(liftIntoUnit("unit", turret())).rejects.toThrow(
      /The meshes of mod could not be read/,
    );
    expect(save).not.toHaveBeenCalled();
  });
});

/** A pasted piece naming mesh `mod/m0`, as a lifted module's piece does once in a unit. */
function placed(): LegoProject {
  const module = turret();
  return {
    ...module,
    pieces: module.pieces.map((piece) => ({ ...piece, meshId: "mod/m0" })),
  };
}

const GONE = /The shapes of the copied pieces are not there any more/;

describe("pasteIntoUnit", () => {
  it("copies the pasted pieces' meshes out of the unit they were copied from", async () => {
    files.set("source", geometry("mod/m0", 5));

    const raw = await pasteIntoUnit("unit", "source", placed());

    expect([...(raw?.byId.keys() ?? [])]).toEqual(["mod/m0"]);
    expect((save.mock.calls[0][0] as { id: string }).id).toBe("unit");
    expect(written().byId.get("mod/m0")?.bbox.min).toEqual([5, 0, 0]);
  });

  it("keeps what the unit's file already holds", async () => {
    files.set("source", geometry("mod/m0", 5));
    files.set("unit", geometry("other/m0", 9));

    await pasteIntoUnit("unit", "source", placed());

    expect([...written().byId.keys()]).toEqual(["other/m0", "mod/m0"]);
  });

  it("copies nothing when pasting into the unit it was copied from", async () => {
    files.set("unit", geometry("mod/m0", 5));
    const raw = await pasteIntoUnit("unit", "unit", placed());
    expect(raw).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("writes nothing when the unit already holds the meshes", async () => {
    files.set("source", geometry("mod/m0", 5));
    files.set("unit", geometry("mod/m0", 5));

    await pasteIntoUnit("unit", "source", placed());

    expect(save).not.toHaveBeenCalled();
  });

  it("needs no file for pieces of parts", async () => {
    const raw = await pasteIntoUnit("unit", "source", base("parts"));
    expect(raw).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("says whose meshes are missing, and writes nothing", async () => {
    await expect(pasteIntoUnit("unit", "source", placed())).rejects.toThrow(
      /The meshes of mod could not be read/,
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses a paste when the other unit has only some of the meshes (#7302)", async () => {
    files.set("source", geometry("mod/m0", 5));
    files.set("unit", geometry("own", 1));
    const two = placed();
    two.pieces.push({ ...two.pieces[0], id: "b", meshId: "gone" });

    await expect(pasteIntoUnit("unit", "source", two)).rejects.toThrow(GONE);
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses a paste into the same unit when its file no longer has the mesh (#7302)", async () => {
    files.set("unit", geometry("other", 1));
    await expect(pasteIntoUnit("unit", "unit", placed())).rejects.toThrow(GONE);
    files.clear();
    await expect(pasteIntoUnit("unit", "unit", placed())).rejects.toThrow(GONE);
  });
});

/** A whole model's file: `count` meshes of `vertices` vertices each. */
function wholeModel(count: number, vertices: number): RawGeometry {
  const byId = new Map<string, RawMesh>();
  for (let n = 0; n < count; n++) {
    byId.set(`m${n}`, {
      id: `m${n}`,
      vFirst: n * vertices,
      vCount: vertices,
      iFirst: n * vertices * 3,
      iCount: vertices * 3,
      bbox: { min: [n, 0, 0], max: [n, 0, 0] },
    });
  }
  return {
    byId,
    vertices: new Float32Array(
      Array.from({ length: count * vertices * 8 }, (_, i) => i),
    ),
    indices: new Uint32Array(
      Array.from({ length: count * vertices * 3 }, (_, i) => i % vertices),
    ),
  };
}

describe("trimLiftedMeshes (#4337)", () => {
  it("leaves a file holding exactly the meshes the lifted pieces name", async () => {
    files.set("mod", wholeModel(6, 40));
    const whole = gzipSync(
      encodeRawGeometry(files.get("mod") as RawGeometry),
    ).length;

    const raw = await trimLiftedMeshes(turret());

    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0][0] as { id: string }).id).toBe("mod");
    expect([...written().byId.keys()]).toEqual(["m0"]);
    expect([...(raw?.byId.keys() ?? [])]).toEqual(["m0"]);
    const { bytes } = save.mock.calls[0][0] as { bytes: number[] };
    expect(bytes.length).toBeLessThan(whole);
  });

  it("keeps the mesh's vertices, so the trimmed module still goes into a unit", async () => {
    files.set("mod", wholeModel(6, 40));
    await trimLiftedMeshes(turret());
    files.set("mod", written());
    save.mockClear();

    const { module, raw } = await liftIntoUnit("unit", turret());

    expect(module.pieces[0].meshId).toBe("mod/m0");
    expect(raw?.byId.get("mod/m0")?.vCount).toBe(40);
    expect(raw?.vertices.length).toBe(40 * 8);
    expect(module.pieces[0].meshBox).toEqual({
      min: [0, 0, 0],
      max: [0, 0, 0],
    });
  });

  it("still loads a module whose file holds the whole model", async () => {
    files.set("mod", wholeModel(6, 40));

    const { module, raw } = await liftIntoUnit("unit", turret());

    expect(module.pieces[0].meshId).toBe("mod/m0");
    expect([...(raw?.byId.keys() ?? [])]).toEqual(["mod/m0"]);
  });

  it("writes nothing for a module without meshes", async () => {
    expect(await trimLiftedMeshes(base("parts"))).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("writes nothing when the file lacks a mesh the pieces name", async () => {
    files.set("mod", geometry("other", 1));
    await expect(trimLiftedMeshes(turret())).rejects.toThrow(
      /names meshes the lifted model's geometry file does not hold/,
    );
    expect(save).not.toHaveBeenCalled();
  });
});

describe("addMeshes (#7280)", () => {
  /** One triangle, `size` along each side. */
  const mesh = (id: string, size: number) => ({
    id,
    vertices: new Float32Array(
      [
        [0, 0, 0, 0, 1, 0, 0, 0],
        [size, 0, 0, 0, 1, 0, 1, 0],
        [0, 0, -size, 0, 1, 0, 0, 1],
      ].flat(),
    ),
    indices: new Uint32Array([0, 1, 2]),
  });

  it("writes them beside the meshes already there, with their boxes", async () => {
    files.set("unit", geometry("m0", 9));

    const raw = await addMeshes("unit", [mesh("a", 2), mesh("b", 3)]);

    expect([...raw.byId.keys()]).toEqual(["m0", "a", "b"]);
    const file = written();
    expect([...file.byId.values()]).toEqual([...raw.byId.values()]);
    expect([...file.vertices]).toEqual([...raw.vertices]);
    expect(file.byId.get("b")?.bbox).toEqual({
      min: [0, 0, -3],
      max: [3, 0, 0],
    });
  });

  it("throws when the file cannot be written", async () => {
    files.set("unit", geometry("m0", 9));
    save.mockRejectedValueOnce(new Error("disk full"));
    await expect(addMeshes("unit", [mesh("a", 2)])).rejects.toThrow(
      "disk full",
    );
  });

  it("loses nothing when two changes are made at once", async () => {
    files.set("unit", geometry("m0", 9));
    save.mockImplementation(async ({ bytes }: { bytes: number[] }) => {
      files.set("unit", parseRawGeometry(gunzipSync(new Uint8Array(bytes))));
      return { bytes: 0 };
    });

    await Promise.all([
      addMeshes("unit", [mesh("a", 2)]),
      addMeshes("unit", [mesh("b", 3)]),
    ]);

    expect([...(files.get("unit")?.byId.keys() ?? [])]).toEqual([
      "m0",
      "a",
      "b",
    ]);
  });
});

describe("clearUnusedMeshes (#7302)", () => {
  /** One triangle, `size` along each side. */
  const mesh = (id: string, size: number) => ({
    id,
    vertices: new Float32Array(
      [
        [0, 0, 0, 0, 1, 0, 0, 0],
        [size, 0, 0, 0, 1, 0, 1, 0],
        [0, 0, -size, 0, 1, 0, 0, 1],
      ].flat(),
    ),
    indices: new Uint32Array([0, 1, 2]),
  });
  const four = () =>
    geometryOf([mesh("a", 1), mesh("b", 2), mesh("c", 3), mesh("d", 4)]);

  /** The unit with one piece for each mesh. */
  function naming(...meshIds: string[]): LegoProject {
    const unit = base("unit");
    return {
      ...unit,
      pieces: [
        ...unit.pieces,
        ...meshIds.map((meshId, n) => ({
          ...unit.pieces[0],
          id: `p${n}`,
          name: `p${n}`,
          parentId: "unit-root",
          meshId,
        })),
      ],
    };
  }

  /** The unit's document on disk. */
  function saved(json: string | null) {
    list.mockResolvedValue({
      projects: json === null ? [] : [{ id: "unit", json }],
      compounds: [],
      unread: [],
      root: "",
    });
  }

  /** The shapes the builder shows. */
  let shown: RawGeometry;
  const adopt = vi.fn((raw: RawGeometry) => {
    shown = raw;
  });
  const clear = (documents: LegoProject[], since = geometryChanges("unit")) =>
    clearUnusedMeshes("unit", {
      since,
      documents: () => documents,
      held: () => shown,
      adopt,
    });

  const warn = vi.spyOn(console, "warn");

  beforeEach(() => {
    shown = four();
    files.set("unit", four());
    adopt.mockClear();
    warn.mockReset();
    warn.mockImplementation(() => {});
    list.mockReset();
    saved(JSON.stringify(naming("b", "d")));
    save.mockImplementation(async (sent: { id: string; bytes: number[] }) => {
      files.set(
        sent.id,
        parseRawGeometry(gunzipSync(new Uint8Array(sent.bytes))),
      );
      return { bytes: 0 };
    });
  });

  /** What draws a mesh: its box, its vertices and its triangles. */
  function drawn(raw: RawGeometry, id: string) {
    const found = raw.byId.get(id) as RawMesh;
    return {
      bbox: found.bbox,
      vertices: [
        ...raw.vertices.subarray(
          found.vFirst * 8,
          (found.vFirst + found.vCount) * 8,
        ),
      ],
      indices: [
        ...raw.indices.subarray(found.iFirst, found.iFirst + found.iCount),
      ],
    };
  }
  const inFile = () => [...(files.get("unit")?.byId.keys() ?? [])];

  it("leaves the meshes the pieces name, and they draw the same", async () => {
    await clear([naming("b", "d")]);

    expect(inFile()).toEqual(["b", "d"]);
    const file = files.get("unit") as RawGeometry;
    expect(file.vertices.length).toBe(6 * 8);
    for (const id of ["b", "d"]) {
      expect(drawn(file, id)).toEqual(drawn(four(), id));
    }
    expect(adopt).toHaveBeenCalledTimes(1);
    expect([...shown.byId.keys()]).toEqual(["b", "d"]);
  });

  it("reads and writes nothing when every mesh is named", async () => {
    await clear([naming("a", "b", "c", "d")]);
    expect(list).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
  });

  it("keeps a mesh that only an undo step names", async () => {
    await clear([naming("b", "d"), naming("a")]);
    expect(inFile()).toEqual(["a", "b", "d"]);
  });

  it("keeps a mesh that only the saved document names", async () => {
    saved(JSON.stringify(naming("b", "d", "c")));
    await clear([naming("b", "d")]);
    expect(inFile()).toEqual(["b", "c", "d"]);
  });

  it("keeps a mesh the saved document names in a field this build does not know", async () => {
    saved(
      JSON.stringify({ ...naming("b", "d"), later: { shapes: ["a"], c: 1 } }),
    );
    await clear([naming("b", "d")]);
    expect(inFile()).toEqual(["a", "b", "c", "d"]);
    expect(save).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
  });

  it("keeps a mesh two pieces share when one of them goes", async () => {
    saved(JSON.stringify(naming("b", "b")));
    await clear([naming("b")]);
    expect(inFile()).toEqual(["b"]);
  });

  it.each([
    ["a named mesh is not in the file", [naming("b", "gone")], undefined],
    ["the unit names no mesh", [base("unit")], undefined],
    ["the unit is not in the list", [naming("b")], null],
    ["the saved document is not JSON", [naming("b")], "{"],
    [
      "one piece of the saved document cannot be read",
      [naming("b")],
      JSON.stringify({ ...naming("b"), pieces: [...naming("b").pieces, 5] }),
    ],
    [
      "the saved document names a mesh that is not in the file",
      [naming("b")],
      JSON.stringify(naming("b", "gone")),
    ],
  ])("changes nothing when %s", async (_why, documents, json) => {
    if (json !== undefined) saved(json);
    await clear(documents);
    expect(save).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
  });

  it("changes nothing when the list cannot be read", async () => {
    list.mockRejectedValue(new Error("no folder"));
    await clear([naming("b")]);
    expect(save).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the file's entry for a named mesh is damaged", async () => {
    const damaged = four();
    const b = damaged.byId.get("b") as RawMesh;
    damaged.byId.set("b", { ...b, vCount: 1000 });
    files.set("unit", damaged);
    await clear([naming("b", "d")]);
    expect(save).not.toHaveBeenCalled();
  });

  it("leaves the old file when the write fails, and the next change still works", async () => {
    save.mockRejectedValueOnce(new Error("disk full"));
    await clear([naming("b", "d")]);

    expect(inFile()).toEqual(["a", "b", "c", "d"]);
    expect(adopt).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);

    await addMeshes("unit", [mesh("e", 5)]);
    expect(inFile()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("does nothing once a change to the unit's file was asked for", async () => {
    files.set("mod", geometry("m0", 5));
    const since = geometryChanges("unit");
    const lifted = liftIntoUnit("unit", turret());
    await Promise.all([lifted, clear([naming("b", "d")], since)]);

    expect(inFile()).toEqual(["a", "b", "c", "d", "mod/m0"]);
    expect(adopt).not.toHaveBeenCalled();
  });

  it("is not put off by a change to another unit's file", async () => {
    files.set("other", geometry("m0", 5));
    const since = geometryChanges("unit");
    await addMeshes("other", [mesh("e", 5)]);
    await clear([naming("b", "d")], since);
    expect(inFile()).toEqual(["b", "d"]);
  });

  /** A clearing that is under way: it has the file and waits for the list. */
  async function underWay() {
    const answer = await list();
    let go = () => {};
    list.mockReset();
    list.mockReturnValue(
      new Promise((resolve) => {
        go = () => resolve(answer);
      }),
    );
    const cleared = clear([naming("b", "d")]);
    await vi.waitFor(() => expect(list).toHaveBeenCalled());
    return { cleared, go };
  }

  it("loses nothing of a split asked for while it runs", async () => {
    const { cleared, go } = await underWay();
    const split = addMeshes("unit", [mesh("b1", 5), mesh("b2", 6)]);
    go();
    await Promise.all([cleared, split]);
    expect(inFile()).toEqual(["b", "d", "b1", "b2"]);
  });

  it("makes a paste into the same unit wait, and be refused for a mesh it took out", async () => {
    const { cleared, go } = await underWay();
    const paste = pasteIntoUnit("unit", "unit", naming("a"));
    go();
    await expect(paste).rejects.toThrow(GONE);
    await cleared;
  });

  it("does not let a paste use a mesh an earlier clearing is taking out, when the unit is opened again", async () => {
    const { cleared, go } = await underWay();
    // Opened again, with the shapes read before the file was written.
    const again = clear([naming("b", "d")]);
    const paste = pasteIntoUnit("unit", "unit", naming("a"));
    go();
    await expect(paste).rejects.toThrow(GONE);
    await Promise.all([cleared, again]);
    expect(inFile()).toEqual(["b", "d"]);
  });

  it("shows the file's shapes when an earlier clearing had already made it smaller", async () => {
    files.set("unit", geometryOf([mesh("b", 2), mesh("d", 4)]));
    await clear([naming("b", "d")]);
    expect(save).not.toHaveBeenCalled();
    expect([...shown.byId.keys()]).toEqual(["b", "d"]);
  });
});
