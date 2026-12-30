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
import { type PaintMoves, PLANE } from "../groundPaint";
import type { HeightWords } from "../heightGrid";
import { HEIGHTS_DELAY_MS } from "../heightsDelay";
import type { Landform, MapDoc, Ramp } from "../mapDoc";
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
  climb: { climb: 22, isReading: false },
  /** What the 3D view is given. */
  view: {} as {
    heightWords?: HeightWords | null;
    minHeight?: number;
    maxHeight?: number;
  },
  images: vi.fn(),
  /** Holds the answer of the worker that weathers back until it is done. */
  weathers: null as Promise<void> | null,
  /** What runs when the app is asked to close. */
  closing: new Set<() => unknown>(),
  heightFile: vi.fn(async (_: { tiles: object }) => ({
    path: "/m/coilbox-tiles-view.png",
    minHeight: 0,
    maxHeight: 1,
  })),
}));

vi.mock("@/lib/beforeExit", () => ({
  onBeforeExit: (flush: () => unknown) => {
    m.closing.add(flush);
    return () => m.closing.delete(flush);
  },
}));
vi.mock("../useClimb", () => ({ useClimb: () => m.climb }));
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
  mcListBrushShapes: async () => ({ shapes: [] }),
  mcProjectTiles: async () => ({ sets: [] }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({ dataUrl: null }),
  mcCleanPatches: async () => ({ removed: [] }),
  mcCleanStrokes: async () => ({ removed: [] }),
  mcReadStrokes: m.read,
  mcWriteStrokes: m.write,
  mcAddMaterial: async ({ builtIn }: { builtIn: string }) => ({
    ...{ picture: `.materials/${builtIn}.png`, width: 512, height: 512 },
  }),
  mcCleanMaterials: async () => ({ removed: [] }),
  mcBuiltInMaterials: async () => ({
    pictures: new Proxy({}, { get: (_, kind) => `${String(kind)}.png` }),
  }),
  mcMirrorPreview: async () => ({
    ...{ picture: "p.png", heights: "mirror-hf.bin" },
    ...{ width: 129, height: 129 },
  }),
  mcMirrorImages: m.images,
  mcResizeLeft: async () => ({ files: [] }),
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
vi.mock("../useReadPictures", async (original) => ({
  ...(await original<object>()),
  readPicture: async (_: string, path: string) => ({
    ...{ image: { src: path }, width: 512, height: 512 },
  }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: typeof m.view) => {
    m.view = props;
    return null;
  },
}));
vi.mock("../playabilityJobs", async (original) => {
  const jobs = await original<typeof import("../playabilityJobs")>();
  return {
    ...jobs,
    weatherOffThread: async (
      ...args: Parameters<typeof jobs.weatherOffThread>
    ) => {
      await m.weathers;
      return jobs.weatherOffThread(...args);
    },
  };
});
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
const RAMP: Ramp = {
  ...{ id: "a", kind: "ramp", width: 128, side: 0, runIn: 0, runOut: 0 },
  from: { x: 160, z: 160, height: 50 },
  to: { x: 360, z: 160, height: 90 },
};
/** Raises the ground in the north west by 20 elmos. */
const sculpt = async (
  /** What the brush says of the stroke, as it does before it hands it over. */
  says: { reached?: "min" | "max"; covered?: Landform["kind"] } = {},
  /** What it paints as well. */
  laid: PaintMoves | null = null,
) => {
  await waitFor(() => expect(m.brush?.active).toBe(true));
  await act(async () => {
    const { heights, under, changes, onStroke } = m.brush as SculptBrush;
    if (!heights || !under) throw new Error("no ground");
    const stroke = new Stroke(under, changes, heights.words);
    stroke.stamp([{ x: 160, z: 160 }], 80, 20);
    m.brush?.onReached(says.reached ?? null);
    m.brush?.onCovered(says.covered ?? null);
    onStroke(stroke.moves(), laid);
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
  Object.assign(m, { doc: null, saved: [], brush: null, weathers: null });
  m.compile.mockReset();
  m.write.mockReset();
  m.read.mockReset();
  m.images.mockReset();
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

  it("is in the project's file before the app closes", async () => {
    let write = (_: object) => {};
    m.write.mockReturnValue(
      new Promise((resolve) => {
        write = resolve;
      }),
    );
    await setup();
    await sculpt();
    await waitFor(() => expect(m.write).toHaveBeenCalled());
    const closed = vi.fn();
    const close = Promise.all([...m.closing].map((flush) => flush()));
    void close.then(closed);
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(closed).not.toHaveBeenCalled();
    await act(async () => write({ heights: { "0,0": NAME } }));
    await waitFor(() => expect(closed).toHaveBeenCalled());
    expect(saved()?.strokes).toEqual({ heights: { "0,0": NAME } });
  });

  it("is in the project's file after the page has gone", async () => {
    let write = (_: object) => {};
    m.write.mockReturnValue(
      new Promise((resolve) => {
        write = resolve;
      }),
    );
    await setup();
    await sculpt();
    await waitFor(() => expect(m.write).toHaveBeenCalled());
    // The app was asked to close before that.
    const close = Promise.all([...m.closing].map((flush) => flush()));
    cleanup();
    await close;
    expect(m.saved).toEqual([]);
    expect(m.closing.size).toBe(1);
    write({ heights: { "0,0": NAME } });
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({ heights: { "0,0": NAME } }),
    );
    expect(m.closing.size).toBe(0);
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
  m.read.mockResolvedValue({ file: "", squares: [], damaged: [] });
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

describe("Paint as well", () => {
  it("lays down the chosen material in the same write and the same step", async () => {
    await setup();
    expect(m.brush?.paint).toBeNull();
    fireEvent.click(panel().getByRole("checkbox", { name: "Paint as well" }));
    fireEvent.click(await panel().findByRole("button", { name: "Rock" }));
    await waitFor(() =>
      expect(m.brush).toMatchObject({
        active: true,
        // The strength of the brush at first.
        paint: { material: "rock", strength: 0.5, ready: true },
      }),
    );
    m.write.mockResolvedValue({
      ...{ heights: { "0,0": NAME }, paint: { "0,0": OTHER }, rulesOff: {} },
    });
    const amounts = new Float32Array(PLANE).fill(0.5);
    await sculpt(
      {},
      { material: "rock", amounts: new Map([["0,0", amounts]]) },
    );
    await waitFor(() =>
      expect(saved()).toMatchObject({
        materials: { list: [{ id: "rock" }] },
        strokes: {
          ...{ heights: { "0,0": NAME }, paint: { "0,0": OTHER } },
          order: ["rock"],
        },
      }),
    );
    expect(m.write).toHaveBeenCalledTimes(1);
    expect(Object.keys(m.write.mock.calls[0][0])).toEqual([
      ...["folder", "heights", "paint"],
    ]);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.strokes).toBeUndefined());
    expect(saved()?.materials).toBeUndefined();
    expect(button("Undo")).toHaveProperty("disabled", true);
    // The Paint tool has the same material.
    fireEvent.click(button("Paint"));
    const rock = await panel().findByRole("button", { name: "Rock" });
    expect(rock.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Make symmetric", () => {
  /** The names of a hill of 20 elmos at sample 20 of row 20, and a hole of 10 at 104. */
  const FAR = "c".repeat(64);
  const start = async () => {
    m.doc = {
      symmetry: "eastWest",
      strokes: { heights: { "0,0": NAME, "1,0": FAR } },
    };
    const values = new Int32Array(2 * 4096);
    values[20 * 64 + 20] = 20 * 64;
    values[4096 + 20 * 64 + 40] = -10 * 64;
    m.read.mockImplementation(async ({ heights }) => ({
      ...{ file: "strokes.bin", damaged: [] },
      squares: Object.keys(heights).map((key) => ({
        ...{ of: "heights", key, bytes: 16384 },
      })),
    }));
    const preview = new Uint16Array(129 * 129).fill(32768);
    vi.stubGlobal("fetch", async (url: string) => ({
      arrayBuffer: async () =>
        url.includes("mirror-hf") ? preview.buffer : values.buffer,
    }));
    await setup({ noclamp: true });
    await waitFor(() => expect(shownThere()).toBeCloseTo(70, 1));
    fireEvent.click(button("Symmetry"));
    const make = await screen.findByRole("button", { name: "Make symmetric" });
    await waitFor(() => expect(make).toHaveProperty("disabled", false));
    fireEvent.click(make);
    await screen.findByRole("button", { name: "Keep" });
  };
  /** The height that the 3D view shows at a sample of row 20. */
  const shownAt = (column: number) => {
    const { heightWords, minHeight = 0, maxHeight = 0 } = m.view;
    const word = heightWords?.words[20 * 129 + column] ?? Number.NaN;
    return minHeight + (word / 65535) * (maxHeight - minHeight);
  };

  it("shows the sculpting of the kept side on both, before anything is written", async () => {
    await start();
    await waitFor(() => expect(shownAt(108)).toBeCloseTo(70, 1));
    expect(shownAt(20)).toBeCloseTo(70, 1);
    expect(shownAt(104)).toBeCloseTo(50, 1);
    expect(m.write).not.toHaveBeenCalled();
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(shownAt(104)).toBeCloseTo(40, 1));
    expect(shownAt(108)).toBeCloseTo(50, 1);
  });

  it("writes the squares of the other side and names them in the same step", async () => {
    m.images.mockResolvedValue({ files: ["/m/t-sym.png", "/m/h-sym.png"] });
    await start();
    m.write.mockResolvedValue({ heights: { "1,0": OTHER } });
    fireEvent.click(button("Keep"));
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({
        heights: { "0,0": NAME, "1,0": OTHER },
      }),
    );
    expect(m.write).toHaveBeenCalledTimes(1);
    const written = m.write.mock.calls[0][0].heights;
    expect(Object.keys(written)).toEqual(["1,0"]);
    const bytes = Uint8Array.from(atob(written["1,0"]), (c) => c.charCodeAt(0));
    const values = [...new Int32Array(bytes.buffer).entries()];
    expect(values.filter(([, value]) => value !== 0)).toEqual([
      [20 * 64 + 44, 20 * 64],
    ]);
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({
        heights: { "0,0": NAME, "1,0": FAR },
      }),
    );
  });

  it("writes nothing where a square cannot be read", async () => {
    await start();
    cleanup();
    m.read.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "heights", key: "0,0", why: "it is not a PNG" }],
    });
    await setup();
    fireEvent.click(button("Symmetry"));
    const make = await screen.findByRole("button", { name: "Make symmetric" });
    await waitFor(() => expect(make).toHaveProperty("disabled", false));
    fireEvent.click(make);
    fireEvent.click(await screen.findByRole("button", { name: "Keep" }));
    expect(
      (await screen.findAllByText(/sculpted ground cannot be read/)).length,
    ).toBeGreaterThan(0);
    expect(m.images).not.toHaveBeenCalled();
    expect(m.saved).toEqual([]);
  });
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
    // A file of heights would be asked for once the ground that the brush has sat still.
    await waitFor(() => expect(m.brush?.heights).toBeTruthy());
    await act(() => new Promise((done) => setTimeout(done, HEIGHTS_DELAY_MS)));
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

  it("drops what it says of a stroke when that is undone, and not with a later step", async () => {
    m.doc = { landforms: [RAMP] };
    await setup();
    await sculpt({ reached: "max", covered: "ramp" });
    await waitFor(() => expect(saved()?.strokes).toBeTruthy());
    const notes = () => panel().queryAllByRole("status");
    expect(notes()).toHaveLength(2);
    fireEvent.click(button("Ramp"));
    fireEvent.click(await panel().findByRole("button", { name: "Ramp 1" }));
    fireEvent.click(panel().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.landforms).toBeTruthy());
    fireEvent.click(button("Sculpt"));
    await waitFor(() => expect(notes()).toHaveLength(2));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(notes()).toEqual([]));
    await waitFor(() => expect(saved()?.strokes).toBeUndefined());
  });

  it("drops what it says of a stroke that changed nothing with the one before", async () => {
    await setup();
    await sculpt();
    await waitFor(() => expect(saved()?.strokes).toBeTruthy());
    act(() => m.brush?.onReached("max"));
    expect(panel().getByRole("status")).toBeTruthy();
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(panel().queryByRole("status")).toBeNull());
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
    m.read.mockResolvedValue({ file: "", squares: [], damaged: [] });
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
    ...{ file: "", squares: [{ of: "heights", key: "1,1", bytes: 16384 }] },
    damaged: [{ of: "heights", key: "0,0", why: "it is not there" }],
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

describe("Weather the whole map", () => {
  /** A steep hill in the north west, which has been written. */
  const withHill = async (doc: object = {}) => {
    m.doc = { ...doc };
    await setup();
    await waitFor(() => expect(m.brush?.active).toBe(true));
    await act(async () => {
      const { under, bare, changes, onStroke } = m.brush as SculptBrush;
      if (!bare || !under) throw new Error("no ground");
      const stroke = new Stroke(under, changes, bare.words);
      stroke.stamp([{ x: 256, z: 256 }], 100, 45);
      onStroke(stroke.moves(), null);
    });
    await waitFor(() => expect(saved()?.strokes?.heights).toBeTruthy());
    fireEvent.click(panel().getByRole("radio", { name: "Weather" }));
  };
  const ask = async () => {
    fireEvent.click(
      panel().getByRole("button", { name: "Weather the whole map" }),
    );
    await screen.findByText("Weather preview");
  };
  const words = () => m.view.heightWords?.words as Uint16Array;

  it("shows a preview that writes nothing, and Cancel leaves no trace", async () => {
    await withHill();
    const before = words().slice();
    const writes = m.write.mock.calls.length;
    await ask();
    expect(words()).not.toEqual(before);
    expect(m.brush?.active).toBe(false);
    expect(screen.queryByRole("button", { name: "Compile" })).toBeNull();
    fireEvent.click(button("Cancel"));
    expect(words()).toEqual(before);
    expect(m.brush?.active).toBe(true);
    expect(button("Compile")).toBeTruthy();
    expect(m.write).toHaveBeenCalledTimes(writes);
  });

  it("is kept as it was shown, as one step", async () => {
    await withHill();
    const before = words().slice();
    m.write.mockResolvedValue({ heights: { "0,0": OTHER } });
    await ask();
    const shown = words().slice();
    fireEvent.click(button("Keep"));
    expect(screen.queryByText("Weather preview")).toBeNull();
    expect(words()).toEqual(shown);
    await waitFor(() => expect(saved()?.strokes?.heights?.["0,0"]).toBe(OTHER));
    // The square of the hill is read again.
    m.read.mockResolvedValue({ file: "", squares: [], damaged: [] });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.strokes?.heights?.["0,0"]).toBe(NAME));
    expect(before).not.toEqual(shown);
  });

  it("leaves no way to another preview while it is worked out", async () => {
    let answer = () => {};
    m.weathers = new Promise((resolve) => {
      answer = resolve;
    });
    await withHill({ symmetry: "eastWest" });
    for (const name of [/^Symmetry/, /^Map size/])
      fireEvent.click(screen.getAllByRole("button", { name })[0]);
    const make = () => button("Make symmetric");
    await waitFor(() => expect(make().disabled).toBe(false));
    const side = () =>
      within(
        screen.getByRole("group", { name: /^Map size units to add/ }),
      ).getAllByRole<HTMLInputElement>("spinbutton")[0];
    fireEvent.click(
      panel().getByRole("button", { name: "Weather the whole map" }),
    );
    expect(screen.queryByText("Weather preview")).toBeNull();
    expect(make().disabled).toBe(true);
    expect(side().disabled).toBe(true);
    await act(async () => answer());
    await screen.findByText("Weather preview");
    expect(make().disabled).toBe(true);
    expect(screen.getAllByRole("button", { name: "Keep" })).toHaveLength(1);
    fireEvent.click(button("Cancel"));
    expect(make().disabled).toBe(false);
    expect(side().disabled).toBe(false);
  });

  it("can be asked again after an error, and holds nothing else up", async () => {
    let fail = (_: Error) => {};
    m.weathers = new Promise((_, reject) => {
      fail = reject;
    });
    // The page asks for it a moment later.
    m.weathers.catch(() => {});
    await withHill({ symmetry: "eastWest" });
    fireEvent.click(screen.getAllByRole("button", { name: /^Symmetry/ })[0]);
    const weather = () =>
      panel().getByRole<HTMLButtonElement>("button", {
        name: "Weather the whole map",
      });
    fireEvent.click(weather());
    expect(weather().disabled).toBe(true);
    await act(async () => fail(new Error("out of memory")));
    expect((await panel().findByRole("alert")).textContent).toBe(
      "out of memory",
    );
    expect(weather().disabled).toBe(false);
    expect(button("Make symmetric").disabled).toBe(false);
    m.weathers = null;
    await ask();
    expect(panel().queryByRole("alert")).toBeNull();
  });

  it("tries again by itself once the symmetry is another one", async () => {
    m.weathers = Promise.reject(new Error("out of memory"));
    m.weathers.catch(() => {});
    await withHill({ symmetry: "eastWest" });
    await panel().findByRole("alert");
    expect(m.brush?.weathering).toBeNull();
    m.weathers = null;
    fireEvent.click(screen.getAllByRole("button", { name: /^Symmetry/ })[0]);
    fireEvent.click(
      screen.getByRole("switch", { name: "Mirror what I place" }),
    );
    await waitFor(() => expect(m.brush?.weathering).toBeTruthy());
    expect(panel().queryByRole("alert")).toBeNull();
  });

  it("is off where all the land is metal, and says so", async () => {
    const metal = {
      ...{ id: "metal", builtIn: "metal", picture: ".materials/metal.png" },
      ...{ tileSize: 512, angle: 0, detail: "rock" },
    };
    await withHill({ materials: { list: [metal], cover: "metal" } });
    expect(await panel().findByText(/^All the land is metal/)).toBeTruthy();
    const weather = panel().getByRole<HTMLButtonElement>("button", {
      name: "Weather the whole map",
    });
    expect(weather.disabled).toBe(true);
    expect(m.brush?.weathering).toBeNull();
  });

  it("does less at a lower strength", async () => {
    await withHill();
    const before = words().slice();
    await ask();
    const far = () =>
      words().reduce((sum, word, at) => sum + Math.abs(word - before[at]), 0);
    const whole = far();
    const field = within(panel().getByRole("group", { name: "Whole map" }));
    const strength = field.getByRole("textbox", { name: "Strength" });
    fireEvent.change(strength, { target: { value: "50" } });
    fireEvent.keyDown(strength, { key: "Enter" });
    fireEvent.blur(strength);
    expect(far() / whole).toBeCloseTo(0.5, 1);
  });

  it("leaves a ramp on top as it is", async () => {
    await withHill({
      landforms: [
        {
          ...RAMP,
          from: { x: 160, z: 256, height: 50 },
          to: { x: 360, z: 256, height: 90 },
        },
      ],
    });
    const before = words().slice();
    await ask();
    const along = Array.from({ length: 21 }, (_, n) => 32 * 129 + 22 + n);
    expect(along.map((at) => words()[at])).toEqual(
      along.map((at) => before[at]),
    );
    expect(words()).not.toEqual(before);
  });

  it("goes when the ground changes, and when another way is chosen", async () => {
    await withHill();
    await ask();
    fireEvent.click(panel().getByRole("radio", { name: "Raise" }));
    expect(screen.queryByText("Weather preview")).toBeNull();
    fireEvent.click(panel().getByRole("radio", { name: "Weather" }));
    expect(screen.queryByText("Weather preview")).toBeNull();
    await ask();
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(screen.queryByText("Weather preview")).toBeNull(),
    );
  });
});

describe("Turn the whole map into decks", () => {
  const METAL = {
    ...{ id: "metal", builtIn: "metal", picture: ".materials/metal.png" },
    ...{ tileSize: 512, angle: 0, detail: "rock" },
  };
  const OF_METAL = { materials: { list: [METAL], cover: "metal" } };
  const ASK = { name: "Turn the whole map into decks" };
  const way = () => panel().queryByRole("radio", { name: "Decks" });
  const words = () => m.view.heightWords?.words as Uint16Array;
  /** A wide hill in the middle of a map of metal, which has been written. */
  const withHill = async (doc: object = {}) => {
    m.doc = { ...OF_METAL, ...doc };
    await setup();
    await waitFor(() => expect(m.brush?.active).toBe(true));
    await act(async () => {
      const { under, bare, changes, onStroke } = m.brush as SculptBrush;
      if (!bare || !under) throw new Error("no ground");
      const stroke = new Stroke(under, changes, bare.words);
      stroke.stamp([{ x: 512, z: 512 }], 480, 45);
      onStroke(stroke.moves(), null);
    });
    await waitFor(() => expect(saved()?.strokes?.heights).toBeTruthy());
    fireEvent.click(way() as HTMLElement);
    set("Step", "30");
  };
  const set = (name: string, value: string) => {
    const field = panel().getByRole("textbox", { name });
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
  };
  const ask = async () => {
    fireEvent.click(panel().getByRole("button", ASK));
    // Cancel is there from the start, and Compile is not.
    expect(screen.getByText("Decks preview")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compile" })).toBeNull();
    await waitFor(() => expect(button("Keep").disabled).toBe(false));
  };

  it("is there on a map with metal only", async () => {
    m.doc = {};
    await setup();
    await waitFor(() => expect(m.brush?.active).toBe(true));
    expect(way()).toBeNull();
    cleanup();
    m.doc = OF_METAL;
    await setup();
    await waitFor(() => expect(way()).not.toBeNull());
  });

  it("shows the Strength of the Deck brush only for its paint", async () => {
    m.doc = OF_METAL;
    await setup();
    await waitFor(() => expect(m.brush?.shape.shape).toBe("deck"));
    const strength = () => panel().queryByRole("textbox", { name: "Strength" });
    expect(strength()).toBeNull();
    fireEvent.click(panel().getByRole("checkbox", { name: "Paint as well" }));
    expect(strength()).not.toBeNull();
    set("Strength", "40");
    expect(m.brush?.paint?.strength).toBe(0.4);
  });

  it("shows a preview without a brush, and Cancel leaves no trace", async () => {
    await withHill();
    const before = words().slice();
    const writes = m.write.mock.calls.length;
    expect(m.brush?.active).toBe(false);
    expect(panel().queryByRole("textbox", { name: "Radius" })).toBeNull();
    await ask();
    expect(words()).not.toEqual(before);
    expect(screen.queryByRole("button", { name: "Compile" })).toBeNull();
    fireEvent.click(button("Cancel"));
    expect(words()).toEqual(before);
    expect(button("Compile")).toBeTruthy();
    expect(m.write).toHaveBeenCalledTimes(writes);
  });

  it("is kept as it was shown, as one step", async () => {
    await withHill();
    m.write.mockResolvedValue({ heights: { "0,0": OTHER } });
    await ask();
    const shown = words().slice();
    fireEvent.click(button("Keep"));
    expect(screen.queryByText("Decks preview")).toBeNull();
    expect(words()).toEqual(shown);
    await waitFor(() => expect(saved()?.strokes?.heights?.["0,0"]).toBe(OTHER));
    m.read.mockResolvedValue({ file: "", squares: [], damaged: [] });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.strokes?.heights?.["0,0"]).toBe(NAME));
  });

  it("keeps the ramps in the same step, and undo takes both back", async () => {
    await withHill();
    m.write.mockResolvedValue({ heights: { "0,0": OTHER } });
    await ask();
    fireEvent.click(button("Keep"));
    await waitFor(() => expect(saved()?.strokes?.heights?.["0,0"]).toBe(OTHER));
    const ramps = saved()?.landforms ?? [];
    expect(ramps.length).toBeGreaterThan(0);
    expect(ramps[0]).toMatchObject({ kind: "ramp", name: "Ramp 1", side: 0 });
    m.read.mockResolvedValue({ file: "", squares: [], damaged: [] });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.strokes?.heights?.["0,0"]).toBe(NAME));
    expect(saved()?.landforms).toBeUndefined();
  });

  it("waits for the units of the game, which say how steep a ramp can be", async () => {
    await withHill();
    m.climb = { climb: 22, isReading: true };
    // Another render takes that up.
    set("Step", "31");
    fireEvent.click(panel().getByRole("button", ASK));
    await act(() => new Promise((done) => setTimeout(done, 300)));
    expect(button("Keep").disabled).toBe(true);
    m.climb = { climb: 14, isReading: false };
    set("Step", "30");
    await waitFor(() => expect(button("Keep").disabled).toBe(false));
  });

  it("changes with the angle, and goes with another way", async () => {
    await withHill();
    await ask();
    const steep = words().slice();
    set("Angle", "20");
    await waitFor(() => expect(words()).not.toEqual(steep));
    fireEvent.click(panel().getByRole("radio", { name: "Raise" }));
    expect(screen.queryByText("Decks preview")).toBeNull();
    expect(m.brush?.active).toBe(true);
  });

  it("is off with a symmetry at an angle, and says why", async () => {
    await withHill({ symmetry: "ring3" });
    expect(await panel().findByText(/^Decks lie along the map/)).toBeTruthy();
    expect(panel().getByRole<HTMLButtonElement>("button", ASK).disabled).toBe(
      true,
    );
  });
});
