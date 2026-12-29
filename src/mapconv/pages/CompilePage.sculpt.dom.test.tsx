// @vitest-environment happy-dom
/**
 * The Sculpt tool on the Compile page (issue #7354): what the brush is given, what a stroke
 * does to the document, and what Compile and the 3D view are given.
 *
 * The brush is replaced by a stand-in that keeps what the page gives it. Its gestures have a
 * test of their own.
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
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { HeightWords } from "../heightGrid";
import type { MapDoc } from "../mapDoc";
import { Stroke } from "../strokeHeights";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { SculptBrush } from "./components/useSculptBrush";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  compile: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
  brush: null as null | SculptBrush,
  /** What the 3D view is given. */
  view: {} as {
    heightWords?: HeightWords | null;
    minHeight?: number;
    maxHeight?: number;
  },
  heightFile: vi.fn(async (_: { tiles: object }) => ({
    path: "/m/coilbox-tiles-view.png",
    minHeight: 0,
    maxHeight: 1,
  })),
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcFileStamps: async () => ({ stamps: [] }),
  mcWriteTileHeights: m.heightFile,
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
  mcCleanPatches: async () => ({ removed: [] }),
  mcCleanStrokes: async () => ({ removed: [] }),
  mcReadStrokes: m.read,
  mcWriteStrokes: m.write,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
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
// Ground in the middle of its range.
vi.mock("../sourceHeights", async (original) => {
  const words = new Uint16Array(129 * 129).fill(32768);
  const read = { heights: null, error: null, words };
  return { ...(await original<object>()), useSourceHeights: () => read };
});
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: typeof m.view) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/useSculptBrush", () => ({
  useSculptBrush: (opts: SculptBrush) => {
    m.brush = opts;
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

configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

async function setup(advanced: object = {}) {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      minh: "0",
      maxh: "100",
      ...advanced,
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
  fireEvent.click(screen.getByRole("button", { name: "Sculpt" }));
  await waitFor(() => expect(panel().getByText("Raise")).toBeTruthy());
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
/** The document as it was last saved. */
const saved = (): MapDoc | undefined => {
  const text = m.saved.at(-1);
  return text ? JSON.parse(text) : undefined;
};
const NAME = "a".repeat(64);
const OTHER = "b".repeat(64);
/** Raises the ground in the north west by 20 elmos. */
const sculpt = async () => {
  await waitFor(() => expect(m.brush?.active).toBe(true));
  await act(async () => {
    const { heights, under, changes, onStroke } = m.brush as SculptBrush;
    if (!heights || !under) throw new Error("no ground");
    const stroke = new Stroke(under, changes, heights.words);
    stroke.stamp([{ x: 160, z: 160 }], 80, 20);
    onStroke(stroke.moves());
  });
};
/** The height that the 3D view shows where {@link sculpt} works. */
const shownThere = () => {
  const { heightWords, minHeight = 0, maxHeight = 0 } = m.view;
  const word = heightWords?.words[20 * 129 + 20] ?? Number.NaN;
  return minHeight + (word / 65535) * (maxHeight - minHeight);
};

beforeEach(() => {
  m.write.mockResolvedValue({ heights: { "0,0": NAME } });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, { doc: null, saved: [], brush: null });
  m.compile.mockReset();
  m.write.mockReset();
  m.read.mockReset();
  m.heightFile.mockClear();
  vi.unstubAllGlobals();
});

describe("a stroke", () => {
  it("is on the view at once, and in the document as one step", async () => {
    await setup();
    await waitFor(() => expect(m.brush?.active).toBe(true));
    expect(shownThere()).toBeCloseTo(50, 1);
    await sculpt();
    expect(shownThere()).toBeCloseTo(70, 1);
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({ heights: { "0,0": NAME } }),
    );
    expect(m.write).toHaveBeenCalledTimes(1);
    expect(m.write.mock.calls[0][0].folder).toBe("/m");
    expect(Object.keys(m.write.mock.calls[0][0].heights)).toEqual(["0,0"]);

    fireEvent.click(button("Undo"));
    await waitFor(() => expect(shownThere()).toBeCloseTo(50, 1));
    await waitFor(() => expect(saved()?.strokes).toBeUndefined());
    expect(button("Undo").disabled).toBe(true);
  });

  it("goes when it cannot be written, and the panel says why", async () => {
    m.write.mockRejectedValue(new Error("the disk is full"));
    await setup();
    await sculpt();
    expect((await panel().findByRole("alert")).textContent).toBe(
      "the disk is full",
    );
    expect(shownThere()).toBeCloseTo(50, 1);
    expect(m.saved).toEqual([]);
  });

  it("is in the file of heights that other settings read", async () => {
    await setup();
    await sculpt();
    await waitFor(() => expect(m.heightFile).toHaveBeenCalled());
    expect(m.heightFile.mock.calls[0][0]).toMatchObject({
      heightmap: "/m/heightmap.png",
      tiles: {
        patches: {
          ...{ folder: "/m", patches: [] },
          strokes: { heights: { "0,0": NAME } },
        },
      },
    });
  });
});

it("goes with the sea level, which writes the two heights alone", async () => {
  m.doc = { strokes: { heights: { "0,0": NAME } } };
  m.read.mockResolvedValue({ file: "", keys: [], damaged: {} });
  await setup();
  const [terrain] = screen.getAllByRole("button", { name: /^Terrain/ });
  fireEvent.click(terrain);
  const sea = await screen.findByRole("slider", { name: "Sea level" });
  // Of level ground at 50, the control goes no further from it than an elmo.
  sea.focus();
  fireEvent.keyDown(sea, { key: "ArrowRight" });
  await waitFor(() =>
    expect(m.view).toMatchObject({ minHeight: -49, maxHeight: 51 }),
  );
  expect(m.saved).toEqual([]);
});

describe("what Compile is given", () => {
  const compile = async () => {
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    return m.compile.mock.calls[0][0].patches;
  };

  it("has the strokes with no patch", async () => {
    await setup();
    await sculpt();
    await waitFor(() => expect(saved()?.strokes).toBeTruthy());
    expect(await compile()).toMatchObject({
      ...{ folder: "/m", patches: [] },
      strokes: { heights: { "0,0": NAME } },
    });
  });

  it("is what it was for a project that is not sculpted, also with the tool on", async () => {
    await setup();
    expect(await compile()).toBeUndefined();
    expect(m.heightFile).not.toHaveBeenCalled();
    expect(m.read).not.toHaveBeenCalled();
  });
});

describe("the panel", () => {
  it("has a height for Level, which can be taken from the ground", async () => {
    await setup();
    expect(panel().queryByRole("textbox", { name: "Height" })).toBeNull();
    fireEvent.click(panel().getByText("Level"));
    const field = panel().getByRole("textbox", { name: "Height" });
    expect(m.brush?.levelHeight).toBeNull();
    act(() => m.brush?.onPickHeight(12.3456));
    expect(m.brush?.levelHeight).toBe(12.35);
    expect((field as HTMLInputElement).value).toBe("12.35");
    fireEvent.change(field, { target: { value: "-20" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(m.brush?.levelHeight).toBe(-20);
  });

  it("says which end of the range stopped a stroke, until one does not", async () => {
    await setup();
    act(() => m.brush?.onReached("max"));
    expect(panel().getByRole("status").textContent).toContain("Max height");
    act(() => m.brush?.onReached("min"));
    expect(panel().getByRole("status").textContent).toContain("Min height");
    act(() => m.brush?.onReached(null));
    expect(panel().queryByRole("status")).toBeNull();
  });

  it("gives the brush its way, its radius and its strength", async () => {
    await setup();
    const up = m.brush?.speed ?? 0;
    expect(up).toBeGreaterThan(0);
    fireEvent.click(panel().getByText("Lower"));
    expect(m.brush).toMatchObject({ way: "lower", speed: up });
    const type = (label: string, text: string) => {
      const field = panel().getByRole("textbox", { name: label });
      fireEvent.change(field, { target: { value: text } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    type("Radius", "1200");
    type("Strength", "50");
    expect(m.brush?.radius).toBe(1200);
    expect(m.brush).toMatchObject({ speed: 600, passes: 25 });
    type("Radius", "1");
    expect(m.brush?.radius).toBe(8);
    type("Strength", "400");
    expect(m.brush?.speed).toBe(8);
  });

  it("takes all sculpting away as one step", async () => {
    m.doc = { strokes: { heights: { "0,0": NAME, "1,1": OTHER }, more: 1 } };
    m.read.mockResolvedValue({ file: "", keys: [], damaged: {} });
    await setup();
    const clear = button("Clear sculpting");
    await waitFor(() => expect(clear.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(clear);
    await waitFor(() => expect(saved()?.strokes).toEqual({ more: 1 }));
    expect(clear.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(saved()?.strokes?.heights).toEqual({ "0,0": NAME, "1,1": OTHER }),
    );
  });

  it.each([
    [{ minh: "" }, "Needs a Min height, under Terrain."],
    [{ maxh: "" }, "Needs a Max height, under Terrain."],
    [
      { minh: "", maxh: "" },
      "Needs a Min height and a Max height, under Terrain.",
    ],
    [
      { minh: "100" },
      "Needs a Max height above the Min height, under Terrain.",
    ],
  ])("says what is missing with %o", async (advanced, text) => {
    await setup(advanced);
    await waitFor(() => expect(panel().getByText(text)).toBeTruthy());
    expect(m.brush?.active).toBe(false);
  });

  it("works on a map with no heightmap, which lies at Min height", async () => {
    await setup({ heightmap: "", minh: "-50" });
    await sculpt();
    expect(shownThere()).toBeCloseTo(-30, 1);
    await waitFor(() => expect(m.heightFile).toHaveBeenCalled());
    expect(m.heightFile.mock.calls[0][0]).not.toHaveProperty("heightmap");
  });
});

it("lists what cannot be read of the strokes", async () => {
  m.doc = { strokes: { heights: { "0,0": NAME, "1,1": OTHER } } };
  m.read.mockResolvedValue({
    ...{ file: "", keys: ["1,1"] },
    damaged: { "0,0": "it is not there" },
  });
  vi.stubGlobal("fetch", async () => ({
    arrayBuffer: async () => new ArrayBuffer(64 * 64 * 4),
  }));
  await setup();
  const list = await screen.findByRole("button", { name: /^Problems/ });
  fireEvent.click(list);
  expect(
    await screen.findByText(
      "A square of the sculpted ground cannot be read: it is not there",
    ),
  ).toBeTruthy();
});
