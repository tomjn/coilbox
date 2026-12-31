// @vitest-environment happy-dom
/** The Automatic features section of the Compile page (issue #7426): what it does to the
 *  document, and what Compile and the 3D view are given. */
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
import type { MadeFeatures } from "../featureRules";
import { PLANE } from "../groundPaint";
import type { MapDoc, MapFeature } from "../mapDoc";
import type { Heights } from "../playability";
import { TestPlayStopped } from "../testPlay";
import { facesSideways } from "../turnedFeatures";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { PaintBrush } from "./components/usePaintBrush";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  compile: vi.fn(),
  written: [] as { name: string; x: number; z: number }[][],
  names: [] as string[][],
  /** What the 3D view and the Features tool go by. */
  shown: {} as { docFeatures: object[]; ownsFeatures: boolean; on: boolean },
  files: {} as Record<string, unknown>,
  /** Set to hold the rules up until it is called. */
  hold: null as null | Promise<void>,
  fail: null as null | string,
  brush: null as null | PaintBrush,
  readStrokes: vi.fn(),
  writeStrokes: vi.fn(),
  /** What the rules were given last. */
  placed: [] as object[],
  /** What Test play and Publish run. */
  stages: {} as { compile: () => Promise<unknown> },
  cancel: vi.fn(),
  readTypes: vi.fn(async () => new Map<string, unknown>()),
  /** What Lua places. */
  withLua: [] as MapFeature[],
  stamps: vi.fn(),
  /** The folder of the project, where that is not the one the map is written to. */
  home: undefined as undefined | string,
  /** What the map's own mapinfo.lua sets. */
  info: {} as { form: object | null; hold?: Promise<void> },
  starts: [] as object[],
  /** The rows of the form, or null where they were never filled in. */
  startRows: [] as null | { x: string; z: string }[],
  /** Holds up the file of the features. */
  writing: null as null | Promise<void>,
  /** What the page has of the land, which a test can change while the page is open. */
  land: {} as {
    heights: Heights;
    words: Uint16Array;
    error: null;
    reading?: boolean;
  },
  others: { metal: false, tiles: false, patches: false },
  told: new Set<() => void>(),
  /** What a look at the files finds. */
  look: vi.fn(async () => false),
  /** Holds up the size of the texture. */
  size: null as null | Promise<void>,
}));
/** Changes the land, as a source of it does. */
const setLand = (next: Partial<typeof m.land>) => {
  m.land = { ...m.land, ...next };
  for (const tell of m.told) tell();
};
/** Level ground at a height, on a range from -50 to 50. */
const level = (height: number) => {
  const words = new Uint16Array(129 * 129).fill(((height + 50) / 100) * 65535);
  const grid = { ...{ width: 129, height: 129 }, words };
  return { heights: { ...grid, minHeight: -50, maxHeight: 50 }, words };
};

vi.mock("./components/TestPlayButton", () => ({
  TestPlayButton: ({ stages }: { stages: typeof m.stages }) => {
    m.stages = stages;
    return null;
  },
}));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => {
    await m.info.hold;
    return { form: m.info.form };
  },
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcFileStamps: m.stamps,
  mcCompile: m.compile,
  mcCancel: m.cancel,
  mcWriteFeatures: async (asked: { features: MapFeature[] }) => {
    await m.writing;
    m.written.push(asked.features);
    return { path: "/m/coilbox-features.txt" };
  },
  mcWriteFeaturePlacer: async (asked: { features: MapFeature[] }) => {
    m.withLua = asked.features;
    return { written: [], removed: [], kept: null };
  },
  mcResizeLeft: async () => ({ places: [], scripts: [] }),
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
  mcGroundWeights: async () => ({ distribution: "", detailNormals: "" }),
  mcReadStrokes: m.readStrokes,
  mcWriteStrokes: m.writeStrokes,
  mcCleanStrokes: async () => ({ removed: [] }),
  mcCleanPatches: async () => ({ removed: [] }),
  mcCleanMaterials: async () => ({ removed: [] }),
  mcBuiltInMaterials: async () => ({ pictures: {} }),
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
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../useCompileFeatures", () => ({
  useCompileFeatures: (asked: typeof m.shown) => {
    m.shown = asked;
    return { readTypes: m.readTypes, ...m.files };
  },
}));
vi.mock("../drafts", () => ({ useCompileDraft: () => [m.draft, () => {}] }));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../sourceHeights", async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (tell: () => void) => {
    m.told.add(tell);
    return () => m.told.delete(tell);
  };
  return {
    ...(await original<object>()),
    useSourceHeights: () => useSyncExternalStore(subscribe, () => m.land),
  };
});
vi.mock("../imageFiles", async (original) => ({
  ...(await original<object>()),
  refreshImages: () => m.look(),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({
    ...{ grid: null, error: null, settled: false, reading: m.others.metal },
  }),
}));
vi.mock("../useTileGround", async (original) => {
  const real = await original<typeof import("../useTileGround")>();
  return {
    ...real,
    useTileGround: (...asked: Parameters<typeof real.useTileGround>) => ({
      ...real.useTileGround(...asked),
      reading: m.others.tiles,
    }),
  };
});
vi.mock("./components/usePatchToolState", async (original) => {
  const real =
    await original<typeof import("./components/usePatchToolState")>();
  return {
    ...real,
    usePatchToolState: (
      ...asked: Parameters<typeof real.usePatchToolState>
    ) => ({
      ...real.usePatchToolState(...asked),
      reading: m.others.patches,
    }),
  };
});
vi.mock("../imageCache", async (original) => ({
  ...(await original<object>()),
  getImageInfo: async (path: string) => {
    if (path.includes("height")) return { width: 129, height: 129, thumb: "" };
    await m.size;
    return { width: 1024, height: 1024, thumb: "" };
  },
}));
// The real rules, which wait where a test says so.
vi.mock("../playabilityJobs", async (original) => {
  const real = await original<typeof import("../playabilityJobs")>();
  return {
    ...real,
    featuresOffThread: async (
      ...asked: Parameters<typeof real.featuresOffThread>
    ): Promise<MadeFeatures> => {
      m.placed = [...asked[0].placed];
      m.starts = [...asked[0].starts];
      await m.hold;
      if (m.fail) throw new Error(m.fail);
      return real.featuresOffThread(...asked);
    },
  };
});
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/usePaintBrush", () => ({
  usePaintBrush: (opts: PaintBrush) => {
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
vi.mock("@/scenario/pages/components/FeaturePicker", () => ({
  FeaturePickerButton: ({
    features,
    onValueChange,
    disabled,
  }: {
    features: { name: string }[];
    onValueChange: (name: string) => void;
    disabled?: boolean;
  }) =>
    features.map(({ name }) => (
      <button
        key={name}
        type="button"
        disabled={disabled}
        onClick={() => onValueChange(name)}
      >
        Pick {name}
      </button>
    )),
}));

configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  m.files = {
    ...{ placed: [], errors: [], loading: false, games: [], gameName: "" },
    ...{ chooseGame: () => {}, set: null, unmodelled: [], fromFiles: [] },
    authorsOwn: 0,
    ...{ types: [{ name: "fir" }, { name: "rock" }, { name: "geovent" }] },
    ...{ typesLoading: false, source: null, custom: [], inFeaturesFile: [] },
    inFileCount: 0,
    ...{ customErrors: [], gameNames: [] },
  };
  m.land = { ...level(50), error: null };
  m.others = { metal: false, tiles: false, patches: false };
  m.size = null;
  m.info = { form: null };
  m.home = undefined;
  m.stamps.mockReset();
  m.stamps.mockResolvedValue({ stamps: [] });
  m.startRows = [];
  m.look.mockReset();
  m.look.mockResolvedValue(false);
  m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
});
afterEach(() => {
  cleanup();
  m.doc = null;
  m.saved = [];
  m.written = [];
  m.hold = null;
  m.writing = null;
  m.cancel.mockReset();
  m.fail = null;
  m.compile.mockReset();
});

async function setup(advanced: object = {}, sections = ["texture"]) {
  m.draft = {
    maintexture: "/m/texture.png",
    home: m.home,
    // The field says how large the texture is.
    openSections: [...sections, "autoFeatures"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      ...{ heightmap: "/m/heightmap.png", minh: "-50", maxh: "50" },
      ...{ features: "/m/own.txt", ...advanced },
    },
    mapinfo: { startRows: m.startRows },
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  await act(async () => {});
}
const section = () =>
  within(
    document.getElementById("compile-section-autoFeatures") as HTMLElement,
  );
const button = (name: string | RegExp) =>
  section().getByRole<HTMLButtonElement>("button", { name });
const press = async (name: string | RegExp) => {
  await waitFor(() => expect(button(name).disabled).toBe(false));
  fireEvent.click(button(name));
};
const doc = () => JSON.parse(m.saved.at(-1) ?? "{}") as MapDoc;
const compile = () => screen.getByRole("button", { name: /^Compile$/ });
const isOff = () => compile().getAttribute("aria-disabled") === "true";
/** What the 3D view has. */
const shown = () => m.shown.docFeatures as MapFeature[];
const own = { name: "oak", x: 512, z: 512, rot: 0 };
const field = (name: string) =>
  section().getByRole<HTMLInputElement>("textbox", { name });
const type = (name: string, value: string) => {
  fireEvent.change(field(name), { target: { value } });
  fireEvent.blur(field(name));
};

describe("the section", () => {
  it("leaves out what Lua of the author's own places, and says so", async () => {
    const files = [own, { ...own, x: 100 }, { ...own, x: 200 }];
    m.files = {
      ...m.files,
      ...{ fromFiles: files.slice(0, 1), authorsOwn: 2 },
    };
    await setup();
    expect(section().getByText(/Lua of its own that places 2/)).toBeTruthy();
    await press("Add trees");
    await waitFor(() => expect(doc().features).toEqual([own]));
  });

  it("adds a rule that makes features once it has something to pick from", async () => {
    await setup();
    expect(m.shown.on).toBe(false);
    await press("Add trees");
    expect(m.shown.on).toBe(true);
    expect(button(/No features chosen/)).toBeTruthy();
    // A vent is not to be scattered.
    expect(section().queryByRole("button", { name: /geovent/ })).toBeNull();
    fireEvent.click(button("Pick fir"));
    await waitFor(() => expect(shown().length).toBeGreaterThan(5));
    const count = shown().length;
    expect(shown().every(({ name }) => name === "fir")).toBe(true);
    await waitFor(() =>
      expect(section().getByRole("status").textContent).toBe(
        `${count} features from the rules`,
      ),
    );
    await waitFor(() => expect(doc().featureRules?.[0].types).toEqual(["fir"]));
    // They are never in the document.
    expect(doc().features).toEqual([]);
    type("Density", "250");
    await waitFor(() => expect(doc().featureRules?.[0].density).toBe(100));
    type("Height to", "20");
    await waitFor(() => expect(shown()).toEqual([]));
    type("Height to", "");
    await waitFor(() => expect(shown().length).toBeGreaterThan(count));
    await waitFor(() =>
      expect(doc().featureRules?.[0]).not.toHaveProperty("heightTo"),
    );
  });

  it("takes the features of the project's files with the first rule, in one step", async () => {
    const files = [own, { ...own, x: 100 }];
    m.files = { ...m.files, fromFiles: files };
    await setup();
    await press("Add rocks");
    await waitFor(() => expect(doc().features).toEqual(files));
    expect(doc().featureRules).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/ }));
    await waitFor(() => expect(doc().features).toEqual([]));
    expect(doc()).not.toHaveProperty("featureRules");
  });

  it("waits for those files, and says what of them cannot be read", async () => {
    m.files = { ...m.files, loading: true, errors: ["line 3 has no angle"] };
    await setup();
    expect(section().getByText("line 3 has no angle")).toBeTruthy();
    expect(button("Add trees").disabled).toBe(true);
  });

  it("makes the features of a rule the author's own, in one step", async () => {
    m.doc = { features: [own] };
    await setup();
    await press("Add trees");
    fireEvent.click(button("Pick fir"));
    await waitFor(() => expect(shown().length).toBeGreaterThan(5));
    const before = shown();
    await press("Make them mine");
    await waitFor(() => expect(doc().features?.length).toBeGreaterThan(5));
    expect(doc()).not.toHaveProperty("featureRules");
    const plain = (all: MapFeature[]) => all.map(({ room: _, ...one }) => one);
    expect(plain(doc().features)).toEqual(before);
    expect(plain(shown())).toEqual(before);
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/ }));
    await waitFor(() => expect(doc().features).toEqual([own]));
    await waitFor(() => expect(shown()).toEqual(before));
  });

  it("cannot change the types of a rule while it is off", async () => {
    await withRule();
    await setup({ minh: "" });
    fireEvent.click(await section().findByRole("button", { name: /^fir/ }));
    expect(button("Pick rock").disabled).toBe(true);
    expect(button("Take fir out of the rule").disabled).toBe(true);
  });

  it("says what the map has to have first", async () => {
    await setup({ minh: "" });
    expect(
      section().getByText("Needs a Min height, under Terrain."),
    ).toBeTruthy();
    expect(button("Add trees").disabled).toBe(true);
  });
});

/** A project with a rule for firs. */
async function withRule(more: object = {}) {
  await setup();
  await press("Add trees");
  fireEvent.click(button("Pick fir"));
  await waitFor(() => expect(doc().featureRules?.[0].types).toEqual(["fir"]));
  const { featureRules } = doc();
  cleanup();
  m.saved = [];
  m.doc = { featureRules, ...more };
}

it("gives the 3D view the same list after a change that moves nothing", async () => {
  await withRule();
  await setup();
  await waitFor(() => expect(shown().length).toBeGreaterThan(5));
  const before = shown();
  fireEvent.click(section().getAllByRole("button", { name: /^fir/ })[0]);
  type("Slope to", "33");
  await waitFor(() => expect(doc().featureRules?.[0].slopeTo).toBe(33));
  await waitFor(() =>
    expect(section().getByRole("status").textContent).toContain("from"),
  );
  expect(shown()).toBe(before);
});

const NOT_WRITTEN = { outputs: { features: "none" } };

describe("Keep a rule off", () => {
  const NAME = "a".repeat(64);
  const radio = (name: string) =>
    within(screen.getByRole("complementary")).getByRole<HTMLButtonElement>(
      "radio",
      { name },
    );
  const paint = () =>
    fireEvent.click(screen.getByRole("button", { name: /^Paint$/ }));

  it("has Features only with a rule, and clears an area of what the rules make", async () => {
    await setup();
    paint();
    expect(radio("Keep a rule off").disabled).toBe(true);
    cleanup();
    await withRule();
    m.writeStrokes.mockResolvedValue({ featuresOff: { "0,0": NAME } });
    await setup();
    const inside = () =>
      shown().filter(({ x, z }) => x < 512 && z < 512).length;
    await waitFor(() => expect(inside()).toBeGreaterThan(0));
    const all = shown().length;
    paint();
    fireEvent.click(radio("Keep a rule off"));
    expect(radio("Features").getAttribute("aria-checked")).toBe("true");
    expect(radio("Slopes").disabled).toBe(true);
    expect(m.brush).toMatchObject({ material: "features", alone: "add" });
    expect(m.brush?.tint).toBeTruthy();
    await waitFor(() => expect(m.brush?.active).toBe(true));
    const amounts = new Map([["0,0", new Float32Array(PLANE).fill(1)]]);
    const { material, alone } = m.brush as PaintBrush;
    act(() => m.brush?.onStroke({ material, alone, amounts }));
    await waitFor(() => expect(inside()).toBe(0));
    expect(shown().length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(doc().strokes).toEqual({ featuresOff: { "0,0": NAME } }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/ }));
    await waitFor(() => expect(shown()).toHaveLength(all));
    await waitFor(() => expect(doc()).not.toHaveProperty("strokes"));
  });

  it("goes on without that square where no rule is written, and can paint it anew", async () => {
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "featuresOff", key: "0,0", why: "it is not there" }],
    });
    const strokes = { featuresOff: { "0,0": NAME } };
    const why = /Automatic features are kept off cannot be read/;
    for (const rule of [true, false]) {
      m.compile.mockClear();
      if (rule) await withRule({ strokes, ...NOT_WRITTEN });
      else m.doc = { strokes };
      await setup();
      fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
      const list = await screen.findByRole("dialog");
      expect(await within(list).findByText(why)).toBeTruthy();
      // An error would turn it off.
      fireEvent.keyDown(list, { key: "Escape" });
      await waitFor(() => expect(isOff()).toBe(false));
      fireEvent.click(compile());
      await waitFor(() => expect(m.compile).toHaveBeenCalled());
      const pack = await screen.findByRole("button", { name: /^Package$/ });
      await waitFor(() => expect(pack).toHaveProperty("disabled", false));
      paint();
      fireEvent.click(radio("Keep a rule off"));
      expect(radio("Features").disabled).toBe(false);
      cleanup();
    }
  });

  it("stops Compile where a square of it cannot be read", async () => {
    await withRule({ strokes: { featuresOff: { "0,0": NAME } } });
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "featuresOff", key: "0,0", why: "it is not there" }],
    });
    await setup();
    const why = /Automatic features are kept off cannot be read/;
    expect(await section().findByText(why)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    const list = await screen.findByRole("dialog");
    // Once.
    expect(within(list).getByText(why)).toBeTruthy();
    fireEvent.keyDown(list, { key: "Escape" });
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    await waitFor(() =>
      expect(screen.getAllByText(why).length).toBeGreaterThan(1),
    );
    expect(m.compile).not.toHaveBeenCalled();
  });
});

describe("Protect the ground", () => {
  const NAME = "b".repeat(64);
  const PLACED = { protected: { "0,0": NAME } };
  const radio = (name: string) =>
    screen.getByRole<HTMLButtonElement>("radio", { name });
  const tool = (name: RegExp) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const layer = () => screen.getByRole("button", { name: /Protected ground/ });
  const sent = () => m.compile.mock.calls.at(-1)?.[0].protectedGround;

  it("paints it with a hard brush of whole squares, and Compile gets it", async () => {
    m.doc = {};
    m.writeStrokes.mockResolvedValue(PLACED);
    await setup();
    expect(layer().getAttribute("aria-disabled")).toBe("true");
    tool(/^Paint$/);
    fireEvent.click(radio("Protect the ground"));
    expect(screen.queryByLabelText("Strength")).toBeNull();
    expect(m.brush).toMatchObject({
      ...{ material: "protected", alone: "add", whole: true, strength: 1 },
    });
    expect(m.brush?.tint).toBeTruthy();
    await waitFor(() => expect(m.brush?.active).toBe(true));
    const amounts = new Map([["0,0", new Float32Array(PLANE).fill(1)]]);
    act(() =>
      m.brush?.onStroke({ material: "protected", alone: "add", amounts }),
    );
    await waitFor(() => expect(doc().strokes).toEqual(PLACED));
    expect(layer().getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(radio("Stop protecting it"));
    expect(m.brush).toMatchObject({ alone: "take", whole: true });
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(sent()).toEqual({ folder: "/m", squares: PLACED.protected });
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/ }));
    await waitFor(() => expect(doc()).not.toHaveProperty("strokes"));
  });

  it("sends nothing for a map with none", async () => {
    m.doc = {};
    await setup();
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(sent()).toBeUndefined();
  });

  it("says that it has no use where the whole map cannot be deformed", async () => {
    m.doc = { features: [own] };
    m.info = { form: { notDeformable: true } };
    await setup();
    tool(/^Paint$/);
    expect(screen.queryByText(/whole map is protected/)).toBeNull();
    fireEvent.click(radio("Protect the ground"));
    expect(await screen.findByText(/whole map is protected/)).toBeTruthy();
    expect(m.brush?.active).toBe(false);
  });

  it("stops Compile where a square of it cannot be read", async () => {
    m.doc = { strokes: PLACED };
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "protected", key: "0,0", why: "it is not there" }],
    });
    await setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    const list = await screen.findByRole("dialog");
    expect(
      await within(list).findByText(/protected ground cannot be read/),
    ).toBeTruthy();
  });

  it("protects the ground under chosen features, and says where it cannot", async () => {
    m.doc = { features: [own, { ...own, name: "ruin", x: 100 }] };
    m.readTypes.mockResolvedValue(
      new Map([["oak", { name: "oak", footprintX: 2, footprintZ: 2 }]]),
    );
    m.writeStrokes.mockResolvedValue({ protected: { "0,0": NAME } });
    await setup();
    const rail = screen.getAllByRole("button", { name: /^Features/ });
    const shortcut = (one: HTMLElement) =>
      one.getAttribute("aria-keyshortcuts") === "F";
    fireEvent.click(rail.find(shortcut) as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: /^oak\s*1$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Protect the ground" }));
    await waitFor(() => expect(doc().strokes?.protected).toBeTruthy());
    const [asked] = m.writeStrokes.mock.calls.at(-1) ?? [];
    expect(Object.keys(asked.protected)).toEqual(["0,0", "1,0", "0,1", "1,1"]);
    // It is on, so that the author sees what it did.
    expect(layer().getAttribute("aria-pressed")).toBe("true");
    m.writeStrokes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /^ruin\s*1$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Protect the ground" }));
    expect(await screen.findByText(/size is not known: ruin/)).toBeTruthy();
    expect(m.writeStrokes).not.toHaveBeenCalled();
    // It is not of the other ones.
    fireEvent.click(screen.getByRole("button", { name: /^oak\s*1$/ }));
    expect(screen.queryByText(/size is not known/)).toBeNull();
  });
});

describe("Compile", () => {
  it("gets what is placed and what the rules make, once that is worked out", async () => {
    await withRule({ features: [own] });
    let go = () => {};
    m.hold = new Promise((resolve) => {
      go = resolve;
    });
    await setup();
    await waitFor(() =>
      expect(section().getByRole("status").textContent).toBe(
        "Working out the features…",
      ),
    );
    expect(isOff()).toBe(true);
    m.hold = null;
    go();
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(m.written).toHaveLength(1);
    expect(m.written[0][0]).toEqual(own);
    expect(m.written[0].length).toBeGreaterThan(5);
    // They stand where the 3D view has them.
    expect(m.written[0]).toEqual(shown());
    const [{ opts, tileFeatures }] = m.compile.mock.calls[0];
    expect(opts.features).toBe("/m/coilbox-features.txt");
    expect(tileFeatures.names).toEqual(["fir", "oak"]);
  });

  it("has Lua place those of a rule that are long and turned sideways", async () => {
    await withRule();
    const long = { footprintX: 8, footprintZ: 2, blocking: true };
    m.readTypes.mockResolvedValueOnce(
      new Map([
        ["fir", long],
        ["oak", long],
      ]),
    );
    await setup();
    await waitFor(() => expect(shown().length).toBeGreaterThan(5));
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    await waitFor(() => expect(m.withLua.length).toBeGreaterThan(0));
    const all = shown() as MapFeature[];
    expect(m.withLua).toEqual(all.filter((f) => facesSideways(f.rot)));
    expect(m.written[0]).toEqual(all.filter((f) => !facesSideways(f.rot)));
  });

  /** A rule that has its trees between 10 and 40 elmos above the water. */
  const onLowLand = async () => {
    await withRule();
    const [rule] = (m.doc as MapDoc).featureRules ?? [];
    m.doc = { featureRules: [{ ...rule, heightFrom: 10, heightTo: 40 }] };
    m.land = { ...m.land, ...level(20) };
  };

  it("waits for a heightmap that it finds changed, and takes what the rules make of that", async () => {
    await onLowLand();
    await setup();
    await waitFor(() => expect(shown().length).toBeGreaterThan(5));
    await waitFor(() => expect(isOff()).toBe(false));
    const before = shown();
    m.look.mockImplementationOnce(async () => {
      setLand({ reading: true });
      return true;
    });
    fireEvent.click(compile());
    await act(async () => {});
    await act(async () => {});
    expect(m.written).toEqual([]);
    expect(m.compile).not.toHaveBeenCalled();
    // The ground is near the greatest height now, where few stand.
    act(() => setLand({ ...level(35), reading: false }));
    await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(1));
    expect(m.written).toEqual([shown()]);
    expect(shown().length).toBeLessThan(before.length);
    await waitFor(() => expect(isOff()).toBe(false));
  });

  describe("while it waits for the rules", () => {
    const cancel = () => screen.queryByRole("button", { name: /^Cancel$/ });
    /** Starts one that finds the heightmap changed. */
    const start = async () => {
      await onLowLand();
      await setup();
      await waitFor(() => expect(isOff()).toBe(false));
      m.look.mockImplementationOnce(async () => {
        setLand({ reading: true });
        return true;
      });
      fireEvent.click(compile());
      await act(async () => {});
      await act(async () => {});
      expect(cancel()).toBeTruthy();
    };
    const read = async () => {
      act(() => setLand({ reading: false }));
      await act(async () => {});
    };

    it("stops with Cancel, and can be started again", async () => {
      await start();
      await act(async () => fireEvent.click(cancel() as HTMLElement));
      expect(cancel()).toBeNull();
      await read();
      await waitFor(() => expect(isOff()).toBe(false));
      expect(m.compile).not.toHaveBeenCalled();
      expect(m.written).toEqual([]);
      fireEvent.click(compile());
      await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(1));
    });

    it("ends Test play and Publish without a failure", async () => {
      await start();
      await act(async () => fireEvent.click(cancel() as HTMLElement));
      await read();
      await waitFor(() => expect(isOff()).toBe(false));
      m.look.mockImplementationOnce(async () => {
        setLand({ reading: true });
        return true;
      });
      let ended: unknown;
      act(() => {
        void m.stages.compile().catch((e: unknown) => {
          ended = e;
        });
      });
      await waitFor(() => expect(cancel()).toBeTruthy());
      await act(async () => fireEvent.click(cancel() as HTMLElement));
      await waitFor(() => expect(ended).toBeInstanceOf(TestPlayStopped));
      expect(m.compile).not.toHaveBeenCalled();
    });

    it("stops when the page is left, and the next project is not compiling", async () => {
      await start();
      cleanup();
      await setup();
      expect(cancel()).toBeNull();
      await read();
      await waitFor(() => expect(isOff()).toBe(false));
      expect(m.compile).not.toHaveBeenCalled();
    });
  });

  describe("once the rules are there", () => {
    const cancel = () => screen.getByRole("button", { name: /^Cancel$/ });
    const stopped = async () => {
      await waitFor(() => expect(isOff()).toBe(false));
      expect(screen.getByText("Not compiled yet")).toBeTruthy();
      expect(screen.queryByText(/run was cancelled/)).toBeNull();
    };

    it("stops with Cancel while it looks for the folder, and says nothing of that", async () => {
      m.home = "/project";
      await setup();
      await waitFor(() => expect(isOff()).toBe(false));
      let answer = (_: { stamps: null[] }) => {};
      m.stamps.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      fireEvent.click(compile());
      await act(async () => {});
      fireEvent.click(cancel());
      await act(async () => answer({ stamps: [null] }));
      await stopped();
      expect(m.compile).not.toHaveBeenCalled();
    });

    it("stops with Cancel before Rust has begun", async () => {
      await withRule();
      let go = () => {};
      m.writing = new Promise((resolve) => {
        go = resolve;
      });
      await setup();
      await waitFor(() => expect(isOff()).toBe(false));
      fireEvent.click(compile());
      await act(async () => {});
      await act(async () => {});
      fireEvent.click(cancel());
      go();
      await stopped();
      expect(m.written).toHaveLength(1);
      expect(m.compile).not.toHaveBeenCalled();
    });

    it("asks Rust again where it does not know of the run yet", async () => {
      await withRule();
      let fail = (_: Error) => {};
      m.compile.mockReturnValue(
        new Promise((_, reject) => {
          fail = reject;
        }),
      );
      m.cancel
        .mockResolvedValueOnce({ cancelled: false })
        .mockImplementationOnce(async () => {
          fail(new Error("run was cancelled"));
          return { cancelled: true };
        });
      await setup();
      await waitFor(() => expect(isOff()).toBe(false));
      fireEvent.click(compile());
      await waitFor(() => expect(m.compile).toHaveBeenCalled());
      fireEvent.click(cancel());
      await stopped();
      const [{ runId }] = m.compile.mock.calls[0];
      expect(m.cancel.mock.calls).toEqual([[{ runId }], [{ runId }]]);
    });
  });

  it("does not wait for the rules with Do not write them", async () => {
    await withRule(NOT_WRITTEN);
    await setup();
    await waitFor(() => expect(isOff()).toBe(false));
    // They are never worked out.
    m.hold = new Promise(() => {});
    act(() => setLand(level(20)));
    expect(section().getByRole("status").textContent).toBe(
      "Working out the features…",
    );
    expect(isOff()).toBe(false);
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(m.written).toEqual([]);
  });

  it("warns of more features than a match can take, and goes on", async () => {
    m.doc = { features: Array.from({ length: 12_001 }, () => own) };
    await setup();
    const text = "The map has 12,001 features. A match gets slow above 12,000.";
    await waitFor(() => expect(section().getByText(text)).toBeTruthy());
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    const list = await screen.findByRole("dialog");
    expect(within(list).getByText(text)).toBeTruthy();
    fireEvent.keyDown(list, { key: "Escape" });
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    cleanup();
    m.doc = { features: Array.from({ length: 12_000 }, () => own) };
    await setup();
    await waitFor(() => expect(shown()).toHaveLength(12_000));
    expect(section().queryByText(/gets slow/)).toBeNull();
    // The author's own Lua is on the map as well.
    m.files = { ...m.files, authorsOwn: 1 };
    cleanup();
    await setup();
    await waitFor(() => expect(section().getByText(text)).toBeTruthy());
  });

  it("counts a features file only where the project's own are not written", async () => {
    m.files = { ...m.files, inFileCount: 12_001 };
    m.doc = { features: [own], ...NOT_WRITTEN };
    await setup();
    const text = /^The map has 12,001 features\./;
    await waitFor(() => expect(section().getByText(text)).toBeTruthy());
    cleanup();
    m.doc = { features: [own] };
    await setup();
    await waitFor(() => expect(shown()).toHaveLength(1));
    expect(section().queryByText(/gets slow/)).toBeNull();
  });

  it("is off while the files are looked at after coilbox gets the focus", async () => {
    await withRule();
    await setup();
    await waitFor(() => expect(isOff()).toBe(false));
    let found = (_: boolean) => {};
    m.look.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          found = resolve;
        }),
    );
    fireEvent.focus(window);
    expect(isOff()).toBe(true);
    await act(async () => found(false));
    await waitFor(() => expect(isOff()).toBe(false));
  });

  it.each(["land", "metal", "tiles", "patches"] as const)(
    "is off while the %s is read, and so is Make them mine",
    async (source) => {
      await withRule();
      const read = (reading: boolean) => {
        if (source === "land") setLand({ reading });
        else {
          m.others[source] = reading;
          setLand({});
        }
      };
      await setup();
      await waitFor(() => expect(isOff()).toBe(false));
      fireEvent.click(button(/^fir/));
      await waitFor(() =>
        expect(button("Make them mine").disabled).toBe(false),
      );
      act(() => read(true));
      expect(isOff()).toBe(true);
      expect(button("Make them mine").disabled).toBe(true);
      act(() => read(false));
      await waitFor(() => expect(isOff()).toBe(false));
    },
  );

  it("is off until the size of a project that was just opened is known", async () => {
    await withRule();
    let known = () => {};
    m.size = new Promise((resolve) => {
      known = resolve;
    });
    await setup({}, []);
    expect(isOff()).toBe(true);
    fireEvent.click(compile());
    await act(async () => {});
    expect(m.compile).not.toHaveBeenCalled();
    known();
    await waitFor(() => expect(isOff()).toBe(false));
    expect(shown().length).toBeGreaterThan(5);
  });

  it("stops without a Min height, and says why", async () => {
    await withRule();
    await setup({ minh: "" });
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    const why = "Automatic features: Needs a Min height, under Terrain.";
    expect(await screen.findByText(why)).toBeTruthy();
    expect(m.compile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Problems/ }));
    const list = await screen.findByRole("dialog");
    expect(within(list).getByText(why)).toBeTruthy();
  });

  it("stops where the rules cannot be worked out, which is a problem", async () => {
    await withRule();
    m.fail = "out of memory";
    await setup();
    const why = /could not be worked out: out of memory/;
    expect(await section().findByText(why)).toBeTruthy();
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /^Problems/ }));
    const list = await screen.findByRole("dialog");
    expect(within(list).getByText(why)).toBeTruthy();
    fireEvent.keyDown(list, { key: "Escape" });
    fireEvent.click(compile());
    await waitFor(() =>
      expect(screen.getAllByText(why).length).toBeGreaterThan(1),
    );
    expect(m.compile).not.toHaveBeenCalled();
  });

  it("counts what stands on the points of an overlay as placed", async () => {
    const kinds = [{ id: "a", name: "Oil", feature: "oak" }];
    const points = [{ x: 100, z: 200, rot: 0, kind: "a" }];
    const overlay = { key: "oil", color: "#ffffff", kinds, points };
    await withRule({ features: [own], overlays: [overlay] });
    await setup();
    await waitFor(() => expect(m.placed).toHaveLength(2));
    expect(m.placed[1]).toMatchObject({ x: 100, z: 200 });
  });

  it("keeps the rules off the starts that only mapinfo.lua has", async () => {
    await withRule();
    const near = () =>
      shown().filter(({ x, z }) => Math.hypot(x - 512, z - 512) < 256);
    await setup();
    await waitFor(() => expect(shown().length).toBeGreaterThan(5));
    expect(near()).not.toEqual([]);
    cleanup();
    m.startRows = null;
    let read = () => {};
    const hold = new Promise<void>((resolve) => {
      read = resolve;
    });
    m.info = { form: { startPositions: [null, { x: 512, z: 512 }] }, hold };
    await setup();
    // Not before the file has been read.
    expect(isOff()).toBe(true);
    await act(async () => read());
    await waitFor(() => expect(isOff()).toBe(false));
    expect(m.starts).toEqual([{ x: 512, z: 512 }]);
    expect(shown().length).toBeGreaterThan(5);
    expect(near()).toEqual([]);
    cleanup();
    // A row of the form counts before the file, and an empty one does not.
    m.info = {
      form: {
        startPositions: [
          { x: 512, z: 512 },
          { x: 900, z: 900 },
        ],
      },
    };
    m.startRows = [
      { x: "100", z: "100" },
      { x: "", z: "" },
    ];
    await setup();
    await waitFor(() =>
      expect(m.starts).toEqual([
        { x: 100, z: 100 },
        { x: 900, z: 900 },
      ]),
    );
  });

  it("waits for the starts each time mapinfo.lua is read again", async () => {
    await withRule();
    m.startRows = null;
    m.info = { form: { startPositions: [{ x: 512, z: 512 }] } };
    await setup();
    await waitFor(() => expect(isOff()).toBe(false));
    const before = shown();
    expect(before.length).toBeGreaterThan(5);
    let read = () => {};
    const hold = new Promise<void>((resolve) => {
      read = resolve;
    });
    m.info = { form: { startPositions: [{ x: 300, z: 300 }] }, hold };
    m.look.mockResolvedValueOnce(true);
    fireEvent.focus(window);
    await act(async () => {});
    await act(async () => {});
    // The files have been looked at, and the file is still being read.
    expect(isOff()).toBe(true);
    expect(shown()).toEqual(before);
    fireEvent.click(compile());
    await act(async () => {});
    expect(m.compile).not.toHaveBeenCalled();
    await act(async () => read());
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(m.starts).toEqual([{ x: 300, z: 300 }]);
    const near = ({ x, z }: MapFeature) => Math.hypot(x - 300, z - 300) < 256;
    expect(m.written.at(-1)?.length).toBeGreaterThan(5);
    expect(m.written.at(-1)?.filter((one) => near(one as MapFeature))).toEqual(
      [],
    );
  });

  it("gets what it did before in a project with no rule", async () => {
    await setup();
    await waitFor(() => expect(isOff()).toBe(false));
    expect(m.shown).toMatchObject({ docFeatures: [], ownsFeatures: false });
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(m.written).toEqual([]);
    const [{ opts, tileFeatures }] = m.compile.mock.calls[0];
    expect(opts.features).toBe("/m/own.txt");
    expect(tileFeatures.names).toEqual([]);
  });
});
