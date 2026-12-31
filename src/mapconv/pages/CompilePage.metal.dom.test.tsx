// @vitest-environment happy-dom
/**
 * The Metal tool on the Compile page (issue #6075): it offers the map's spots
 * and takes none until asked, a click places a spot with the amount shown, a
 * drag is one change, and undo takes each back.
 *
 * The 3D view is not here. The page's `useMetalSpotEditing` is replaced by a
 * stand-in that keeps the callbacks the page gives it, so a click and a drag are
 * sent to the page the way the real hook sends them. The hook is tested on its
 * own in `useMetalSpotEditing.dom.test.tsx`.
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
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  open: vi.fn(),
  add: vi.fn(),
  layout: [] as { x: number; z: number; metal: number }[],
  grid: null as null | { bytes: Uint8Array; width: number; height: number },
  editing: null as null | {
    active: boolean;
    spots: { x: number; z: number; metal: number; marks?: object[] }[];
    onSelect: (index: number | null) => void;
    selected: number | null;
    amount: number | null;
    onPlace: (at: { x: number; z: number }) => void;
    onMove: (index: number, to: { x: number; z: number }) => void;
    onDelete: (index: number) => void;
    onNeedAmount: () => void;
    onEscape: () => boolean;
  },
  marks: vi.fn(),
  compared: vi.fn(),
  /** Those of the start chosen in the table of the starts. */
  chosenSpots: null as object[] | null,
  compile: vi.fn(async (_args: unknown) => ({})),
  /** What the map's `mapinfo.lua` says, or null while there is none. */
  info: null as null | { maxMetal?: number; extractorRadius?: number },
  write: vi.fn(async (_args: unknown) => ({})),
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
  mcReadMapinfoForm: async () => ({ form: m.info }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: (args: unknown) => m.compile(args),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: (args: unknown) => m.write(args),
  mcAddPatch: m.add,
  mcCleanPatches: async () => ({ removed: [] }),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: m.layout }),
  mcReadVentMark: async () => {
    throw new Error("not in this test");
  },
}));
vi.mock("../imageCache", () => ({
  getImageInfo: async () => ({ width: 1024, height: 1024, thumb: "" }),
  invalidateImage: () => {},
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
vi.mock("../useCompileFeatures", () => {
  const none = {
    placed: [],
    errors: [],
    loading: false,
    games: [],
    gameName: "",
    chooseGame: () => {},
    set: null,
    unmodelled: [],
    fromFiles: [],
    types: [],
    typesLoading: false,
    source: null,
  };
  return { useCompileFeatures: () => none };
});
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({
    grid: m.grid,
    error: null,
    settled: m.grid !== null,
  }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useMetalLayer", () => ({
  useMetalLayer: (opts: unknown) => {
    m.marks(opts);
    return null;
  },
}));
vi.mock("./components/useStartComparison", () => ({
  useStartComparison: (opts: unknown) => {
    m.compared(opts);
    return { needed: false, chosenSpots: m.chosenSpots };
  },
}));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/useMetalSpotEditing", () => ({
  useMetalSpotEditing: (opts: NonNullable<typeof m.editing>) => {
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
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    value,
    placeholder,
    disabled,
    onInfo,
  }: {
    label: string;
    value: string;
    placeholder?: string;
    disabled?: boolean;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return (
      <input
        aria-label={label}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly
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
  advanced: {
    ...defaultAdvanced,
    heightmap: "/m/heightmap.png",
    metalmap: "/m/metalmap.png",
  },
  mapinfo: { startRows: [{ x: "100", z: "100" }] },
};

/** A 64 by 64 metal map: two spots, 16 elmos to a cell. */
function metalGrid() {
  const bytes = new Uint8Array(64 * 64);
  bytes[10 * 64 + 10] = 100;
  bytes[40 * 64 + 50] = 200;
  return { bytes, width: 64, height: 64 };
}

async function setup(
  opts: {
    doc?: object;
    layout?: typeof m.layout;
    maxMetal?: string;
    extractorRadius?: string;
  } = {},
) {
  m.draft = {
    ...READY,
    mapinfo: {
      ...READY.mapinfo,
      maxMetal: opts.maxMetal ?? "",
      extractorRadius: opts.extractorRadius ?? "",
    },
  };
  m.docText = opts.doc ? JSON.stringify(opts.doc) : null;
  m.layout = opts.layout ?? [];
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(m.editing).not.toBeNull());
}

const panel = () => within(screen.getByRole("complementary"));
const rail = (name: RegExp) =>
  screen
    .getAllByRole("button", { name })
    .find((b) => b.getAttribute("aria-pressed") !== null) as HTMLButtonElement;
const undo = () => screen.getByRole("button", { name: /^Undo$/ });
const chooseMetal = () => fireEvent.click(rail(/^Metal$/));
const spotList = () =>
  panel()
    .queryAllByRole("listitem")
    .map((li) => li.textContent);
const lastMarks = () => m.marks.mock.lastCall?.[0];

afterEach(() => {
  cleanup();
  localStorage.clear();
  m.settings = {};
  m.editing = null;
  m.grid = null;
  m.info = null;
  m.marks.mockReset();
  m.compared.mockReset();
  m.chosenSpots = null;
  m.compile.mockClear();
  m.write.mockClear();
});

describe("the offer to use the map's spots", () => {
  it("shows the layout file's spots first and takes none until pressed", async () => {
    m.grid = metalGrid();
    await setup({
      layout: [
        { x: 100, z: 200, metal: 2 },
        { x: 300, z: 400, metal: 3 },
        { x: 500, z: 600, metal: 4 },
      ],
    });
    chooseMetal();
    const offer = await panel().findByRole("button", {
      name: "Use the 3 spots in map_metal_layout.lua",
    });
    expect(panel().queryByRole("list")).toBeNull();
    expect(m.editing?.spots).toEqual([]);
    fireEvent.click(offer);
    expect(spotList()).toHaveLength(3);
    expect(m.editing?.spots).toEqual([
      { x: 100, z: 200, metal: 2 },
      { x: 300, z: 400, metal: 3 },
      { x: 500, z: 600, metal: 4 },
    ]);
    expect(panel().queryByRole("button", { name: /^Use the/ })).toBeNull();
  });

  it("falls back to the spots in the metal map", async () => {
    m.grid = metalGrid();
    await setup();
    chooseMetal();
    const offer = await panel().findByRole("button", {
      name: "Use the 2 spots in the metal map",
    });
    fireEvent.click(offer);
    expect(m.editing?.spots).toEqual([
      // 0.001 times the default Max metal of 0.02 times the bytes, 100 and 200.
      { x: 10.5 * 16, z: 10.5 * 16, metal: 0.002 },
      { x: 50.5 * 16, z: 40.5 * 16, metal: 0.004 },
    ]);
  });

  it("offers nothing to a project that already has spots", async () => {
    m.grid = metalGrid();
    await setup({ doc: { metalSpots: [{ x: 16, z: 32, metal: 5 }] } });
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(1));
    expect(panel().queryByRole("button", { name: /^Use the/ })).toBeNull();
  });

  it("can be undone", async () => {
    m.grid = metalGrid();
    await setup();
    chooseMetal();
    fireEvent.click(
      await panel().findByRole("button", { name: /^Use the 2 spots/ }),
    );
    expect(spotList()).toHaveLength(2);
    fireEvent.click(undo());
    expect(m.editing?.spots).toEqual([]);
    expect(
      panel().getByRole("button", { name: /^Use the 2 spots/ }),
    ).toBeTruthy();
  });
});

describe("choosing the Metal tool", () => {
  it("turns the Metal layer on and marks the tool as chosen", async () => {
    m.grid = metalGrid();
    await setup();
    expect(m.settings["mapconv.compile.layers"]).toBeUndefined();
    expect(m.editing?.active).toBe(false);
    chooseMetal();
    expect(m.settings["mapconv.compile.layers"]).toEqual(["metal"]);
    expect(rail(/^Metal$/).getAttribute("aria-pressed")).toBe("true");
    expect(m.editing?.active).toBe(true);
  });
});

describe("placing, moving and deleting", () => {
  const first = { x: 160, z: 320, metal: 3 };

  it("places a spot with the amount typed and selects it", async () => {
    await setup();
    chooseMetal();
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.change(metal, { target: { value: "7.5" } });
    fireEvent.blur(metal);
    expect(m.editing?.amount).toBe(7.5);
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.spots).toEqual([{ x: 256, z: 512, metal: 7.5 }]);
    expect(m.editing?.selected).toBe(0);
    expect(panel().getByRole("textbox", { name: "X" })).toHaveProperty(
      "value",
      "256",
    );
  });

  it("places a spot with the starting amount when none has been typed", async () => {
    await setup();
    chooseMetal();
    expect(panel().getByRole("textbox", { name: "Metal" })).toHaveProperty(
      "value",
      "2",
    );
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.spots).toEqual([{ x: 256, z: 512, metal: 2 }]);
  });

  it("asks for an amount when the field has been cleared", async () => {
    await setup();
    chooseMetal();
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.change(metal, { target: { value: "" } });
    fireEvent.blur(metal);
    expect(m.editing?.amount).toBeNull();
    act(() => m.editing?.onNeedAmount());
    expect(metal.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(metal);
  });

  it("shows the settings again to ask for an amount in them", async () => {
    await setup();
    chooseMetal();
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.click(screen.getByRole("button", { name: "Hide the settings" }));
    expect(screen.queryByRole("complementary")).toBeNull();
    act(() => m.editing?.onNeedAmount());
    expect(screen.getByRole("complementary")).toBeTruthy();
    expect(document.activeElement).toBe(metal);
  });

  it("undoes a placement and puts it back on redo", async () => {
    await setup();
    chooseMetal();
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.change(metal, { target: { value: "2" } });
    fireEvent.blur(metal);
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.spots).toHaveLength(1);
    fireEvent.click(undo());
    expect(m.editing?.spots).toEqual([]);
    expect(m.editing?.selected).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Redo$/ }));
    expect(m.editing?.spots).toEqual([{ x: 256, z: 512, metal: 2 }]);
  });

  it("saves a drag as one change", async () => {
    await setup({ doc: { metalSpots: [first] } });
    chooseMetal();
    await waitFor(() => expect(m.editing?.spots).toHaveLength(1));
    act(() => m.editing?.onMove(0, { x: 192, z: 336 }));
    expect(m.editing?.spots).toEqual([{ x: 192, z: 336, metal: 3 }]);
    fireEvent.click(undo());
    expect(m.editing?.spots).toEqual([first]);
    // One undo took the whole move back, so there is nothing left to undo.
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("deletes a spot and brings it back on undo", async () => {
    await setup({ doc: { metalSpots: [first, { x: 16, z: 16, metal: 1 }] } });
    chooseMetal();
    await waitFor(() => expect(m.editing?.spots).toHaveLength(2));
    act(() => m.editing?.onDelete(0));
    expect(m.editing?.spots).toEqual([{ x: 16, z: 16, metal: 1 }]);
    fireEvent.click(undo());
    expect(m.editing?.spots).toEqual([first, { x: 16, z: 16, metal: 1 }]);
  });
});

describe("with a symmetry and the mirror on", () => {
  const sym = { symmetry: "eastWest" };

  it("places, moves and deletes the copy with the spot", async () => {
    await setup({ doc: sym });
    chooseMetal();
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.change(metal, { target: { value: "2" } });
    fireEvent.blur(metal);
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.spots).toEqual([
      { x: 256, z: 512, metal: 2 },
      { x: 768, z: 512, metal: 2 },
    ]);
    act(() => m.editing?.onMove(0, { x: 272, z: 512 }));
    expect(m.editing?.spots).toEqual([
      { x: 272, z: 512, metal: 2 },
      { x: 752, z: 512, metal: 2 },
    ]);
    act(() => m.editing?.onDelete(0));
    expect(m.editing?.spots).toEqual([]);
  });

  it("leaves the copy alone with the switch off", async () => {
    // The switch is a saved setting, so it is set as the frame would hold it.
    m.settings["mapconv.compile.mirror"] = false;
    await setup({ doc: sym });
    chooseMetal();
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.change(metal, { target: { value: "2" } });
    fireEvent.blur(metal);
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.spots).toEqual([{ x: 256, z: 512, metal: 2 }]);
  });
});

describe("the selected spot", () => {
  const doc = {
    metalSpots: [
      { x: 160, z: 320, metal: 3 },
      { x: 16, z: 16, metal: 1 },
    ],
  };

  it("shows its distance to the nearest start in elmos", async () => {
    await setup({ doc });
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(2));
    fireEvent.click(panel().getByRole("button", { name: /^1\. X 160/ }));
    // The start is at 100, 100: 60 east and 220 south of the spot.
    expect(panel().getByText(/228 elmos from the nearest start/)).toBeTruthy();
  });

  it("says nothing of starts on a map with none", async () => {
    await setup({ doc });
    m.draft = { ...READY, mapinfo: { startRows: [] } };
    cleanup();
    render(
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>,
    );
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(2));
    act(() => m.editing?.onSelect(0));
    expect(panel().getByRole("textbox", { name: "X" })).toBeTruthy();
    expect(panel().queryByText(/start/)).toBeNull();
  });

  it("keeps its amount when the field is emptied", async () => {
    await setup({ doc });
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(2));
    act(() => m.editing?.onSelect(0));
    const metal = panel().getByRole<HTMLInputElement>("textbox", {
      name: "Metal",
    });
    fireEvent.change(metal, { target: { value: "" } });
    fireEvent.blur(metal);
    expect(metal.value).toBe("3");
    expect(m.editing?.amount).toBe(2);
  });

  it("changes its amount through the Metal field, as one undoable change", async () => {
    await setup({ doc });
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(2));
    fireEvent.click(panel().getByRole("button", { name: /^1\. X 160/ }));
    const metal = panel().getByRole("textbox", { name: "Metal" });
    fireEvent.change(metal, { target: { value: "9" } });
    fireEvent.blur(metal);
    expect(m.editing?.spots[0].metal).toBe(9);
    fireEvent.click(undo());
    expect(m.editing?.spots[0].metal).toBe(3);
  });

  it("moves through the X and Z fields", async () => {
    await setup({ doc });
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(2));
    fireEvent.click(panel().getByRole("button", { name: /^1\. X 160/ }));
    const x = panel().getByRole("textbox", { name: "X" });
    fireEvent.change(x, { target: { value: "208" } });
    fireEvent.keyDown(x, { key: "Enter" });
    expect(m.editing?.spots[0]).toEqual({ x: 208, z: 320, metal: 3 });
  });
});

describe("Even out", () => {
  it("sets spots within the percentage of the median to the median", async () => {
    await setup({
      doc: {
        metalSpots: [
          { x: 16, z: 16, metal: 1.7 },
          { x: 32, z: 32, metal: 2.0 },
          { x: 48, z: 48, metal: 2.3 },
        ],
      },
    });
    chooseMetal();
    await waitFor(() => expect(spotList()).toHaveLength(3));
    fireEvent.click(panel().getByRole("button", { name: "Even out" }));
    expect(m.editing?.spots.map((s) => s.metal)).toEqual([2, 2, 2]);
    fireEvent.click(undo());
    expect(m.editing?.spots.map((s) => s.metal)).toEqual([1.7, 2.0, 2.3]);
  });
});

describe("writing the spots as the metal map", () => {
  const placed = { metalSpots: [{ x: 512, z: 512, metal: 2 }] };
  const imageSwitch = () =>
    panel().getByRole("switch", { name: "Metal map image" });
  const metalField = () =>
    screen.getByRole("textbox", {
      name: "Metal map",
      hidden: true,
    }) as HTMLInputElement;
  const openMetalSection = () =>
    fireEvent.click(
      screen.getByRole("button", { name: /^Metal\b/, expanded: false }),
    );
  const compile = () =>
    fireEvent.click(screen.getByRole("button", { name: "Compile" }));

  it("is on for placed spots, and turns the metal map field off", async () => {
    m.grid = metalGrid();
    await setup({ doc: placed });
    chooseMetal();
    await waitFor(() =>
      expect(imageSwitch().getAttribute("aria-checked")).toBe("true"),
    );
    openMetalSection();
    expect(metalField().disabled).toBe(true);
    expect(metalField().value).toBe("");
    expect(metalField().placeholder).toBe("from the placed spots");

    fireEvent.click(imageSwitch());
    expect(metalField().disabled).toBe(false);
    expect(metalField().value).toBe("/m/metalmap.png");
  });

  it("compiles the drawn spots, and the author's file with the switch off", async () => {
    await setup({ doc: placed });
    chooseMetal();
    await waitFor(() =>
      expect(imageSwitch().getAttribute("aria-checked")).toBe("true"),
    );
    compile();
    await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(1));
    const image = (
      m.compile.mock.calls[0][0] as {
        metalImage: { folder: string; width: number; cells: number[][] };
      }
    ).metalImage;
    expect(image.folder).toBe("/m");
    expect(image.width).toBe(64);
    // 2 metal at the Max metal for spots, 1.4, is a sum of 1429, over the
    // twelve samples nearest to the spot.
    expect(image.cells).toHaveLength(12);
    expect(image.cells.reduce((sum, [, byte]) => sum + byte, 0)).toBe(1429);

    fireEvent.click(imageSwitch());
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Compile" })
          .getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    compile();
    await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(2));
    expect(m.compile.mock.calls[1][0]).toMatchObject({
      metalImage: undefined,
      opts: { metalmap: "/m/metalmap.png" },
    });
  });

  const maxMetalField = () =>
    screen.getByRole("spinbutton", {
      name: "Maximum metal",
      hidden: true,
    }) as HTMLInputElement;
  const radiusField = () =>
    screen.getByRole("spinbutton", {
      name: "Extractor radius",
      hidden: true,
    }) as HTMLInputElement;
  const drawnSum = () => {
    const { metalImage } = m.compile.mock.calls[0][0] as {
      metalImage: { cells: number[][] };
    };
    return metalImage.cells.reduce((sum, [, byte]) => sum + byte, 0);
  };
  const writeInfo = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Write" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Write mapinfo.lua" }),
    );
    await waitFor(() => expect(m.write).toHaveBeenCalled());
    return m.write.mock.lastCall?.[0] as {
      opts: { info: { maxMetal?: number; extractorRadius?: number } };
    };
  };

  it.each([
    // Nobody chose one, so mapinfo.lua gets what the spots were drawn for.
    ["", null, "1.4", 1429, 1.4],
    // The file has one and keeps it.
    ["", 0.5, "0.5", 4000, undefined],
    ["1", 0.5, "0.5", 2000, 1],
    ["1", null, "1.4", 2000, 1],
    // The engine has 0.02 for a file that says nothing.
    ["", undefined, "0.02", 100000, undefined],
  ])(
    "typed %j over a file with %s shows %s and writes what it drew",
    async (maxMetal, inFile, empty, sum, written) => {
      m.info = inFile === null ? null : { maxMetal: inFile };
      m.compile.mockResolvedValueOnce({ smfPath: "/m/m.smf", outSuffix: "m" });
      await setup({ doc: placed, maxMetal });
      chooseMetal();
      await waitFor(() =>
        expect(imageSwitch().getAttribute("aria-checked")).toBe("true"),
      );
      openMetalSection();
      await waitFor(() => expect(maxMetalField().placeholder).toBe(empty));
      compile();
      await waitFor(() => expect(m.compile).toHaveBeenCalled());
      expect(drawnSum()).toBe(sum);
      expect((await writeInfo()).opts.info.maxMetal).toBe(written);
    },
  );

  it.each([
    // An extractor on one spot leaves the metal of its neighbours.
    ["", null, "100", 100],
    ["", 250, "250", undefined],
    ["", undefined, "500", undefined],
    ["80", null, "100", 80],
  ])(
    "radius %j over a file with %s shows %s and writes what it drew",
    async (extractorRadius, inFile, empty, written) => {
      m.info = inFile === null ? null : { extractorRadius: inFile };
      m.compile.mockResolvedValueOnce({ smfPath: "/m/m.smf", outSuffix: "m" });
      await setup({ doc: placed, extractorRadius, maxMetal: "1.4" });
      chooseMetal();
      await waitFor(() =>
        expect(imageSwitch().getAttribute("aria-checked")).toBe("true"),
      );
      openMetalSection();
      await waitFor(() => expect(radiusField().placeholder).toBe(empty));
      compile();
      await waitFor(() => expect(m.compile).toHaveBeenCalled());
      expect((await writeInfo()).opts.info.extractorRadius).toBe(written);
    },
  );

  it("leaves a metal map of the author's own at the engine's value", async () => {
    m.grid = metalGrid();
    m.compile.mockResolvedValueOnce({ smfPath: "/m/m.smf", outSuffix: "m" });
    await setup();
    openMetalSection();
    expect(maxMetalField().placeholder).toBe("0.02");
    expect(radiusField().placeholder).toBe("500");
    compile();
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect((await writeInfo()).opts.info.maxMetal).toBeUndefined();
  });

  it("does not compile a spot Maximum metal is too low for", async () => {
    await setup({ doc: { metalSpots: [{ x: 512, z: 512, metal: 100000 }] } });
    chooseMetal();
    await waitFor(() =>
      expect(imageSwitch().getAttribute("aria-checked")).toBe("true"),
    );
    compile();
    expect(
      (
        await screen.findAllByText(
          /Maximum metal is too low for it. Set it to [\d.,]+ or more/,
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(m.compile).not.toHaveBeenCalled();
  });
});

describe("a spot's mark on the ground", () => {
  const ore = (x: number) => ({ picture: "ore", x, z: 0 });
  const doc = {
    metalSpots: [
      { x: 160, z: 320, metal: 3, marks: [ore(-20), ore(20)] },
      { x: 16, z: 16, metal: 1 },
    ],
    markPictures: { ore: "marks/ore.png", crater: "marks/crater.png" },
  };
  const choice = () =>
    panel().getByRole("combobox", { name: "Mark on the ground" });
  const choose = async (name: string) => {
    fireEvent.keyDown(choice(), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name }));
  };

  const LINE = "Painted into the map's texture. Shows in every game.";
  const bare = { metalSpots: [{ x: 16, z: 16, metal: 1 }] };
  const addButton = () =>
    panel().getByRole("button", { name: "Add picture" }) as HTMLButtonElement;
  /** Pick `source` in the dialog, whose copy in the project is `picture`. */
  async function add(source: string, picture: string) {
    m.open.mockResolvedValueOnce(source);
    m.add.mockResolvedValueOnce({ picture, width: 64, height: 64 });
    await waitFor(() => expect(addButton().disabled).toBe(false));
    await act(async () => void fireEvent.click(addButton()));
  }
  const names = () => {
    fireEvent.keyDown(choice(), { key: "Enter" });
    const all = screen.getAllByRole("option").map((o) => o.textContent);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    return all;
  };

  it("adds a picture to a project with none and chooses it, as one step", async () => {
    await setup({ doc: bare });
    chooseMetal();
    act(() => m.editing?.onSelect(0));
    expect(panel().queryByText(LINE)).toBeNull();
    await add("/home/me/crater.png", ".patches/a.png");
    expect(m.add).toHaveBeenLastCalledWith({
      ...{ folder: "/m", source: "/home/me/crater.png" },
      ...{ width: 1024, height: 1024 },
    });
    expect(m.editing?.spots[0].marks).toEqual([
      { picture: "crater", x: 0, z: 0 },
    ]);
    expect(choice().textContent).toContain("crater");
    expect(panel().getByText(LINE)).toBeTruthy();
    fireEvent.click(undo());
    expect(m.editing?.spots[0].marks).toBeUndefined();
    expect(names()).toEqual(["None"]);
    expect(panel().queryByText(LINE)).toBeNull();
  });

  it("chooses an added picture for the next spot placed", async () => {
    await setup({ doc: bare });
    chooseMetal();
    await add("/home/me/crater.png", ".patches/a.png");
    expect(panel().getByText(LINE)).toBeTruthy();
    act(() => m.editing?.onPlace({ x: 512, z: 512 }));
    expect(m.editing?.spots[1].marks).toEqual(
      [ore(0)].map((mark) => ({
        ...mark,
        picture: "crater",
      })),
    );
  });

  it("lists one file once, and two files of one name apart", async () => {
    await setup({ doc: bare });
    chooseMetal();
    await add("/a/crater.png", ".patches/a.png");
    await add("/a/crater.png", ".patches/a.png");
    expect(names()).toEqual(["None", "crater"]);
    await add("/b/crater.png", ".patches/b.png");
    expect(names()).toEqual(["None", "crater", "crater-2"]);
    expect(choice().textContent).toContain("crater-2");
  });

  it("says why a file is refused, and lists nothing", async () => {
    await setup({ doc: bare });
    chooseMetal();
    m.open.mockResolvedValueOnce("/a/notes.png");
    m.add.mockRejectedValueOnce("could not read /a/notes.png");
    await waitFor(() => expect(addButton().disabled).toBe(false));
    await act(async () => void fireEvent.click(addButton()));
    expect(panel().getByText("could not read /a/notes.png")).toBeTruthy();
    expect(names()).toEqual(["None"]);
  });

  it("is chosen for the selected spot, and undone", async () => {
    await setup({ doc });
    chooseMetal();
    act(() => m.editing?.onSelect(0));
    expect(choice().textContent).toContain("2 pictures");
    await choose("crater");
    expect(m.editing?.spots[0].marks).toEqual([
      { picture: "crater", x: 0, z: 0 },
    ]);
    expect(choice().textContent).toContain("crater");
    await choose("None");
    expect(m.editing?.spots[0].marks).toBeUndefined();
    fireEvent.click(undo());
    fireEvent.click(undo());
    expect(m.editing?.spots[0].marks).toEqual([ore(-20), ore(20)]);
  });

  it("is given to a new spot once chosen, and to none before", async () => {
    await setup({ doc });
    chooseMetal();
    act(() => m.editing?.onPlace({ x: 256, z: 512 }));
    expect(m.editing?.spots[2].marks).toBeUndefined();
    act(() => m.editing?.onSelect(null));
    await choose("ore");
    act(() => m.editing?.onPlace({ x: 512, z: 512 }));
    expect(m.editing?.spots[3].marks).toEqual([ore(0)]);
  });
});

describe("with a symmetry in a ring", () => {
  const ring = () => screen.getByRole("radio", { name: "Ring" });
  const sides = () =>
    screen.getByRole<HTMLInputElement>("textbox", { name: "Sides" });
  const type = (text: string) => {
    fireEvent.change(sides(), { target: { value: text } });
    fireEvent.keyDown(sides(), { key: "Enter" });
  };

  it("puts a spot in every slice, with one undo", async () => {
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Symmetry" }));
    await screen.findByRole("radiogroup", { name: "Symmetry" });
    expect(screen.queryByRole("textbox", { name: "Sides" })).toBeNull();
    fireEvent.click(ring());
    expect(ring().getAttribute("aria-checked")).toBe("true");
    expect(sides().value).toBe("3");
    expect(panel().getByText("Terrain tiles get no copies.")).toBeTruthy();

    type("2");
    expect(sides().value).toBe("3");
    expect(panel().getByText("For 2 sides, use Half turn.")).toBeTruthy();
    type("4");
    expect(panel().getByText("For 4 sides, use Quarter turn.")).toBeTruthy();
    type("1000");
    expect(sides().value).toBe("255");
    type("5");
    expect(sides().value).toBe("5");
    expect(panel().queryByText(/^For/)).toBeNull();
    expect(panel().queryByText(/outside the map/)).toBeNull();

    chooseMetal();
    act(() => m.editing?.onPlace({ x: 512, z: 200 }));
    expect(m.editing?.spots).toHaveLength(5);
    fireEvent.click(undo());
    expect(m.editing?.spots).toEqual([]);

    act(() => m.editing?.onPlace({ x: 16, z: 16 }));
    const placed = m.editing?.spots.length ?? 0;
    expect(placed).toBeLessThan(5);
    const left = 5 - placed;
    fireEvent.click(rail(/^Select$/));
    expect(
      panel().getByText(
        left === 1
          ? "1 copy is outside the map and left out."
          : `${left} copies are outside the map and left out.`,
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("switch", { name: "Mirror what I place" }),
    );
    expect(panel().queryByText(/outside the map/)).toBeNull();
  });
});

describe("the start chosen in the comparison (issue #7424)", () => {
  const spots = [
    { x: 160, z: 320, metal: 3 },
    { x: 800, z: 320, metal: 3 },
  ];
  const box = {
    nameLong: "West",
    nameShort: "W",
    startPoints: [],
    boxes: [
      [
        { x: 0, z: 0 },
        { x: 400, z: 0 },
        { x: 400, z: 1024 },
      ],
    ],
  };

  it("has its spots alone on the 3D view, and all of them under the Metal tool", async () => {
    m.chosenSpots = [spots[1]];
    await setup({ doc: { metalSpots: spots, startBoxes: [box] } });
    await waitFor(() => expect(lastMarks().spots).toBe(m.chosenSpots));
    expect(m.compared.mock.lastCall?.[0]).toMatchObject({
      starts: [{ x: 100, z: 100 }],
      spots,
      boxes: [box],
      wanted: true,
    });
    chooseMetal();
    expect(lastMarks().spots).toEqual(spots);
  });
});
