// @vitest-environment happy-dom
/**
 * The Features tool on the Compile page (issue #6081): it offers what the
 * project's own files place and takes none until asked, a click places the
 * chosen feature at the angle set, a drag is one change, the keys and the panel
 * turn, move and delete, and undo takes each back.
 *
 * The 3D view is not here. The page's `useFeatureEditing` is replaced by a
 * stand-in that keeps the callbacks the page gives it, so a click, a drag and a
 * key are sent to the page the way the real hook sends them. The hook is tested
 * on its own in `useFeatureEditing.dom.test.tsx`.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeatureType } from "@/content/bindings";
import type { MapFeature } from "../mapDoc";
import type { Stroke } from "../scatter";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

type Editing = {
  active: boolean;
  features: MapFeature[];
  selected: number[];
  placing: boolean;
  onSelect: (indices: number[]) => void;
  onPlace: (at: { x: number; z: number }, rot?: number) => void;
  onHold: (held: { at: { x: number; z: number }; rot: number } | null) => void;
  onMove: (
    by: { x: number; z: number },
    indices: number[],
    isFree?: boolean,
  ) => void;
  onDelete: () => void;
  onTurn: (degrees: number) => void;
  onEscape: () => boolean;
};

type Brush = {
  active: boolean;
  begin: (erase: boolean) => Stroke | null;
  commit: (stroke: Stroke) => void;
};

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  open: vi.fn(),
  add: vi.fn(),
  fromFiles: [] as MapFeature[],
  authorsOwn: 0,
  hook: vi.fn(),
  editing: null as null | Editing,
  brush: null as null | Brush,
  preview: vi.fn(),
  rings: vi.fn(),
  markedVents: [] as MapFeature[],
  save: vi.fn(),
  importFeatures: vi.fn(),
  writeGrass: vi.fn(),
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (key: string, fallback: unknown) => {
      const [value, set] = useState(m.settings[key] ?? fallback);
      return [
        value,
        (next: unknown) => {
          m.settings[key] = next;
          set(next);
        },
      ];
    },
  };
});
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcPackageList: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: async () => ({}),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcAddPatch: m.add,
  mcReadVentMark: async () => {
    throw new Error("not in this test");
  },
  mcCleanPatches: async () => ({ removed: [] }),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcImportFeatures: m.importFeatures,
  mcWriteGrassMap: m.writeGrass,
  mcImageInfo: async ({ path }: { path: string }) =>
    path.endsWith("/texture.png")
      ? { width: 1024, height: 1024 }
      : { width: 2, height: 2 },
  mcImageGrid: async ({ channel }: { channel: string }) => ({
    width: 2,
    height: 2,
    file: channel,
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: m.open, save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "" },
    () => {},
  ],
}));

const type = (name: string): FeatureType => ({
  name,
  footprintX: 1,
  footprintZ: 1,
  metal: 0,
  energy: 0,
  reclaimable: false,
  blocking: false,
});
vi.mock("../useCompileFeatures", () => ({
  useCompileFeatures: (args: unknown) => {
    m.hook(args);
    return {
      placed: [],
      errors: [],
      loading: false,
      games: ["Alpha"],
      gameName: "Alpha",
      chooseGame: () => {},
      set: null,
      unmodelled: [],
      fromFiles: m.fromFiles,
      authorsOwn: m.authorsOwn,
      types: [type("rock"), type("GeoVent"), type("treetype0")],
      readTypes: async () => new Map(),
      typesLoading: false,
      source: null,
      custom: [],
      customErrors: [],
      gameNames: [],
    };
  },
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../drafts", () => ({
  // One setter for every render. A new one each time would restart the page's
  // delayed write on every render.
  useCompileDraft: () => [m.draft, m.save],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useFeatureEditing", () => ({
  useFeatureEditing: (opts: Editing) => {
    m.editing = opts;
  },
}));
vi.mock("./components/useScatterBrush", () => ({
  useScatterBrush: (opts: Brush) => {
    m.brush = opts;
    return () => false;
  },
}));
vi.mock("./components/useFeatureSelectionLayer", () => ({
  useFeatureSelectionLayer: () => ({ preview: m.rings }),
}));
vi.mock("./components/useFeaturePreview", () => ({
  useFeaturePreview: () => m.preview,
}));
vi.mock("./components/useVentMark", () => ({
  useVentMark: ({ doc }: { doc: { features: MapFeature[] } }) => {
    m.markedVents = doc.features;
    return { picture: null, error: null };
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
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    value,
    onChange,
    onInfo,
  }: {
    label: string;
    value: string;
    onChange: (path: string) => void;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return (
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [] },
};

const rock = (x: number, z: number, rot = 0): MapFeature => ({
  name: "rock",
  x,
  z,
  rot,
});

async function setup(opts: { doc?: object } = {}) {
  m.draft = READY;
  m.docText = opts.doc ? JSON.stringify(opts.doc) : null;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(m.editing).not.toBeNull());
}

const panel = () => within(screen.getByRole("complementary"));
const railTool = () =>
  screen
    .getAllByRole("button", { name: /^Features$/ })
    .find(
      (b) =>
        b.getAttribute("aria-pressed") !== null &&
        b.closest("[data-slot=button-group]"),
    ) as HTMLButtonElement;
const undo = () => screen.getByRole("button", { name: /^Undo$/ });
const redo = () => screen.getByRole("button", { name: /^Redo$/ });
const chooseFeatures = () => fireEvent.click(railTool());
const typeCount = (name: string) =>
  panel()
    .queryAllByRole("listitem")
    .find((li) => li.textContent?.startsWith(name))?.textContent;

/** Choose a type in the picker, which opens as a list in a popover. */
async function pick(name: string) {
  fireEvent.click(panel().getByRole("button", { name: /Pick a feature/ }));
  fireEvent.click(
    await within(await screen.findByRole("dialog")).findByRole("button", {
      name: new RegExp(name),
    }),
  );
}

/** Type into a field and commit it, as the author does. */
function commit(label: string, value: string) {
  const field = panel().getByRole("textbox", { name: label });
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  m.settings = {};
  m.editing = null;
  m.brush = null;
  m.fromFiles = [];
  m.authorsOwn = 0;
  m.hook.mockReset();
  m.preview.mockReset();
  m.rings.mockReset();
  m.save.mockReset();
});

describe("choosing the Features tool", () => {
  it("turns the Features layer on, asks for the game's types and marks the tool as chosen", async () => {
    await setup();
    expect(m.settings["mapconv.compile.layers"]).toBeUndefined();
    expect(m.editing?.active).toBe(false);
    expect(m.hook.mock.lastCall?.[0]).toMatchObject({ picking: false });
    chooseFeatures();
    expect(m.settings["mapconv.compile.layers"]).toEqual(["features"]);
    expect(railTool().getAttribute("aria-pressed")).toBe("true");
    expect(m.editing?.active).toBe(true);
    expect(m.hook.mock.lastCall?.[0]).toMatchObject({ picking: true });
  });

  it("shows the picker, and Random angle and Angle once a feature is in hand", async () => {
    await setup();
    chooseFeatures();
    expect(panel().queryByRole("textbox", { name: "Angle" })).toBeNull();
    await pick("rock");
    expect(
      panel().getByRole("button", { name: /Pick a feature/ }),
    ).toBeTruthy();
    expect(panel().getByRole("switch", { name: "Random angle" })).toBeTruthy();
    expect(panel().getByRole("textbox", { name: "Angle" })).toBeTruthy();
  });

  it("offers the vent among the game's types", async () => {
    await setup();
    chooseFeatures();
    fireEvent.click(panel().getByRole("button", { name: /Pick a feature/ }));
    expect(await screen.findByRole("button", { name: /GeoVent/ })).toBeTruthy();
  });
});

describe("the offer to take the folder's features", () => {
  const files = [rock(100, 200, 90), rock(300, 400, 180)];

  it("takes none until pressed, then puts them in the document", async () => {
    m.fromFiles = files;
    await setup();
    chooseFeatures();
    const offer = await panel().findByRole("button", {
      name: "Use the 2 features this folder places",
    });
    expect(m.editing?.features).toEqual([]);
    fireEvent.click(offer);
    expect(m.editing?.features).toEqual(files);
    expect(
      panel().queryByRole("button", { name: /^Use the .* features/ }),
    ).toBeNull();
  });

  it("can be undone", async () => {
    m.fromFiles = files;
    await setup();
    chooseFeatures();
    fireEvent.click(
      await panel().findByRole("button", { name: /^Use the 2 features/ }),
    );
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([]);
    expect(
      panel().getByRole("button", { name: /^Use the 2 features/ }),
    ).toBeTruthy();
  });

  it("is not made to a project that already has features", async () => {
    m.fromFiles = files;
    await setup({ doc: { features: [rock(1, 2)] } });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(1));
    expect(panel().queryByRole("button", { name: /^Use the/ })).toBeNull();
  });

  it("leaves out what Lua of the author's own places, and says so", async () => {
    m.authorsOwn = 2;
    await setup();
    chooseFeatures();
    const why = /^The map has Lua of its own that places 2 features\./;
    expect(panel().getByText(why)).toBeTruthy();
    expect(panel().queryByRole("button", { name: /^Use the/ })).toBeNull();
  });

  it("is not made when the files place nothing", async () => {
    await setup();
    chooseFeatures();
    expect(panel().queryByRole("button", { name: /^Use the/ })).toBeNull();
  });
});

describe("adding a picture for a vent's mark", () => {
  it("copies it and chooses it for the selected vent, as one step", async () => {
    const vent = { name: "GeoVent", x: 100, z: 100, rot: 0 };
    await setup({ doc: { features: [vent] } });
    chooseFeatures();
    act(() => m.editing?.onSelect([0]));
    m.open.mockResolvedValue("/home/me/steam.png");
    m.add.mockResolvedValue({
      ...{ picture: ".patches/a.png", width: 64, height: 64 },
    });
    const add = panel().getByRole("button", { name: "Add picture" });
    await act(async () => void fireEvent.click(add));
    expect(m.editing?.features).toEqual([
      { ...vent, marks: [{ picture: "steam", x: 0, z: 0 }] },
    ]);
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([vent]);
  });
});

describe("placing", () => {
  it("places the chosen feature at the angle set, and keeps it in hand", async () => {
    await setup();
    chooseFeatures();
    expect(m.editing?.placing).toBe(false);
    await pick("rock");
    expect(m.editing?.placing).toBe(true);
    commit("Angle", "45");
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.features).toEqual([rock(256, 512, 45)]);
    expect(m.editing?.selected).toEqual([]);
    expect(m.editing?.placing).toBe(true);
    act(() => m.editing?.onPlace({ x: 300, z: 512 }));
    expect(m.editing?.features).toHaveLength(2);
    // Put down, the one placed last is selected.
    fireEvent.click(panel().getByRole("button", { name: "Put down" }));
    expect(m.editing?.placing).toBe(false);
    expect(m.editing?.selected).toEqual([1]);
  });

  it("puts the feature down for what is selected, and not for an empty box", async () => {
    await setup({ doc: { features: [rock(100, 100, 30)] } });
    chooseFeatures();
    await pick("treetype0");
    act(() => m.editing?.onSelect([]));
    expect(m.editing?.placing).toBe(true);
    act(() => m.editing?.onSelect([0]));
    expect(m.editing?.placing).toBe(false);
    expect(m.editing?.selected).toEqual([0]);
    await pick("treetype0");
    expect(m.editing?.selected).toEqual([]);
  });

  it("selects nothing that an undo took away", async () => {
    await setup({ doc: { features: [rock(100, 100, 30)] } });
    chooseFeatures();
    await pick("rock");
    act(() => m.editing?.onPlace({ x: 300, z: 512 }));
    fireEvent.click(undo());
    act(() => void m.editing?.onEscape());
    expect(m.editing?.placing).toBe(false);
    expect(m.editing?.selected).toEqual([]);
  });

  it("places the vent under the name GeoVent", async () => {
    await setup();
    chooseFeatures();
    await pick("GeoVent");
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.features[0].name).toBe("GeoVent");
  });

  it("gives each feature an angle of its own with Random angle on", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0.25).mockReturnValueOnce(0.5);
    await setup();
    chooseFeatures();
    await pick("rock");
    fireEvent.click(panel().getByRole("switch", { name: "Random angle" }));
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    act(() => m.editing?.onPlace({ x: 300, z: 512 }));
    expect(m.editing?.features.map((f) => f.rot)).toEqual([90, 180]);
  });

  it("takes the angle of a drag, also with Random angle on, as one step", async () => {
    await setup();
    chooseFeatures();
    await pick("rock");
    fireEvent.click(panel().getByRole("switch", { name: "Random angle" }));
    const at = { x: 256, z: 512 };
    act(() => m.editing?.onHold({ at, rot: 70 }));
    act(() => m.editing?.onHold({ at, rot: 75 }));
    expect(m.preview).toHaveBeenLastCalledWith([rock(256, 512, 75)]);
    expect(m.editing?.features).toEqual([]);
    act(() => {
      m.editing?.onHold(null);
      m.editing?.onPlace(at, 75);
    });
    expect(m.preview).toHaveBeenLastCalledWith(null);
    expect(m.rings).toHaveBeenLastCalledWith(null);
    expect(m.editing?.features).toEqual([rock(256, 512, 75)]);
    // The next one faces the same way.
    fireEvent.click(panel().getByRole("switch", { name: "Random angle" }));
    expect(panel().getByRole("textbox", { name: "Angle" })).toHaveProperty(
      "value",
      "75",
    );
    act(() => m.editing?.onPlace({ x: 300, z: 512 }));
    expect(m.editing?.features[1].rot).toBe(75);
    fireEvent.click(undo());
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([]);
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the mark of a vent while a drag turns it", async () => {
    await setup();
    chooseFeatures();
    await pick("GeoVent");
    act(() => m.editing?.onHold({ at: { x: 256, z: 512 }, rot: 70 }));
    expect(m.markedVents).toEqual([
      { name: "GeoVent", x: 256, z: 512, rot: 70 },
    ]);
    act(() => m.editing?.onHold(null));
    expect(m.markedVents).toEqual([]);
  });

  it("undoes a placement and puts it back on redo", async () => {
    await setup();
    chooseFeatures();
    await pick("rock");
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([]);
    fireEvent.click(redo());
    expect(m.editing?.features).toEqual([rock(256, 512, 0)]);
  });

  it("turns the selected feature, or the one in hand, with a bracket", async () => {
    await setup({ doc: { features: [rock(100, 100, 30)] } });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(1));
    act(() => m.editing?.onSelect([0]));
    act(() => m.editing?.onTurn(15));
    expect(m.editing?.features[0].rot).toBe(45);
    await pick("rock");
    act(() => m.editing?.onTurn(15));
    expect(m.editing?.features[0].rot).toBe(45);
    expect(panel().getByRole("textbox", { name: "Angle" })).toHaveProperty(
      "value",
      "15",
    );
  });
});

describe("moving, turning and deleting", () => {
  const doc = { features: [rock(160, 320, 30), rock(16, 16, 0)] };

  it("saves a drag as one change", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(2));
    act(() => m.editing?.onMove({ x: 32, z: 16 }, [0]));
    expect(m.editing?.features[0]).toEqual(rock(192, 336, 30));
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual(doc.features);
    // One undo took the whole move back, so there is nothing left to undo.
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("puts a medallion in the middle of a room, but not with Shift", async () => {
    const corner = (id: string, x: number, z: number) => ({ id, x, z });
    const shape = {
      ...{ id: "a", kind: "room", is: "floor", border: 64 },
      corners: [
        ...[corner("c1", 64, 64), corner("c2", 960, 64)],
        ...[corner("c3", 960, 960), corner("c4", 64, 960)],
      ],
    };
    const medallion = { name: "cbi_medallion_round", x: 400, z: 512, rot: 0 };
    await setup({
      doc: { features: [medallion], rooms: { height: 0, shapes: [shape] } },
    });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(1));
    act(() => m.editing?.onMove({ x: 96, z: 24 }, [0], false));
    expect(m.editing?.features[0]).toMatchObject({ x: 512, z: 512 });
    fireEvent.click(undo());
    act(() => m.editing?.onMove({ x: 96, z: 24 }, [0], true));
    expect(m.editing?.features[0]).toMatchObject({ x: 496, z: 536 });
  });

  it("moves every feature of a selection by the same amount", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(2));
    act(() => m.editing?.onMove({ x: 8, z: 0 }, [0, 1]));
    expect(m.editing?.features).toEqual([rock(168, 320, 30), rock(24, 16, 0)]);
  });

  it("deletes the selection and brings it back on undo", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(2));
    act(() => m.editing?.onSelect([0]));
    act(() => m.editing?.onDelete());
    expect(m.editing?.features).toEqual([rock(16, 16, 0)]);
    expect(m.editing?.selected).toEqual([]);
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual(doc.features);
  });

  it("shows X, Z and Angle for one selected feature and changes it through them", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(2));
    act(() => m.editing?.onSelect([0]));
    expect(panel().getByRole("textbox", { name: "X" })).toHaveProperty(
      "value",
      "160",
    );
    commit("X", "208");
    expect(m.editing?.features[0]).toEqual(rock(208, 320, 30));
    commit("Z", "400");
    expect(m.editing?.features[0]).toEqual(rock(208, 400, 30));
    commit("Angle", "100");
    expect(m.editing?.features[0]).toEqual(rock(208, 400, 100));
    fireEvent.click(undo());
    expect(m.editing?.features[0].rot).toBe(30);
  });

  it("holds a typed position on the map", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(2));
    act(() => m.editing?.onSelect([0]));
    commit("X", "5000");
    expect(m.editing?.features[0].x).toBe(1024);
  });

  it("says how many are selected in place of the fields", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(2));
    act(() => m.editing?.onSelect([0, 1]));
    expect(panel().getByText("2 features selected")).toBeTruthy();
    expect(panel().queryByRole("textbox", { name: "X" })).toBeNull();
  });
});

describe("the types placed", () => {
  const doc = {
    features: [
      rock(10, 10),
      { name: "treetype0", x: 20, z: 20, rot: 0 },
      rock(30, 30),
      rock(40, 40),
    ],
  };

  it("lists each type with its count", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(4));
    expect(typeCount("rock")).toBe("rock3");
    expect(typeCount("treetype0")).toBe("treetype01");
  });

  it("selects every feature of a type when it is chosen", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(4));
    fireEvent.click(panel().getByRole("button", { name: /^rock/ }));
    expect(m.editing?.selected).toEqual([0, 2, 3]);
  });

  it("deletes all of a type, as one change", async () => {
    await setup({ doc });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(4));
    act(() => m.editing?.onSelect([0]));
    fireEvent.click(
      panel().getByRole("button", { name: "Delete all 3 of rock" }),
    );
    expect(m.editing?.features.map((f) => f.name)).toEqual(["treetype0"]);
    fireEvent.click(undo());
    expect(m.editing?.features).toHaveLength(4);
  });
});

describe("with a symmetry and the mirror on", () => {
  const sym = { symmetry: "eastWest" };

  it("places, turns, moves and deletes the copy with the feature", async () => {
    await setup({ doc: sym });
    chooseFeatures();
    await pick("rock");
    commit("Angle", "30");
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.features).toEqual([
      rock(256, 512, 30),
      rock(768, 512, 330),
    ]);
    act(() => void m.editing?.onEscape());
    act(() => m.editing?.onTurn(15));
    expect(m.editing?.features.map((f) => f.rot)).toEqual([45, 315]);
    act(() => m.editing?.onMove({ x: 16, z: 0 }, [0]));
    expect(m.editing?.features.map((f) => f.x)).toEqual([272, 752]);
    act(() => m.editing?.onDelete());
    expect(m.editing?.features).toEqual([]);
  });

  it.each([
    "eastWest",
    "bothMirrors",
    "quarterTurn",
    // The copies of this one that leave the map are left out.
    "ring7",
  ])(
    "shows the copies of a drag as they are placed, for %s",
    async (symmetry) => {
      await setup({ doc: { symmetry } });
      chooseFeatures();
      await pick("rock");
      const at = { x: 60, z: 150 };
      act(() => m.editing?.onHold({ at, rot: 75 }));
      const shown = m.preview.mock.lastCall?.[0];
      expect(shown.length).toBeGreaterThan(1);
      expect(shown.length).toBeLessThan(7);
      expect(m.rings.mock.lastCall?.[0].copies).toHaveLength(shown.length - 1);
      act(() => m.editing?.onHold(null));
      act(() => m.editing?.onPlace(at, 75));
      expect(m.editing?.features).toEqual(shown);
    },
  );

  it("leaves the copy alone with the switch off", async () => {
    // The switch is a saved setting, so it is set as the frame would hold it.
    m.settings["mapconv.compile.mirror"] = false;
    await setup({ doc: sym });
    chooseFeatures();
    await pick("rock");
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.features).toEqual([rock(256, 512, 0)]);
  });
});

describe("scattering", () => {
  const scatterMode = () =>
    fireEvent.click(panel().getByRole("radio", { name: "Scatter" }));
  /** One drag of the brush over the middle of the map, as the hook sends it. */
  const drag = (erase = false) =>
    act(() => {
      const stroke = m.brush?.begin(erase);
      if (!stroke) return;
      stroke.to({ x: 400, z: 500 });
      stroke.to({ x: 600, z: 500 });
      m.brush?.commit(stroke);
    });

  async function ready(doc?: object) {
    await setup({ doc });
    chooseFeatures();
    scatterMode();
  }

  it("switches the pointer from placing to the brush", async () => {
    await setup();
    chooseFeatures();
    await pick("rock");
    expect(m.brush?.active).toBe(false);
    scatterMode();
    expect(m.brush?.active).toBe(true);
    expect(m.editing?.placing).toBe(false);
    expect(panel().getByRole("textbox", { name: "Brush radius" })).toBeTruthy();
    expect(panel().queryByRole("switch", { name: "Random angle" })).toBeNull();
  });

  // The page has no heights here, and Keep out of water starts on.
  it("adds nothing while a rule needs heights the page has not got", async () => {
    await ready();
    await pick("rock");
    expect(panel().getByRole("status").textContent).toMatch(/heights/);
    drag();
    expect(m.editing?.features).toEqual([]);
  });

  it("adds features as one undo step, and redo gives back the same ones", async () => {
    await ready();
    await pick("rock");
    fireEvent.click(panel().getByRole("switch", { name: "Keep out of water" }));
    drag();
    const added = m.editing?.features ?? [];
    expect(added.length).toBeGreaterThan(20);
    expect(added.every((f) => f.name === "rock")).toBe(true);
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([]);
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(redo());
    expect(m.editing?.features).toEqual(added);
  });

  it("takes one of the chosen types for each, and lets one be dropped", async () => {
    await ready();
    fireEvent.click(panel().getByRole("switch", { name: "Keep out of water" }));
    await pick("rock");
    await pick("treetype0");
    drag();
    expect(new Set(m.editing?.features.map((f) => f.name))).toEqual(
      new Set(["rock", "treetype0"]),
    );
    fireEvent.click(
      panel().getByRole("button", { name: "Stop scattering rock" }),
    );
    expect(
      panel().queryByRole("button", { name: "Stop scattering rock" }),
    ).toBeNull();
  });

  it("removes only the chosen types with Shift, as one undo step", async () => {
    const doc = {
      features: [
        rock(450, 500),
        rock(550, 500),
        { name: "treetype0", x: 500, z: 500, rot: 0 },
        rock(900, 900),
      ],
    };
    await ready(doc);
    await waitFor(() => expect(m.editing?.features).toHaveLength(4));
    await pick("rock");
    // Removing needs no heights.
    drag(true);
    expect(m.editing?.features).toEqual([doc.features[2], doc.features[3]]);
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual(doc.features);
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("scattering from an image", () => {
  /** Two red pixels on the north row of a 2 by 2 image. */
  const planes: Record<string, number[]> = {
    red: [255, 255, 0, 0],
    green: [0, 0, 0, 0],
    blue: [0, 0, 0, 0],
    alpha: [255, 255, 255, 255],
  };

  it("says how many it would add, and Apply adds them as one step", async () => {
    vi.stubGlobal("fetch", async (url: string) => ({
      ok: true,
      arrayBuffer: async () =>
        Uint8Array.from(planes[url.slice(url.lastIndexOf("/") + 1)]).buffer,
    }));
    await setup({ doc: { features: [rock(8, 8, 0)] } });
    chooseFeatures();
    await waitFor(() => expect(m.editing?.features).toHaveLength(1));
    fireEvent.click(panel().getByRole("radio", { name: "From image" }));
    // The heights are not known here.
    fireEvent.click(panel().getByRole("switch", { name: "Keep out of water" }));
    fireEvent.change(panel().getByRole("textbox", { name: "Image" }), {
      target: { value: "/m/forest.png" },
    });
    const red = within(panel().getByRole("group", { name: "Red" }));
    fireEvent.click(red.getByRole("button", { name: /Pick a feature/ }));
    fireEvent.click(
      await within(await screen.findByRole("dialog")).findByRole("button", {
        name: /treetype0/,
      }),
    );
    expect(await panel().findByText("2 features would be added.")).toBeTruthy();
    expect(m.editing?.features).toHaveLength(1);

    fireEvent.click(panel().getByRole("button", { name: "Apply" }));
    expect(m.editing?.features.map(({ name, x, z }) => [name, x, z])).toEqual([
      ["rock", 8, 8],
      ["treetype0", 256, 256],
      ["treetype0", 768, 256],
    ]);
    // What the image places is standing now, so a second Apply has nothing.
    expect(panel().getByText("0 features would be added.")).toBeTruthy();
    expect(panel().getByRole("button", { name: "Apply" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([rock(8, 8, 0)]);
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("importing from another tool", () => {
  const read = (more: object = {}) => ({
    features: [
      { name: "rock", x: 4, z: 12, rot: 90 },
      { name: "GeoVent", x: 20, z: 28, rot: null },
      { name: "rock", x: 4096, z: 12, rot: 0 },
    ],
    skippedLines: 2,
    skippedPixels: 0,
    errors: ["list.txt line 3: expected a name"],
    grass: false,
    ...more,
  });
  const openImport = () =>
    fireEvent.click(panel().getByRole("button", { name: "Import" }));
  const type = (label: string, value: string) =>
    fireEvent.change(panel().getByRole("textbox", { name: label }), {
      target: { value },
    });
  async function importMap() {
    openImport();
    type("Feature map", "/tools/featuremap.png");
    type("Feature list", "/tools/list.txt");
    fireEvent.click(panel().getByRole("button", { name: "Import features" }));
    await panel().findByRole("status");
  }

  it("adds what was read as one undo step and says how many", async () => {
    m.importFeatures.mockResolvedValue(read());
    await setup({ doc: { features: [rock(1, 2)] } });
    chooseFeatures();
    await importMap();
    expect(m.importFeatures).toHaveBeenCalledWith({
      source: "featureMap",
      path: "/tools/featuremap.png",
      listPath: "/tools/list.txt",
      textureWidth: 1024,
      textureHeight: 1024,
    });
    expect(m.editing?.features).toHaveLength(3);
    const status = panel().getByRole("status").textContent;
    expect(status).toContain("Added 2 features.");
    expect(status).toContain("Skipped 2 lines.");
    expect(status).toContain("Left out 1 feature that is off the map.");
    expect(status).toContain("list.txt line 3");
    fireEvent.click(undo());
    expect(m.editing?.features).toEqual([rock(1, 2)]);
  });

  it("points the grass map at the written blue channel", async () => {
    m.importFeatures.mockResolvedValue(read({ grass: true }));
    m.writeGrass.mockResolvedValue({ path: "/m/coilbox-grass.png" });
    await setup();
    chooseFeatures();
    await importMap();
    // The page writes the draft a while after the form changes, and nothing on
    // screen shows it, so wait for the write itself.
    const written = new Promise<unknown>((resolve) => {
      m.save.mockImplementation((draft: { advanced: { vegmap: string } }) => {
        if (draft.advanced.vegmap) resolve(draft);
      });
    });
    fireEvent.click(
      panel().getByRole("button", {
        name: "Use the blue channel as the grass map",
      }),
    );
    await panel().findByText("The blue channel is now the grass map.");
    expect(m.writeGrass).toHaveBeenCalledWith({
      folder: "/m",
      featureMap: "/tools/featuremap.png",
    });
    expect(await written).toMatchObject({
      advanced: { vegmap: "/m/coilbox-grass.png" },
    });
  });

  it("shows why a file was refused and adds nothing", async () => {
    m.importFeatures.mockRejectedValue(new Error("This map needs 128 x 128"));
    await setup();
    chooseFeatures();
    openImport();
    type("Feature map", "/tools/featuremap.png");
    type("Feature list", "/tools/list.txt");
    fireEvent.click(panel().getByRole("button", { name: "Import features" }));
    expect((await panel().findByRole("alert")).textContent).toBe(
      "This map needs 128 x 128",
    );
    expect(m.editing?.features).toEqual([]);
  });
});
