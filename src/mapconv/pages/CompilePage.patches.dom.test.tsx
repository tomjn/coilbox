// @vitest-environment happy-dom
/**
 * The Patches tool on the Compile page (issue #6655): adding a picture, the panel's fields
 * and list, what undo takes back, and what Compile and Map size are given.
 *
 * The 3D view is not here. `usePatchEditing` and `usePatchArt` are replaced by stand-ins
 * that keep what the page gives them. The gestures have a test of their own.
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MapAppearance } from "../bindings";
import type { MapDoc, MapPatch } from "../mapDoc";
import type { PatchFault } from "../usePatchArt";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { PatchEditing } from "./components/usePatchEditing";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  file: null as null | object,
  open: vi.fn(),
  add: vi.fn(),
  compile: vi.fn(),
  clean: vi.fn(async () => ({ removed: [] as string[] })),
  editing: null as null | PatchEditing,
  shown: vi.fn(),
  look: null as null | MapAppearance,
  faults: [] as PatchFault[],
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: m.file }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcFileStamps: async () => ({ stamps: [] }),
  mcCompile: m.compile,
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({ text: m.doc && JSON.stringify(m.doc) }),
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcPackageList: async () => ({ files: [], missing: [] }),
  mcListTileSets: async () => ({ sets: [] }),
  mcProjectTiles: async () => ({ sets: [] }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({ dataUrl: null }),
  mcAddPatch: m.add,
  mcCleanPatches: m.clean,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: m.open, save: vi.fn() }));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "", lastTaFolder: "" },
    () => {},
  ],
}));
vi.mock("../useCompileFeatures", () => {
  const none = {
    ...{ placed: [], errors: [], loading: false, games: [], gameName: "" },
    ...{ chooseGame: () => {}, set: null, unmodelled: [], fromFiles: [] },
    ...{ types: [], typesLoading: false, source: null, custom: [] },
    ...{ customErrors: [], gameNames: [] },
  };
  return { useCompileFeatures: () => none };
});
vi.mock("../drafts", () => ({ useCompileDraft: () => [m.draft, () => {}] }));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../sourceHeights", async (original) => {
  const read = { heights: null, error: null, words: undefined };
  return { ...(await original<object>()), useSourceHeights: () => read };
});
vi.mock("../usePatchArt", () => ({
  usePatchArt: () => ({ texture: null, faults: m.faults, show: m.shown }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: ({ appearance }: { appearance: MapAppearance | null }) => {
    m.look = appearance;
    return null;
  },
}));
vi.mock("./components/usePatchEditing", () => ({
  usePatchEditing: (opts: PatchEditing) => {
    m.editing = opts;
  },
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: () => null,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", async () => {
  const { useEffect } = await import("react");
  return {
    PathField: ({
      label,
      onInfo,
    }: {
      label: string;
      onInfo?: (info: { width: number; height: number }) => void;
    }) => {
      useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
      return <input aria-label={label} readOnly />;
    },
  };
});

const patch = (id: string, over: Partial<MapPatch> = {}): MapPatch => ({
  ...{ id, name: `Photo ${id}`, picture: `.patches/${id}.png` },
  ...{ x: 500, z: 300, sizeX: 200, sizeZ: 100, angle: 0, blend: 32 },
  ...over,
});

configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

async function setup() {
  m.draft = {
    maintexture: "/m/texture.png",
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      minh: "0",
      maxh: "100",
    },
    mapinfo: { startRows: [] },
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Patches" }));
  await waitFor(() => expect(m.editing?.active).toBe(true));
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
/** The patches in the document as it was last saved. */
const patches = () => {
  const text = m.saved.at(-1);
  return text ? (JSON.parse(text) as MapDoc).patches : undefined;
};
const type = (label: string, text: string) => {
  const field = panel().getByLabelText(label);
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, { doc: null, saved: [], editing: null, faults: [] });
  Object.assign(m, { file: null });
  m.open.mockReset();
  m.add.mockReset();
  m.compile.mockReset();
  m.shown.mockReset();
  m.clean.mockClear();
});

describe("Add picture", () => {
  it("copies the picture into the project and puts it on the map, as one step", async () => {
    m.open.mockResolvedValue("/home/me/Old road.PNG");
    m.add.mockResolvedValue({
      picture: ".patches/coilbox-1.png",
      width: 300,
      height: 200,
    });
    await setup();
    fireEvent.click(button("Add picture"));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(m.add).toHaveBeenCalledWith({
      folder: "/m",
      source: "/home/me/Old road.PNG",
      width: 1024,
      height: 1024,
    });
    expect(patches()?.[0]).toMatchObject({
      name: "Old road",
      picture: ".patches/coilbox-1.png",
      ...{ x: 512, z: 512, sizeX: 300, sizeZ: 200, angle: 0, blend: 32 },
    });
    // It is selected, so its fields are there.
    expect(panel().getByLabelText<HTMLInputElement>("Width").value).toBe("300");

    fireEvent.click(button("Undo"));
    await waitFor(() => expect(patches()).toBeUndefined());
  });

  it("says why a picture is refused, and changes nothing", async () => {
    m.open.mockResolvedValue("/home/me/huge.png");
    m.add.mockRejectedValue(new Error("Make the picture smaller first."));
    await setup();
    fireEvent.click(button("Add picture"));
    expect((await panel().findByRole("alert")).textContent).toBe(
      "Make the picture smaller first.",
    );
    expect(m.saved).toEqual([]);
  });

  it("adds nothing once the author has left the page", async () => {
    let come = () => {};
    m.add.mockImplementation(
      () =>
        new Promise((done) => {
          come = () => done({ picture: "a", width: 10, height: 10 });
        }),
    );
    m.open.mockResolvedValue("/home/me/a.png");
    await setup();
    fireEvent.click(button("Add picture"));
    await waitFor(() => expect(m.add).toHaveBeenCalled());
    cleanup();
    come();
    // Longer than the document waits before it is saved.
    await new Promise((done) => setTimeout(done, 450));
    expect(m.saved).toEqual([]);
  });

  it("does nothing when no file is chosen", async () => {
    m.open.mockResolvedValue(null);
    await setup();
    fireEvent.click(button("Add picture"));
    await waitFor(() => expect(m.open).toHaveBeenCalled());
    await act(async () => {});
    expect(m.add).not.toHaveBeenCalled();
  });

  it("waits for the pictures that nothing names to be deleted", async () => {
    let end = () => {};
    m.clean.mockImplementationOnce(
      () =>
        new Promise((done) => {
          end = () => done({ removed: [] });
        }),
    );
    m.open.mockResolvedValue("/home/me/a.png");
    m.add.mockResolvedValue({ picture: "a", width: 10, height: 10 });
    await setup();
    await waitFor(() => expect(m.clean).toHaveBeenCalledTimes(1));
    expect(m.clean).toHaveBeenCalledWith({ folder: "/m" });
    fireEvent.click(button("Add picture"));
    await waitFor(() => expect(m.open).toHaveBeenCalled());
    await act(async () => {});
    expect(m.add).not.toHaveBeenCalled();
    end();
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(m.clean).toHaveBeenCalledTimes(1);
  });
});

describe("the panel", () => {
  it("changes the place, size, angle and blend width, each as one step", async () => {
    m.doc = { patches: [patch("a")] };
    await setup();
    fireEvent.click(await panel().findByRole("button", { name: "Photo a" }));
    for (const [label, text, want] of [
      ["X", "250", { x: 250 }],
      ["Width", "300", { sizeX: 300 }],
      ["Depth", "150", { sizeZ: 150 }],
      ["Angle in degrees", "-30", { angle: 330 }],
      ["Blend width", "0", { blend: 0 }],
    ] as const) {
      const before = patches()?.[0] ?? patch("a");
      type(label, text);
      await waitFor(() => expect(patches()?.[0]).toMatchObject(want));
      fireEvent.click(button("Undo"));
      await waitFor(() => expect(patches()?.[0]).toEqual(before));
      fireEvent.click(button("Redo"));
      await waitFor(() => expect(patches()?.[0]).toMatchObject(want));
    }
    // No size is 0 and no blend width under it.
    const last = m.saved.length;
    type("Width", "0");
    type("Blend width", "-5");
    type("Z", "north");
    await act(async () => new Promise((done) => setTimeout(done, 450)));
    expect(m.saved).toHaveLength(last);
  });

  it("lists the top patch first, and moves one up and down", async () => {
    m.doc = { patches: [patch("a"), patch("b")] };
    await setup();
    const names = () =>
      panel()
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    await waitFor(() => expect(names()).toEqual(["Photo b", "Photo a"]));
    expect(button("Move Photo b up").disabled).toBe(true);
    expect(button("Move Photo a down").disabled).toBe(true);
    fireEvent.click(button("Move Photo a up"));
    await waitFor(() =>
      expect(patches()?.map(({ id }) => id)).toEqual(["b", "a"]),
    );
    expect(names()).toEqual(["Photo a", "Photo b"]);
  });

  it("deletes the selected patch, which undo brings back", async () => {
    m.doc = { patches: [patch("a")] };
    await setup();
    fireEvent.click(await panel().findByRole("button", { name: "Photo a" }));
    fireEvent.click(button("Delete patch"));
    await waitFor(() => expect(m.saved.length).toBeGreaterThan(0));
    expect(patches()).toBeUndefined();
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(patches()).toEqual([patch("a")]));
  });

  it("says that patches are not mirrored on a map with a symmetry", async () => {
    m.doc = { symmetry: "eastWest" };
    await setup();
    expect(await panel().findByText(/Patches are not mirrored/)).toBeTruthy();
  });

  it("says why a picture cannot be read", async () => {
    m.doc = { patches: [patch("a")] };
    m.faults = [{ patch: patch("a"), why: "the file is gone" }];
    await setup();
    expect(await panel().findByText("the file is gone")).toBeTruthy();
  });
});

describe("the map", () => {
  it("shows a drag without writing it, and moves the patch once at its end", async () => {
    m.doc = { patches: [patch("a"), patch("b")] };
    await setup();
    await waitFor(() => expect(m.editing?.patches).toHaveLength(2));
    await act(async () => m.editing?.onDrag("a", { x: 40.4, z: 10 }));
    expect(m.shown).toHaveBeenLastCalledWith([
      patch("a", { x: 540, z: 310 }),
      patch("b"),
    ]);
    expect(m.saved).toEqual([]);
    await act(async () => {
      m.editing?.onDrag("a", null);
      m.editing?.onMove("a", { x: 40.4, z: 10 });
    });
    expect(m.shown).toHaveBeenLastCalledWith(null);
    await waitFor(() =>
      expect(patches()?.[0]).toEqual(patch("a", { x: 540, z: 310 })),
    );
  });

  it("turns and deletes the selected patch from the keys", async () => {
    m.doc = { patches: [patch("a")] };
    await setup();
    await waitFor(() => expect(m.editing?.patches).toHaveLength(1));
    await act(async () => m.editing?.onSelect("a"));
    await act(async () => m.editing?.onTurn(-15));
    await waitFor(() => expect(patches()?.[0].angle).toBe(345));
    await act(async () => m.editing?.onDelete());
    await waitFor(() => expect(patches()).toBeUndefined());
  });
});

it("gives Compile the patches, and what the sea floor is painted for", async () => {
  m.doc = { patches: [patch("a")] };
  m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
  m.file = {
    waterSurfaceAlpha: 3,
    waterSurfaceColor: [0, 0.5, 1],
    waterBaseColor: [1, 1, 1],
  };
  await setup();
  await panel().findByRole("button", { name: "Photo a" });
  await waitFor(() => expect(m.look?.waterAlpha).toBe(3));
  fireEvent.click(button("Compile"));
  await waitFor(() => expect(m.compile).toHaveBeenCalled());
  const { patches: given, tiles } = m.compile.mock.calls[0][0];
  expect(tiles).toBeUndefined();
  expect(given).toMatchObject({ folder: "/m", patches: [patch("a")] });
  expect(given.paint.cover).toBeCloseTo(0.4);
});

it("cannot be made symmetric with a patch", async () => {
  m.doc = { symmetry: "eastWest", patches: [patch("a")] };
  await setup();
  fireEvent.click(button(/^Symmetry/));
  const make = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Make symmetric",
  });
  expect(make.disabled).toBe(true);
});
