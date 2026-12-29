// @vitest-environment happy-dom
/**
 * The Paint tool on the Compile page (issue #7360): what the brush is given, what a stroke
 * does to the document, and what the 3D view, Compile and ground detail are given.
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
import { type PaintSquares, PLANE } from "../groundPaint";
import type { MapDoc, Material } from "../mapDoc";
import type { ShownMaterials } from "../materialLayers";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { PaintBrush } from "./components/usePaintBrush";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  file: null as null | object,
  add: vi.fn(),
  compile: vi.fn(),
  /** What the 3D view is given. */
  view: {} as { materials?: ShownMaterials | null; groundPaint?: PaintSquares },
  /** The files whose stamps Compile looks at. */
  stamped: [] as string[],
  read: vi.fn(),
  readStrokes: vi.fn(),
  write: vi.fn(),
  brush: null as null | PaintBrush,
  weights: vi.fn(async (_: object) => ({
    distribution: "",
    detailNormals: "",
  })),
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: m.file }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => {
    m.stamped.push(...paths);
    return { stamps: [] };
  },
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
  mcGroundWeights: m.weights,
  mcCleanStrokes: async () => ({ removed: [] }),
  mcReadStrokes: m.readStrokes,
  mcWriteStrokes: m.write,
  mcCleanPatches: async () => ({ removed: [] }),
  mcAddMaterial: m.add,
  mcCleanMaterials: async () => ({ removed: [] }),
  mcBuiltInMaterials: async () => ({
    pictures: new Proxy({}, { get: (_, kind) => `${String(kind)}.png` }),
  }),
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
  readPicture: m.read,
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

const NAMES = ["a", "b", "c", "d"].map((letter) => letter.repeat(64));
const CLAY: Material = {
  ...{ id: "clay", name: "Red clay", picture: ".materials/clay.png" },
  ...{ tileSize: 256, angle: 30, detail: "ground" },
};
const builtIn = (kind: string, detail: Material["detail"]): Material => ({
  ...{ id: kind, builtIn: kind, picture: `.materials/${kind}.png` },
  ...{ tileSize: 512, angle: 0, detail },
});
const SAND = builtIn("sand", "shore");
const ROCK = builtIn("rock", "rock");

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
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output"],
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
  fireEvent.click(screen.getByRole("button", { name: "Paint" }));
  await waitFor(() => expect(panel().getByText("Erase")).toBeTruthy());
}
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
const button = (name: string) => screen.getByRole("button", { name });
const choose = (name: string) =>
  fireEvent.click(panel().getByRole("button", { name }));
/** The document as it was last saved. */
const saved = (): MapDoc | undefined => {
  const text = m.saved.at(-1);
  return text ? JSON.parse(text) : undefined;
};
const isActive = () =>
  waitFor(() => expect(m.brush).toMatchObject({ active: true, ready: true }));
/** A stroke on the first value of the map, with what the brush has. */
const stroke = async (amount = 1) => {
  await isActive();
  await act(async () => {
    const amounts = new Float32Array(PLANE);
    amounts[0] = amount;
    m.brush?.onStroke({
      material: m.brush.material,
      amounts: new Map([["0,0", amounts]]),
    });
  });
};
/** How much of each plane the 3D view shows at that value. */
const shown = () => {
  const square = m.view.groundPaint?.get("0,0") ?? new Uint8Array();
  return Array.from(
    { length: square.length / PLANE },
    (_, n) => square[n * PLANE],
  );
};

beforeEach(() => {
  m.read.mockImplementation(async (_: string, path: string) => ({
    ...{ image: { src: path }, width: 512, height: 512 },
  }));
  m.add.mockImplementation(async ({ builtIn }: { builtIn?: string }) => ({
    ...{ picture: `.materials/${builtIn}.png`, width: 9, height: 9 },
  }));
  let count = 0;
  m.write.mockImplementation(async () => ({
    ...{ heights: {}, rulesOff: {} },
    paint: { "0,0": NAMES[count++] },
  }));
  m.readStrokes.mockImplementation(async () => ({
    file: "paint.bin",
    squares: [{ of: "paint", key: "0,0", bytes: 2 * PLANE }],
    damaged: [],
  }));
  const square = new Uint8Array(2 * PLANE);
  square.set([100]);
  square.set([50], PLANE);
  vi.stubGlobal("fetch", async () => ({
    arrayBuffer: async () => square.buffer.slice(0),
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, { doc: null, saved: [], stamped: [], brush: null });
  for (const mock of [m.add, m.compile, m.read, m.write, m.readStrokes])
    mock.mockReset();
  m.weights.mockClear();
  vi.unstubAllGlobals();
});

describe("a stroke", () => {
  it("copies its material first, shows at once, and is one step for undo", async () => {
    await setup();
    await isActive();
    // The copy is there before the stroke, and the document does not have it yet.
    expect(m.add).toHaveBeenCalledExactlyOnceWith({
      ...{ folder: "/m", builtIn: "sand", width: 1024, height: 1024 },
    });
    expect(m.saved).toEqual([]);
    expect(m.view.materials).toMatchObject({ cover: -1, planes: [0] });
    const before = m.view.materials;
    await stroke();
    expect(shown()).toEqual([255]);
    await waitFor(() =>
      expect(saved()).toMatchObject({
        materials: { list: [SAND] },
        strokes: { order: ["sand"], paint: { "0,0": NAMES[0] } },
      }),
    );
    // Nothing that the view is given of the materials changes with the first stroke.
    expect(m.view.materials).toBe(before);
    expect(m.write).toHaveBeenCalledTimes(1);
    expect(Object.keys(m.write.mock.calls[0][0])).toEqual(["folder", "paint"]);

    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.strokes).toBeUndefined());
    expect(saved()?.materials).toBeUndefined();
    expect(shown()).toEqual([]);
  });

  it("can start while its material is copied, but not once that has failed", async () => {
    let fail = (_: Error) => {};
    m.add.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    await setup();
    await waitFor(() => expect(m.add).toHaveBeenCalled());
    expect(m.brush).toMatchObject({ active: true, ready: false });
    await act(async () => fail(new Error("the disk is full")));
    expect(m.brush?.active).toBe(false);
    expect(panel().getByText(/the disk is full/)).toBeTruthy();
  });

  it("with a second material gets the next plane, and Erase has none", async () => {
    await setup();
    await stroke();
    choose("Rock");
    await waitFor(() => expect(m.brush?.material).toBe("rock"));
    await stroke(0.5);
    await waitFor(() =>
      expect(saved()?.strokes?.order).toEqual(["sand", "rock"]),
    );
    expect(shown()).toEqual([128, 127]);
    expect(m.view.materials).toMatchObject({ planes: [0, 1] });
    fireEvent.click(panel().getByRole("radio", { name: "Erase" }));
    await waitFor(() => expect(m.brush?.material).toBeNull());
    await stroke();
    await waitFor(() => expect(saved()?.strokes).toBeUndefined());
    expect(shown()).toEqual([]);
  });

  it("goes when it cannot be written, and the panel says why", async () => {
    m.write.mockRejectedValue(new Error("the disk is full"));
    await setup();
    await stroke();
    expect((await panel().findByRole("alert")).textContent).toBe(
      "the disk is full",
    );
    expect(shown()).toEqual([]);
    expect(m.saved).toEqual([]);
  });

  it("cannot be made with a material that cannot be copied", async () => {
    m.add.mockRejectedValue(new Error("the disk is full"));
    await setup();
    expect((await panel().findByRole("alert")).textContent).toBe(
      "the disk is full",
    );
    expect(m.brush?.active).toBe(false);
  });
});

describe("a map with paint", () => {
  const painted = (more: object = {}) => ({
    materials: { list: [CLAY, ROCK] },
    strokes: { order: ["clay", "rock"], paint: { "0,0": NAMES[3] } },
    ...more,
  });

  it("is on the view, with each plane's material", async () => {
    m.doc = painted({ materials: { list: [ROCK, CLAY], cover: "rock" } });
    await setup();
    await waitFor(() => expect(shown()).toEqual([100, 50]));
    await waitFor(() =>
      expect(m.view.materials).toMatchObject({
        pictures: [
          { image: { src: ROCK.picture } },
          { image: { src: CLAY.picture } },
        ],
        list: [
          { tileSize: 512, angle: 0 },
          { tileSize: 256, angle: 30 },
        ],
        ...{ cover: 0, planes: [1, 0] },
      }),
    );
    // The last one that it was painted with is in the brush.
    expect(m.brush?.material).toBe("rock");
  });

  it("asks what goes in the place of a painted material, and keeps the plane", async () => {
    m.doc = painted();
    await setup();
    fireEvent.click(screen.getByRole("button", { name: /^Materials/ }));
    const section = within(
      document.getElementById("compile-section-materials") as HTMLElement,
    );
    fireEvent.click(await section.findByRole("button", { name: "Red clay" }));
    fireEvent.click(section.getByRole("button", { name: "Remove" }));
    fireEvent.click(
      section.getByRole("combobox", { name: "Put in its place" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Sand" }));
    fireEvent.click(section.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(saved()).toMatchObject({
        materials: { list: [ROCK, SAND] },
        strokes: { order: ["sand", "rock"], paint: { "0,0": NAMES[3] } },
      }),
    );
    expect(m.write).not.toHaveBeenCalled();
    await waitFor(() => expect(shown()).toEqual([100, 50]));
  });

  it("offers only its own materials once it has as many as it can", async () => {
    const kinds = Array.from({ length: 16 }, (_, n) => ({
      ...CLAY,
      ...{ id: `clay${n}`, name: `Clay ${n}` },
    }));
    m.doc = {
      materials: { list: [...kinds, CLAY] },
      strokes: {
        order: kinds.map(({ id }) => id),
        paint: { "0,0": NAMES[3] },
      },
    };
    await setup();
    await waitFor(() => expect(panel().getByText(/16 materials/)).toBeTruthy());
    const list = within(panel().getByRole("list", { name: "Materials" }));
    expect(list.getAllByRole("button")).toHaveLength(16);
    expect(list.queryByRole("button", { name: "Red clay" })).toBeNull();
    expect(m.brush?.material).toBe("clay15");
  });

  it("is given to Compile with its materials, whose pictures are looked at", async () => {
    m.doc = painted();
    await setup();
    m.compile.mockReturnValue(new Promise(() => {}));
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    const [asked] = m.compile.mock.calls[0];
    expect(asked.materials).toBeUndefined();
    expect(asked.patches).toEqual({
      ...{ folder: "/m", patches: [], paint: undefined },
      strokes: { order: ["clay", "rock"], paint: { "0,0": NAMES[3] } },
      materials: [CLAY, { ...ROCK, name: "Rock" }],
    });
    expect(m.stamped).toContain("/m/.materials/clay.png");
  });

  it("is in the problems list where a square of it cannot be read", async () => {
    m.doc = painted();
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "paint", key: "0,0", why: "it is not there" }],
    });
    await setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    expect(
      await screen.findByText(
        "A square of the painted ground cannot be read: it is not there",
      ),
    ).toBeTruthy();
  });
});
