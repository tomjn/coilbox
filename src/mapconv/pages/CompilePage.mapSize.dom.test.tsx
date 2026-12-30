// @vitest-environment happy-dom
/**
 * Map size on the Compile page (issue #6656): Apply writes new files, points the form at
 * them and moves what is placed, as one step for undo.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import type { TileInfo } from "../bindings";
import { defaultGroundDetail } from "../groundDetail";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  doc: {} as Record<string, unknown>,
  draft: {} as Record<string, unknown>,
  view: {} as { texturePath?: string; worldWidth?: number },
  writes: [] as { text: string }[],
  resize: vi.fn(),
  sides: vi.fn(),
  clean: vi.fn(),
  cancel: vi.fn(),
  left: {} as Record<string, unknown>,
  leftOf: null as { folder: string } | null,
  drafts: [] as Record<string, unknown>[],
  inFile: null as unknown,
  form: null as unknown,
  outlined: false,
  featuresFile: [] as { name: string; x: number; z: number; rot: number }[],
  /** The squares of `.strokes/`, by their names. */
  strokes: new Map<string, Int32Array | Uint8Array>(),
  writeStrokes: vi.fn(),
  storage: null as { get: (key: string) => string | null } | null,
}));

const wood: TileInfo = {
  id: "wood",
  name: "wood",
  world: "Demo",
  sizeX: 512,
  sizeZ: 256,
  baseHeight: 5,
  lowest: 0,
  highest: 0,
  features: [
    { name: "tree", x: 64, z: 64, rot: 90 },
    { name: "tree", x: 448, z: 200, rot: 0 },
  ],
  source: "",
  licence: "",
};

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (_key: string, fallback: unknown) => useState(fallback),
  };
});
vi.mock("../bindings", () => ({
  mcPackageList: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: m.form }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcFileStamps: async () => ({ stamps: [] }),
  // The pictures that a new size makes have it in their names.
  mcImageInfo: async ({ path }: { path: string }) => {
    const [, width, height] = /-(\d+)x(\d+)\.png$/.exec(path) ?? [];
    return { width: Number(width ?? 1024), height: Number(height ?? 1024) };
  },
  mcInspectProject: async () => ({ images: {}, mapinfo: m.inFile }),
  mcProjectTiles: async () => ({
    sets: [{ id: "demo", set: { name: "Demo", tiles: [wood] }, damaged: {} }],
  }),
  mcListTileSets: async () => ({ sets: [] }),
  mcReadMapDoc: async () => ({ text: JSON.stringify(m.doc) }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async (write: { text: string }) => {
    m.writes.push(write);
  },
  mcCompile: async () => ({ smfPath: "/x/m.smf", outSuffix: "m" }),
  mcResizeImages: m.resize,
  mcGroundSides: m.sides,
  mcResizeLeft: async (of: { folder: string }) => {
    m.leftOf = of;
    return m.left;
  },
  mcCleanGround: m.clean,
  mcCleanStrokes: async () => ({ removed: [] }),
  mcReadStrokes: async ({
    folder: _,
    ...asked
  }: Record<string, Record<string, string>>) => {
    const all = Object.entries(asked).flatMap(([of, squares]) =>
      Object.entries(squares).map(([key, name]) => ({ of, key, name })),
    );
    return {
      file: all.map(({ name }) => name).join(" "),
      squares: all.map(({ of, key }) => ({ of, key, bytes: 16384 })),
      damaged: [],
    };
  },
  mcWriteStrokes: m.writeStrokes,
  mcCancel: m.cancel,
}));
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
    gameItems: [],
    gameName: "",
    chooseGame: () => {},
    set: null,
    unmodelled: [],
    fromFiles: [],
    types: [],
    typesLoading: false,
    source: null,
  };
  return {
    useCompileFeatures: () => ({ ...none, inFeaturesFile: m.featuresFile }),
  };
});
vi.mock("../drafts", () => ({
  useCompileDraft: () => [
    m.draft,
    (next: Record<string, unknown>) => m.drafts.push(next),
  ],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../heightSource", () => {
  const source = { path: "/m/heightmap.png", revision: "", error: null };
  return { useHeightSource: () => source, isRawHeightmap: () => false };
});
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
  compiledHeightGrid: (grid: unknown) => grid,
}));
vi.mock("../useTileGround", () => ({
  useTileGround: () => ({
    heights: null,
    settled: null,
    art: null,
    faults: [],
  }),
  useTileHeightFile: () => null,
}));
vi.mock("../useProblems", () => {
  const none = { problems: [], spotFaults: new Map() };
  return { useProblems: () => none, PROBLEMS_DELAY_MS: 0 };
});
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: { texturePath?: string; worldWidth?: number }) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/useSizeOutline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./components/useSizeOutline")>()),
  useSizeOutline: ({ outline }: { outline: unknown }) => {
    m.outlined = outline !== null;
  },
}));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => {} }));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/useGroundPreview", () => ({
  useGroundPreview: () => ({ errors: {}, foreign: [] }),
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: () => null,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    onChange,
    onInfo,
  }: {
    label: string;
    onChange?: (path: string) => void;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => {
      if (label.startsWith("Main")) onInfo?.({ width: 1024, height: 1024 });
    }, []);
    return label === "Output folder" ? (
      <button type="button" onClick={() => onChange?.("/x")}>
        Compile into another project
      </button>
    ) : (
      <button type="button" onClick={() => onChange?.(`/m/picked-${label}`)}>
        Pick {label}
      </button>
    );
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const ADVANCED = {
  ...defaultAdvanced,
  heightmap: "/m/heightmap.png",
  metalmap: "/m/metalmap.png",
  minimap: "/m/minimap.png",
  minh: "0",
  maxh: "100",
};
const DETAIL = {
  ...defaultGroundDetail,
  closeUp: "/m/grain.png",
  specular: { file: "/m/shine.png", shrink: "half" as const },
};
const NEW = { height: 40, colour: [1, 2, 3] };
const GROWN = {
  files: {
    texture: "/m/.ground/coilbox-ground-2048x1024.png",
    heightmap: "/m/.ground/coilbox-height-2048x1024.png",
    metalmap: "/m/.ground/coilbox-metal-2048x1024.png",
    specular: "/m/.ground/coilbox-specular-2048x1024.png",
  },
  width: 2048,
  height: 1024,
  minHeight: -20,
  maxHeight: 100,
};

beforeEach(() => {
  const storage = memorySettingsStorage();
  installSettingsStorage(storage);
  storage.set(
    "mapconv.projectMapinfo",
    JSON.stringify({
      "/m": { form: { maintexture: "/m/kept.png" } },
      "/x": { form: { maintexture: "/x/kept.png" } },
    }),
  );
  storage.set("mapconv.groundFiles", JSON.stringify(["/m/.ground/old.png"]));
  m.storage = storage;
  m.doc = { metalSpots: [{ x: 100, z: 200, metal: 2 }] };
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: ADVANCED,
    ground: DETAIL,
    mapinfo: { startRows: [{ x: "10", z: "20" }] },
  };
  m.left = { places: [], scripts: [], pictures: [], detail: false };
  m.sides.mockResolvedValue({ west: NEW, east: NEW, north: NEW, south: NEW });
  m.clean.mockResolvedValue({ removed: [] });
  m.resize.mockResolvedValue(GROWN);
  m.cancel.mockResolvedValue({ cancelled: true });
});
afterEach(() => {
  cleanup();
  installSettingsStorage(null);
  m.writes = [];
  m.drafts = [];
  m.view = {};
  m.inFile = null;
  m.form = null;
  m.featuresFile = [];
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  m.strokes.clear();
});

const saved = () => JSON.parse(m.writes[m.writes.length - 1].text);
const draft = () =>
  m.drafts[m.drafts.length - 1] as {
    maintexture: string;
    advanced: typeof ADVANCED;
    ground: typeof DETAIL;
    mapinfo: { startRows: unknown };
    noclampFor: string | null;
  };
const field = (name: string) =>
  screen.getByRole("spinbutton", {
    name: new RegExp(`^${name}`),
  }) as HTMLInputElement;
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const apply = () =>
  screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;

async function open() {
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Map size" }));
  await waitFor(() => expect(field("West").disabled).toBe(false));
}

async function choose(name: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

async function grow() {
  type("West", "2");
  await waitFor(() => expect(apply().disabled).toBe(false));
  fireEvent.click(apply());
}

describe("Map size", () => {
  it("draws the new size on the stage only while its fields are in view", async () => {
    await open();
    expect(m.outlined).toBe(false);
    type("West", "2");
    await waitFor(() => expect(m.outlined).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Hide the settings" }));
    expect(m.outlined).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show the settings" }));
    expect(m.outlined).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Map size" }));
    expect(m.outlined).toBe(false);
  });

  it("puts every field and place at the new size in one step, and back", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.texturePath).toBe(GROWN.files.texture));
    expect(m.resize.mock.lastCall?.[0]).toMatchObject({
      map: {
        folder: "/m",
        texture: "/m/texture.png",
        heightmap: "/m/heightmap.png",
        minHeight: 0,
        maxHeight: 100,
        noclamp: false,
      },
      change: {
        add: { west: 2, east: 0, north: 0, south: 0 },
        ground: { west: NEW },
        others: { metalmap: "/m/metalmap.png", specular: "/m/shine.png" },
      },
    });
    const isLarger = async () => {
      await waitFor(() =>
        expect(draft().maintexture).toBe(GROWN.files.texture),
      );
      expect(m.view.worldWidth).toBe(2048);
      expect(draft().advanced).toEqual({
        ...ADVANCED,
        heightmap: GROWN.files.heightmap,
        metalmap: GROWN.files.metalmap,
        minimap: "",
        minh: "-20",
        noclamp: true,
      });
      expect(draft().noclampFor).toBe(GROWN.files.heightmap);
      expect(draft().ground).toEqual({
        ...DETAIL,
        specular: { file: GROWN.files.specular, shrink: "half" },
      });
      expect(draft().mapinfo.startRows).toEqual([{ x: "1034", z: "20" }]);
      expect(saved().metalSpots).toEqual([{ x: 1124, z: 200, metal: 2 }]);
    };
    await isLarger();
    expect(field("West").value).toBe("");

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(draft().maintexture).toBe("/m/texture.png"));
    expect(m.view.worldWidth).toBe(1024);
    expect(draft().advanced).toEqual(ADVANCED);
    expect(draft().noclampFor).toBeNull();
    expect(draft().ground).toEqual(DETAIL);
    expect(draft().mapinfo.startRows).toEqual([{ x: "10", z: "20" }]);
    await waitFor(() =>
      expect(saved().metalSpots).toEqual([{ x: 100, z: 200, metal: 2 }]),
    );

    fireEvent.keyDown(window, {
      key: "z",
      ctrlKey: true,
      shiftKey: true,
    });
    await isLarger();
  });

  it("takes back a start position typed since before it takes back the size", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    fireEvent.click(screen.getByRole("button", { name: "Start positions" }));
    for (const value of ["1", "15", "1500"])
      fireEvent.change(field("Team 1 X"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Add start position" }));
    const undo = () => fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    const redo = () =>
      fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    const rows = (list: { x: string; z: string }[]) =>
      waitFor(() => expect(draft().mapinfo.startRows).toEqual(list));
    await rows([
      { x: "1500", z: "20" },
      { x: "1024", z: "512" },
    ]);
    undo();
    await rows([{ x: "1500", z: "20" }]);
    undo();
    await rows([{ x: "1034", z: "20" }]);
    expect(m.view.worldWidth).toBe(2048);
    undo();
    await rows([{ x: "10", z: "20" }]);
    expect(m.view.worldWidth).toBe(1024);
    redo();
    redo();
    await rows([{ x: "1500", z: "20" }]);
    expect(m.view.worldWidth).toBe(2048);
  });

  it("takes back files and heights chosen since before it takes back the size", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    const grown = () => ({
      ...draft().advanced,
      specular: draft().ground.specular.file,
      closeUp: draft().ground.closeUp,
    });
    for (const name of ["Terrain", "Ground detail"])
      fireEvent.click(screen.getByRole("button", { name }));
    const pick = (name: RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    pick(/^Pick Heightmap/);
    pick(/^Pick Specular/);
    pick(/^Pick Close up texture/);
    fireEvent.change(screen.getByRole("spinbutton", { name: /Max height/ }), {
      target: { value: "250" },
    });
    const heights = {
      heightmap: expect.stringContaining("picked-Heightmap"),
      // As for any other heightmap that is picked.
      noclamp: false,
    };
    const shine = expect.stringContaining("picked-Specular");
    // No size changes this one, so no undo here takes it back.
    const closeUp = expect.stringContaining("picked-Close up");
    const old = {
      heightmap: GROWN.files.heightmap,
      specular: GROWN.files.specular,
      maxh: "100",
      noclamp: true,
      closeUp,
    };
    const all = [
      old,
      { ...old, ...heights },
      { ...old, ...heights, specular: shine },
      { ...old, ...heights, specular: shine, maxh: "250" },
    ];
    const press = (shiftKey: boolean) =>
      fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey });
    const is = (step: object) =>
      waitFor(() => expect(grown()).toMatchObject(step));
    await is(all[3]);
    for (const step of all.slice(0, 3).reverse()) {
      press(false);
      await is(step);
    }
    expect(m.view.worldWidth).toBe(2048);
    press(false);
    await is({
      heightmap: "/m/heightmap.png",
      specular: "/m/shine.png",
      closeUp,
    });
    expect(m.view.worldWidth).toBe(1024);
    for (const step of all) {
      press(true);
      await is(step);
    }
  });

  it("adds no second step for the features of tiles", async () => {
    m.doc = {
      tiles: [{ id: "t1", set: "demo", tile: "wood", x: 0, z: 0, height: 5 }],
      features: wood.features.map((one, n) => ({
        ...one,
        tile: "t1",
        tileFeature: n,
      })),
    };
    await open();
    await grow();
    await waitFor(() => expect(saved().tiles[0].x).toBe(1024));
    expect(saved().features.map(({ x }: { x: number }) => x)).toEqual([
      1088, 1472,
    ]);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(saved().tiles[0].x).toBe(0));
    expect(saved().features[0].x).toBe(64);
    expect(
      screen.getByRole("button", { name: /^Undo/ }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("moves the start positions that only mapinfo.lua has", async () => {
    m.draft = { ...m.draft, mapinfo: { startRows: null } };
    m.inFile = { entries: [], teams: [{ x: 5, z: 6 }, null] };
    await open();
    await grow();
    await waitFor(() =>
      expect(draft().mapinfo.startRows).toEqual([
        { x: "1029", z: "6" },
        { x: "", z: "" },
      ]),
    );
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(draft().mapinfo.startRows).toBeNull());
  });

  it("moves the start position that mapinfo.lua has for an empty row", async () => {
    const rows = [
      { x: "10", z: "20" },
      { x: "", z: "" },
    ];
    m.draft = { ...m.draft, mapinfo: { startRows: rows } };
    m.inFile = {
      entries: [],
      teams: [
        { x: 1, z: 1 },
        { x: 5, z: 6 },
      ],
    };
    await open();
    await grow();
    await waitFor(() =>
      expect(draft().mapinfo.startRows).toEqual([
        { x: "1034", z: "20" },
        { x: "1029", z: "6" },
      ]),
    );
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(draft().mapinfo.startRows).toEqual(rows));
  });

  it("writes nothing where mapinfo.lua cannot be read", async () => {
    m.draft = { ...m.draft, mapinfo: { startRows: null } };
    await open();
    await grow();
    expect(await screen.findByText(/start positions would stay/)).toBeTruthy();
    expect(m.resize).not.toHaveBeenCalled();
  });

  it("leaves the map as it is where a source changed during the run", async () => {
    let finish = (_: unknown) => {};
    m.resize.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await open();
    await grow();
    await screen.findByText("Writing the files");
    fireEvent.click(screen.getByRole("button", { name: "Terrain" }));
    const max = screen.getByRole("spinbutton", { name: /Max height/ });
    fireEvent.change(max, { target: { value: "250" } });
    await act(async () => finish(GROWN));
    expect(await screen.findByText(/has its old size/)).toBeTruthy();
    expect(m.view.texturePath).toBe("/m/texture.png");
    expect(m.writes).toEqual([]);
  });

  it("changes nothing when it is cancelled", async () => {
    let fail = (_: unknown) => {};
    m.resize.mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await open();
    await grow();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(m.cancel).toHaveBeenCalledWith({
      runId: m.resize.mock.lastCall?.[0].runId,
    });
    await act(async () => fail(new Error("cancelled")));
    expect(apply().disabled).toBe(false);
    expect(field("West").value).toBe("2");
    expect(m.view.texturePath).toBe("/m/texture.png");
  });

  it("links the sides of a symmetry, and ends it once the link is off", async () => {
    m.doc = { ...m.doc, symmetry: "eastWest" };
    await open();
    type("West", "1");
    expect(field("East").value).toBe("1");
    expect(field("North").value).toBe("");
    fireEvent.click(screen.getByRole("switch", { name: "Keep the symmetry" }));
    type("East", "0");
    expect(field("West").value).toBe("1");
    expect(screen.getByText(/to None/)).toBeTruthy();
    expect(screen.getByText(/must each be an even number/)).toBeTruthy();
    expect(apply().disabled).toBe(true);
    await grow();
    await waitFor(() => expect(saved().symmetry).toBe("none"));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(saved().symmetry).toBe("eastWest"));
  });

  it("does not take a size that is too large or a side that is no whole number", async () => {
    await open();
    type("West", "80000");
    expect(screen.getByText(/too large to compile/)).toBeTruthy();
    expect(apply().disabled).toBe(true);
    type("West", "1.5");
    expect(screen.getByText("Type whole numbers.")).toBeTruthy();
    expect(apply().disabled).toBe(true);
    type("West", "-2");
    expect(screen.getByText(/Nothing of the map would be left/)).toBeTruthy();
    expect(apply().disabled).toBe(true);
  });

  it("says what is cut off, drops it, and brings it back", async () => {
    m.doc = {
      metalSpots: [
        { x: 100, z: 200, metal: 2 },
        { x: 700, z: 200, metal: 2 },
        { x: 100, z: 900, metal: 2 },
      ],
      symmetry: "eastWest",
    };
    const rows = [
      { x: "10", z: "20" },
      { x: "900", z: "20" },
    ];
    m.draft = { ...m.draft, mapinfo: { startRows: rows } };
    m.featuresFile = [
      { name: "tree", x: 5, z: 5, rot: 0 },
      { name: "tree", x: 905, z: 5, rot: 0 },
    ];
    m.resize.mockResolvedValue({ ...GROWN, width: 1024 });
    await open();
    fireEvent.click(screen.getByRole("switch", { name: "Keep the symmetry" }));
    type("West", "-1");
    // No new ground, so nothing to say of it.
    expect(screen.queryByRole("spinbutton", { name: /Ground height/ })).toBe(
      null,
    );
    expect(screen.getByText("2 metal spots")).toBeTruthy();
    expect(screen.getByText("1 feature")).toBeTruthy();
    expect(screen.getByText("1 start position")).toBeTruthy();
    expect(screen.getByText(/teams after it move up/)).toBeTruthy();
    expect(screen.getByText(/minimap field is emptied/)).toBeTruthy();
    expect(apply().disabled).toBe(true);
    type("East", "1");
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    await waitFor(() =>
      expect(saved().metalSpots).toEqual([{ x: 188, z: 200, metal: 2 }]),
    );
    expect(m.resize.mock.lastCall?.[0].change.add).toMatchObject({
      west: -1,
      east: 1,
    });
    await waitFor(() =>
      expect(draft().mapinfo.startRows).toEqual([{ x: "388", z: "20" }]),
    );
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(saved().metalSpots).toHaveLength(3));
    await waitFor(() => expect(draft().mapinfo.startRows).toEqual(rows));
  });

  it("cuts ground off with no ground to choose", async () => {
    m.view = {};
    m.doc = {};
    await open();
    type("West", "2");
    fireEvent.click(await screen.findByRole("button", { name: "Apply" }));
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    const read = m.sides.mock.calls.length;
    m.resize.mockResolvedValue({ ...GROWN, width: 1024 });
    await waitFor(() => expect(field("West").disabled).toBe(false));
    type("West", "-2");
    expect(apply().disabled).toBe(false);
    fireEvent.click(apply());
    await waitFor(() => expect(m.view.worldWidth).toBe(1024));
    expect(m.sides.mock.calls.length).toBe(read);
    await waitFor(() =>
      expect(draft().mapinfo.startRows).toEqual([{ x: "10", z: "20" }]),
    );
  });

  it("counts the start positions that only mapinfo.lua has", async () => {
    m.draft = { ...m.draft, mapinfo: { startRows: null } };
    m.form = { startPositions: [{ x: 5, z: 6 }, null, { x: 800, z: 6 }] };
    await open();
    type("West", "-1");
    expect(await screen.findByText("1 start position")).toBeTruthy();
  });

  it("takes the ground that the author types for each side", async () => {
    await open();
    type("West", "1");
    type("East", "1");
    fireEvent.click(
      await screen.findByRole("switch", { name: "Other ground at each side" }),
    );
    const heights = screen.getAllByRole("spinbutton", {
      name: /Ground height/,
    });
    fireEvent.change(heights[1], { target: { value: "75" } });
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    await waitFor(() => expect(m.resize).toHaveBeenCalled());
    expect(m.resize.mock.lastCall?.[0].change.ground).toMatchObject({
      west: NEW,
      east: { height: 75, colour: [1, 2, 3] },
    });
  });

  it("names what it does not move", async () => {
    m.left = {
      places: ["mapconfig/map_metal_layout.lua"],
      scripts: ["LuaGaia/Gadgets/lava.lua"],
      pictures: ["glow.dds (resources.lightEmissionTex)"],
      detail: true,
    };
    await open();
    type("West", "2");
    for (const name of [
      "mapconfig/map_metal_layout.lua",
      "LuaGaia/Gadgets/lava.lua",
      "glow.dds (resources.lightEmissionTex)",
    ])
      expect(await screen.findByText(name)).toBeTruthy();
    expect(screen.getByText(/Write ground detail after/)).toBeTruthy();
    expect(screen.getByText(/minimap field is emptied/)).toBeTruthy();
    await waitFor(() => expect(apply().disabled).toBe(false));
  });

  it("deletes old pictures once, with every name that is in use", async () => {
    await open();
    expect(m.clean).toHaveBeenCalledTimes(1);
    const { folder, named } = m.clean.mock.lastCall?.[0] ?? {};
    expect(folder).toBe("/m");
    expect(named).toEqual(
      expect.arrayContaining(["/m/kept.png", "/m/texture.png", "/m/shine.png"]),
    );
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    expect(m.clean).toHaveBeenCalledTimes(1);
  });

  it("notes the files it wrote, also where the map did not take them", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    const noted = JSON.parse(m.storage?.get("mapconv.groundFiles") ?? "[]");
    expect(noted).toEqual([
      "/m/.ground/old.png",
      ...Object.values(GROWN.files),
    ]);
  });

  it("stays in the project, with what undo needs, when the map goes to another's folder", async () => {
    await open();
    fireEvent.click(
      screen.getByRole("button", { name: "Compile into another project" }),
    );
    await waitFor(() => expect(m.clean.mock.lastCall?.[0].folder).toBe("/m"));
    await waitFor(() => expect(field("West").disabled).toBe(false));
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    const texture = "/m/.ground/coilbox-ground-3072x1024.png";
    m.resize.mockResolvedValue({ ...GROWN, files: { texture }, width: 3072 });
    await waitFor(() => expect(field("West").disabled).toBe(false));
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(3072));
    const compile = screen.getByRole("button", { name: "Compile" });
    await waitFor(() =>
      expect(compile.getAttribute("aria-disabled") ?? "false").toBe("false"),
    );
    fireEvent.click(compile);
    await screen.findByText(/^Compiled at/);
    expect(m.clean).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(m.view.texturePath).toBe(GROWN.files.texture));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(m.view.texturePath).toBe("/m/texture.png"));
  });

  it("deletes nothing for a project with no kept form", async () => {
    installSettingsStorage(memorySettingsStorage());
    await open();
    expect(m.clean).not.toHaveBeenCalled();
  });

  describe("with a copy of the map as the new ground", () => {
    const typeGap = (value: string) =>
      fireEvent.change(screen.getByRole("spinbutton", { name: /^Gap/ }), {
        target: { value },
      });

    it("adds the copy in one step, with its places and symmetry, and back", async () => {
      await open();
      await choose("New ground", "Copy of the map");
      typeGap("2");
      expect(screen.getByText(/New size: 6 by 2 units/)).toBeDefined();
      expect(
        screen.getByText("Apply sets Symmetry to Left to right."),
      ).toBeDefined();
      await waitFor(() => expect(apply().disabled).toBe(false));
      fireEvent.click(apply());
      await waitFor(() => expect(m.view.texturePath).toBe(GROWN.files.texture));
      expect(m.resize.mock.lastCall?.[0].change.copies).toEqual({
        across: { side: "east", way: "mirrored", gap: 2 },
        down: null,
      });
      expect(m.sides).not.toHaveBeenCalled();
      await waitFor(() => expect(saved().symmetry).toBe("eastWest"));
      expect(saved().metalSpots).toEqual([
        { x: 100, z: 200, metal: 2 },
        { x: 2972, z: 200, metal: 2 },
      ]);
      await waitFor(() =>
        expect(draft().mapinfo.startRows).toEqual([
          { x: "10", z: "20" },
          { x: "3062", z: "20" },
        ]),
      );
      // The panel is ready for level ground again.
      expect(field("West").value).toBe("");

      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await waitFor(() => expect(saved().symmetry).toBe("none"));
      expect(saved().metalSpots).toEqual([{ x: 100, z: 200, metal: 2 }]);
      await waitFor(() =>
        expect(draft().mapinfo.startRows).toEqual([{ x: "10", z: "20" }]),
      );
      expect(draft().maintexture).toBe("/m/texture.png");
    });

    it("gives a map that has a symmetry that of the copy", async () => {
      m.doc = { ...m.doc, symmetry: "northSouth" };
      await open();
      await choose("New ground", "Copy of the map");
      await choose("How the copy lies", "Half turn");
      fireEvent.click(apply());
      await waitFor(() => expect(m.view.texturePath).toBe(GROWN.files.texture));
      await waitFor(() => expect(saved().symmetry).toBe("centre"));
    });

    it("stays in the project when the map goes to another's folder", async () => {
      await open();
      fireEvent.click(
        screen.getByRole("button", { name: "Compile into another project" }),
      );
      await waitFor(() =>
        expect(m.leftOf).toEqual({ outDir: "/x", folder: "/m" }),
      );
      await choose("New ground", "Copy of the map");
      await waitFor(() => expect(apply().disabled).toBe(false));
      fireEvent.click(apply());
      await waitFor(() => expect(m.view.texturePath).toBe(GROWN.files.texture));
      expect(m.resize.mock.lastCall?.[0].map.folder).toBe("/m");
      expect(m.clean.mock.lastCall?.[0].folder).toBe("/m");
    });

    it("adds four parts at once, and none where no side is chosen", async () => {
      await open();
      await choose("New ground", "Copy of the map");
      const [across, down] = screen.getAllByRole("combobox", { name: "Side" });
      const pick = async (box: HTMLElement, option: string) => {
        fireEvent.click(box);
        fireEvent.click(await screen.findByRole("option", { name: option }));
      };
      await pick(across, "No copy");
      expect(apply().disabled).toBe(true);
      await pick(across, "West");
      await pick(down, "South");
      expect(screen.getByText(/New size: 4 by 4 units/)).toBeDefined();
      expect(
        screen.getByText(
          "Apply sets Symmetry to Left to right and top to bottom.",
        ),
      ).toBeDefined();
      fireEvent.click(apply());
      await waitFor(() => expect(saved().symmetry).toBe("bothMirrors"));
      expect(m.resize.mock.lastCall?.[0].change.copies).toEqual({
        across: { side: "west", way: "mirrored", gap: 0 },
        down: { side: "south", way: "mirrored", gap: 0 },
      });
      expect(saved().metalSpots).toHaveLength(4);
      await waitFor(() => expect(draft().mapinfo.startRows).toHaveLength(4));
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await waitFor(() => expect(saved().metalSpots).toHaveLength(1));
    });

    it("says that four parts are too large, and does not write them", async () => {
      await open();
      await choose("New ground", "Copy of the map");
      const tooLarge = /This map is too large to compile/;
      const memory = () => screen.queryByText(/GB of memory/)?.textContent;
      // 66 by 2 units is long and still small enough.
      typeGap("62");
      expect(memory()).toContain("33,792 by 1,024 pixels, which takes 0.1 GB");
      typeGap("60");
      expect(memory()).toBeUndefined();
      expect(screen.queryByText(tooLarge)).toBeNull();
      expect(apply().disabled).toBe(false);
      const [, down] = screen.getAllByRole("combobox", { name: "Side" });
      fireEvent.click(down);
      fireEvent.click(await screen.findByRole("option", { name: "North" }));
      const gaps = screen.getAllByRole("spinbutton", { name: /^Gap/ });
      fireEvent.change(gaps[1], { target: { value: "54" } });
      expect(memory()).toContain("32,768 by 29,696 pixels, which takes 3.9 GB");
      fireEvent.change(gaps[1], { target: { value: "60" } });
      expect(screen.getByText(/New size: 64 by 64 units/)).toBeDefined();
      expect(screen.getByText(tooLarge)).toBeDefined();
      expect(memory()).toBeUndefined();
      expect(apply().disabled).toBe(true);
    });

    it("stops at an odd gap, and says when the map stops being symmetric", async () => {
      m.doc = { ...m.doc, symmetry: "eastWest" };
      await open();
      await choose("New ground", "Copy of the map");
      await choose("How the copy lies", "Repeated as it is");
      expect(
        screen.getByText(/Apply changes Symmetry from Left to right to None/),
      ).toBeDefined();
      expect(apply().disabled).toBe(false);
      typeGap("3");
      expect(
        screen.getByText("The gap must be 0 or an even number of units."),
      ).toBeDefined();
      expect(apply().disabled).toBe(true);
    });

    it("stops past the teams that the engine reads, and warns about painted light", async () => {
      const startRows = Array.from({ length: 128 }, (_, n) => ({
        x: String(n * 4),
        z: "20",
      }));
      m.draft = { ...m.draft, mapinfo: { startRows } };
      m.left = { ...m.left, paintedLight: true };
      await open();
      await choose("New ground", "Copy of the map");
      expect(
        screen.getByText(/The map would have 256 start positions/),
      ).toBeDefined();
      expect(apply().disabled).toBe(true);
      const light = /fall the wrong way on a mirrored or turned copy/;
      await screen.findByText(light);
      await choose("How the copy lies", "Repeated as it is");
      expect(screen.queryByText(light)).toBeNull();
    });
  });
});

describe("what is sculpted", () => {
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  const square = (values: Record<number, number>) => {
    const all = new Int32Array(64 * 64);
    for (const [at, value] of Object.entries(values)) all[Number(at)] = value;
    return all;
  };
  /** One sample in the middle of the map and one on its east edge, by the names of their
   *  squares. */
  beforeEach(() => {
    m.doc = { strokes: { heights: { "1,0": A, "2,1": B }, more: 1 } };
    m.strokes.set(A, square({ 5: 100 }));
    m.strokes.set(B, square({ 64: -7 }));
    vi.stubGlobal("fetch", async (url: string) => {
      const names = decodeURIComponent(url).match(/[a-z]{64}/g) ?? [];
      const all = new Int32Array(names.length * 4096);
      names.forEach((name, n) => {
        all.set(m.strokes.get(name) ?? square({}), n * 4096);
      });
      return { arrayBuffer: async () => all.buffer };
    });
    let written = 0;
    m.writeStrokes.mockImplementation(
      async ({ heights }: { heights: Record<string, string> }) => ({
        heights: Object.fromEntries(
          Object.entries(heights).map(([key, text]) => {
            const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
            const name = "cdefgh"[written++].repeat(64);
            m.strokes.set(name, new Int32Array(bytes.buffer));
            return [key, name];
          }),
        ),
      }),
    );
  });
  /** The changed samples of the map as it was last saved, by their places. */
  const sculpted = () => {
    const { heights = {} } = saved().strokes ?? {};
    return Object.entries<string>(heights)
      .flatMap(([key, name]) => {
        const [column, row] = key.split(",").map(Number);
        return [...(m.strokes.get(name) ?? [])].flatMap((value, at) =>
          value === 0
            ? []
            : [
                `${column * 64 + (at % 64)},${row * 64 + Math.floor(at / 64)}: ${value}`,
              ],
        );
      })
      .sort();
  };

  it("moves with the ground in the same step, and back", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    await waitFor(() =>
      expect(sculpted()).toEqual(["197,0: 100", "256,65: -7"]),
    );
    // The one inside the map has its file already.
    expect(saved().strokes).toMatchObject({ heights: { "3,0": A }, more: 1 });
    expect(m.writeStrokes).toHaveBeenCalledTimes(1);
    expect(Object.keys(m.writeStrokes.mock.calls[0][0].heights)).toEqual([
      "4,1",
    ]);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(m.view.worldWidth).toBe(1024));
    await waitFor(() => expect(saved()).toMatchObject(m.doc));
  });

  it("goes with ground that is cut off", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    const texture = "/m/.ground/coilbox-ground-1024x1024.png";
    const files = { ...GROWN.files, texture };
    m.resize.mockResolvedValue({ ...GROWN, files, width: 1024 });
    await waitFor(() => expect(field("East").disabled).toBe(false));
    // All of the old map but for its west edge, with nothing on it.
    type("East", "-2");
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    await waitFor(() => expect(m.view.worldWidth).toBe(1024));
    await waitFor(() => expect(saved().strokes).toEqual({ more: 1 }));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() =>
      expect(sculpted()).toEqual(["197,0: 100", "256,65: -7"]),
    );
  });

  it("is on a copy of the map too", async () => {
    await open();
    await choose("New ground", "Copy of the map");
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    // Mirrored at sample 128, which the two share.
    await waitFor(() =>
      expect(sculpted()).toEqual(["128,65: -7", "187,0: 100", "69,0: 100"]),
    );
  });

  it("leaves the map at its old size when it cannot be written", async () => {
    m.writeStrokes.mockRejectedValue(new Error("the disk is full"));
    await open();
    await grow();
    expect(await screen.findByText("the disk is full")).toBeTruthy();
    expect(m.view.worldWidth).toBe(1024);
    expect(m.writes).toEqual([]);
  });
});

describe("what is painted", () => {
  const [A, B, C] = ["a", "b", "c"].map((letter) => letter.repeat(64));
  const SAND = {
    ...{ id: "sand", builtIn: "sand", picture: ".materials/sand.png" },
    ...{ tileSize: 512, angle: 0, detail: "shore" },
  };
  const square = (at: number, value: number) => {
    const all = new Uint8Array(128 * 128);
    all[at] = value;
    return all;
  };
  beforeEach(() => {
    m.doc = {
      materials: { list: [SAND] },
      strokes: {
        ...{ order: ["sand"], paint: { "0,0": A, "1,1": B } },
        rulesOff: { "1,0": C },
        featuresOff: { "0,1": B },
      },
    };
    m.strokes.set(A, square(3, 100));
    m.strokes.set(B, square(5, 200));
    m.strokes.set(C, square(7, 50));
    vi.stubGlobal("fetch", async (url: string) => {
      const names = decodeURIComponent(url).match(/[a-z]{64}/g) ?? [];
      const all = new Uint8Array(names.length * 16384);
      names.forEach((name, n) => {
        all.set((m.strokes.get(name) as Uint8Array) ?? [], n * 16384);
      });
      return { arrayBuffer: async () => all.buffer };
    });
    m.writeStrokes.mockReset();
    m.writeStrokes.mockRejectedValue(new Error("nothing has to be written"));
  });

  it("moves in the same step with nothing written, and does not come back once it is cut off", async () => {
    await open();
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    await waitFor(() =>
      expect(saved().strokes).toEqual({
        ...{ order: ["sand"], paint: { "2,0": A, "3,1": B } },
        rulesOff: { "3,0": C },
        featuresOff: { "2,1": B },
      }),
    );
    const texture = "/m/.ground/coilbox-ground-1024x1024.png";
    const files = { ...GROWN.files, texture };
    m.resize.mockResolvedValue({ ...GROWN, files, width: 1024 });
    await waitFor(() => expect(field("East").disabled).toBe(false));
    type("East", "-2");
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    await waitFor(() => expect(m.view.worldWidth).toBe(1024));
    await waitFor(() => expect(saved().strokes).toBeUndefined());
    // It was in the project only for the paint.
    expect(saved().materials).toBeUndefined();

    m.resize.mockResolvedValue(GROWN);
    await grow();
    await waitFor(() => expect(m.view.worldWidth).toBe(2048));
    expect(saved().strokes).toBeUndefined();

    for (const width of [1024, 2048, 1024]) {
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await waitFor(() => expect(m.view.worldWidth).toBe(width));
    }
    await waitFor(() => expect(saved()).toMatchObject(m.doc));
    expect(m.writeStrokes).not.toHaveBeenCalled();
  });

  it("is on a copy of the map too", async () => {
    m.writeStrokes.mockImplementation(
      async (asked: Record<string, Record<string, string>>) =>
        Object.fromEntries(
          ["heights", "paint", "rulesOff", "featuresOff"].map((of) => [
            of,
            Object.fromEntries(
              Object.entries(asked[of] ?? {}).map(([key, text]) => {
                const bytes = Uint8Array.from(atob(text), (c) =>
                  c.charCodeAt(0),
                );
                const at = bytes.findIndex((value) => value !== 0);
                return [key, `${of} ${at}: ${bytes[at]}`];
              }),
            ),
          ]),
        ),
    );
    await open();
    await choose("New ground", "Copy of the map");
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    // Mirrored in the middle of the new map, to the last value but as many.
    await waitFor(() =>
      expect(saved().strokes).toEqual({
        order: ["sand"],
        paint: {
          ...{ "0,0": A, "1,1": B },
          ...{ "3,0": "paint 124: 100", "2,1": "paint 122: 200" },
        },
        rulesOff: { "1,0": C, "2,0": "rulesOff 120: 50" },
        featuresOff: { "0,1": B, "3,1": "featuresOff 122: 200" },
      }),
    );
    expect(m.writeStrokes).toHaveBeenCalledTimes(1);
  });
});
