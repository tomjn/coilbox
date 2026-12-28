// @vitest-environment happy-dom

/**
 * What a prune leaves in the texture store while a unit is open (#6749).
 *
 * The document, its autosave and the list of saved units are the real ones. The
 * disk is a fake one behind the bindings, and its prune deletes as Rust's does.
 */

import { cleanup, render } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const textures = new Set<string>();
const units = new Map<string, string>();
let holdWrites: Promise<void> | null = null;
/** Files Rust could not read, and whether it could read the folders at all. */
let unread: string[] = [];
let folderFails = false;

vi.mock("./bindings", () => ({
  legoList: async () => {
    if (folderFails) throw new Error("could not read the projects folder");
    return {
      projects: [...units].map(([id, json]) => ({ id, json })),
      compounds: [],
      unread,
      root: "/data/lego",
    };
  },
  legoSave: async ({ id, json }: { id: string; json: string }) => {
    await holdWrites;
    units.set(id, json);
    return {};
  },
  legoTexturePrune: async ({ keep }: { keep: string[] }) => {
    for (const key of [...textures])
      if (!keep.includes(key)) textures.delete(key);
    return { removed: 0 };
  },
}));

import { type LegoProject, newProject } from "./model";
import { refreshProjects } from "./projects";
import { pruneTextures } from "./textureStore";
import { type LegoDocumentSession, useLegoDocument } from "./useLegoDocument";

function imported(id: string, key: string): LegoProject {
  return {
    ...newProject({
      id,
      rootPieceId: "base",
      name: id,
      packId: "lego",
      packVersion: "1",
      now: "2026-12-26T00:00:00Z",
    }),
    imported: {
      source: `/tmp/${id}.s3o`,
      texture: { key, name: "skin.dds" },
    },
  };
}

function Harness({
  id,
  onSession,
}: {
  id: string;
  onSession: (doc: LegoDocumentSession) => void;
}) {
  onSession(useLegoDocument(id));
  return null;
}

function openUnit(id: string) {
  let latest: LegoDocumentSession | null = null;
  const { unmount } = render(
    <Harness
      id={id}
      onSession={(doc) => {
        latest = doc;
      }}
    />,
  );
  const doc = () => latest as unknown as LegoDocumentSession;
  /** What the builder does when a texture is picked, refreshed or built. */
  const change = async (key: string) => {
    textures.add(key);
    await act(async () => {
      doc().edit((project) => ({
        ...project,
        imported: project.imported && {
          ...project.imported,
          texture: { key, name: "skin.dds" },
        },
      }));
      await pruneTextures([key]);
    });
  };
  return { doc, change, unmount };
}

const autosave = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 200 })),
  );
  holdWrites = null;
  unread = [];
  folderFails = false;
  textures.clear();
  units.clear();
  for (const [id, key] of [
    ["walker", "a.dds"],
    ["tank", "t.dds"],
  ]) {
    textures.add(key);
    units.set(id, JSON.stringify(imported(id, key)));
  }
  textures.add("dead.dds");
  await refreshProjects();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("changing the texture of an open unit twice", () => {
  it("keeps what undo and redo can bring back, and clears what nothing names", async () => {
    const unit = openUnit("walker");
    await unit.change("b.dds");
    await autosave();
    await unit.change("c.dds");
    await autosave();
    expect([...textures].sort()).toEqual(["a.dds", "b.dds", "c.dds", "t.dds"]);

    act(() => unit.doc().undo());
    act(() => unit.doc().undo());
    await autosave();
    expect(unit.doc().project?.imported?.texture?.key).toBe("a.dds");
    // Another unit's export prunes too, while both changes can be redone.
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(["a.dds", "b.dds", "c.dds", "t.dds"]);
  });

  it("lets the history go when the page closes", async () => {
    const unit = openUnit("walker");
    await unit.change("b.dds");
    await autosave();
    unit.unmount();
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(["b.dds", "t.dds"]);
  });
});

describe("a unit closed before its save has finished", () => {
  it("keeps the texture that save is about to name", async () => {
    const unit = openUnit("walker");
    await unit.change("b.dds");
    await autosave();
    act(() => unit.doc().undo());
    let finish = () => {};
    holdWrites = new Promise((resolve) => {
      finish = resolve;
    });
    unit.unmount();

    // The stored unit still names b, and a is what the running save names.
    const other = openUnit("tank");
    await other.change("t2.dds");
    expect(textures.has("a.dds")).toBe(true);
    await act(async () => {
      finish();
      await vi.advanceTimersByTimeAsync(0);
    });
  });
});

describe("clearing when the saved units cannot all be read (#7029)", () => {
  const everything = ["a.dds", "dead.dds", "t.dds"];

  it("deletes nothing while a unit's file is damaged", async () => {
    units.set("tank", units.get("tank")?.slice(0, -20) ?? "");
    await refreshProjects();
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(everything);
  });

  it("deletes nothing while a unit's file cannot be read", async () => {
    units.delete("tank");
    unread = ["projects/tank.json"];
    await refreshProjects();
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(everything);
  });

  it("deletes nothing while the folder cannot be read", async () => {
    folderFails = true;
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(everything);
  });

  it("clears again once every unit can be read", async () => {
    unread = ["projects/tank.json"];
    await refreshProjects();
    unread = [];
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(["a.dds", "t.dds"]);
  });

  it("keeps the texture of a unit another coilbox saved since the last read", async () => {
    textures.add("other.dds");
    units.set("other", JSON.stringify(imported("other", "other.dds")));
    await pruneTextures([]);
    expect([...textures].sort()).toEqual(["a.dds", "other.dds", "t.dds"]);
  });
});
