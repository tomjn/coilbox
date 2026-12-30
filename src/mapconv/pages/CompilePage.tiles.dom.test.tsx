// @vitest-environment happy-dom
/**
 * The Tiles tool on the Compile page (issue #6445): the empty tray and its drawer,
 * placing, moving and deleting a tile, and what is said when one cannot be used.
 *
 * The 3D view is not here. `useTileEditing` is replaced by a stand-in that keeps the
 * callbacks the page gives it, so a gesture is sent to the page as the real hook sends
 * it. The hook has a test of its own.
 */
import { i18n } from "@lingui/core";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";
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
import { messages as german } from "../../locales/de/messages.po";
import type {
  CutSeen,
  Inspection,
  InstalledSet,
  MapAppearance,
  ProjectSet,
  SeaFloor,
  TileInfo,
} from "../bindings";
import { seaPaint } from "../engineSea";
import type { MapDoc } from "../mapDoc";
import { aircraftOnly } from "../taProject";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { CutPiece, CutTool } from "./components/tileToolContext";
import type { TileEditing } from "./components/useTileEditing";
import type { LooseTile } from "./components/useTileLayer";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | string | null,
  size: { width: 1024, height: 1024 } as {
    width: number;
    height: number;
  } | null,
  saved: [] as string[],
  installed: [] as InstalledSet[],
  project: [] as ProjectSet[],
  copy: vi.fn(),
  resize: vi.fn(),
  make: vi.fn(),
  remove: vi.fn(),
  mirror: vi.fn(),
  compile: vi.fn(),
  write: vi.fn(),
  heightFile: vi.fn(async (_: { tiles: { blend: number } }) => ({
    path: "/m/coilbox-tiles-view.png",
    minHeight: 0,
    maxHeight: 1,
  })),
  /** What the output folder's mapinfo.lua says. */
  file: null as null | object,
  settings: async () => ({ settings: [] as object[] }),
  /** What the project's folder has. `seaPaint` is the sea floor that an import painted. */
  inspect: (): Promise<object> => Promise.reject(new Error("not here")),
  mapinfo: {} as object,
  viewFails: new Set<string>(),
  editing: null as null | TileEditing,
  cut: vi.fn(),
  saveCut: vi.fn(),
  forget: vi.fn(async () => ({})),
  exportSet: vi.fn(async () => ({})),
  savePath: vi.fn(),
  /** Ends a drag of Cut a tile over this area. */
  choosePiece: null as null | ((area: CutPiece["area"]) => void),
  /** The tiles drawn over the ground, by their place and the width of their view. */
  loose: [] as LooseTile[],
  view: {} as {
    minHeight: number;
    maxHeight: number;
    appearance: MapAppearance;
    seaFloor: SeaFloor | null;
    groundArt: { tiles: { x: number }[] } | null;
  },
  ranges: [] as string[],
  /** What the map's features were last read with. */
  read: { filesVersion: 0 },
}));

/** What is read of a project whose sea floor an import painted. */
const IMPORTED: Inspection = {
  images: {},
  mapinfo: { entries: [], teams: [] },
  mirroredMetal: null,
  longFeatureNames: [],
  seaPaint: { light: [1, 1, 1], tint: [30, 5, 0], cover: 0.2 },
  decompiled: false,
};

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: m.file }),
  mcReadMapinfoSettings: () => m.settings(),
  mcFileStamps: async () => ({ stamps: [] }),
  mcCompile: m.compile,
  mcWriteFeatures: async () => ({ path: "/m/features.txt" }),
  mcWriteMapinfo: m.write,
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({
    text: typeof m.doc === "string" ? m.doc : m.doc && JSON.stringify(m.doc),
  }),
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcPackageList: async () => ({ files: [], missing: [] }),
  mcListTileSets: async () => ({ sets: m.installed }),
  mcProjectTiles: async () => ({ sets: m.project }),
  mcCopyTile: m.copy,
  mcResizeImages: m.resize,
  mcGroundSides: async () => {
    const ground = { height: 40, colour: [1, 2, 3] };
    return { west: ground, east: ground, north: ground, south: ground };
  },
  mcResizeLeft: async () => ({
    ...{ places: [], scripts: [], pictures: [], detail: false },
  }),
  mcCleanGround: async () => ({ removed: [] }),
  mcMakeTaTileSets: m.make,
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({ dataUrl: null }),
  mcRemoveTileSet: m.remove,
  mcReadVentMark: async () => {
    throw new Error("no such picture");
  },
  mcCutTile: m.cut,
  mcSaveCutTile: m.saveCut,
  mcForgetCut: m.forget,
  mcExportTileSet: m.exportSet,
  mcMirrorPreview: async () => ({
    picture: "mirror.png",
    width: 1,
    height: 1,
    heights: "mirror.bin",
  }),
  mcMirrorImages: m.mirror,
  mcInspectProject: () => m.inspect(),
  mcWriteTileHeights: m.heightFile,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: m.savePath,
  open: vi.fn(),
}));
vi.mock("@/play/bindings", async (original) => ({
  ...(await original<object>()),
  playOaGameFolder: async () => ({ folder: null }),
}));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    {
      defaultCompressionType: 1,
      lastTextureDir: "",
      lastTaFolder: "/games/ta",
    },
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
    inFeaturesFile: [],
    types: [],
    readTypes: async () => new Map(),
    typesLoading: false,
    source: null,
    custom: [],
    customErrors: [],
    gameNames: [],
  };
  return {
    useCompileFeatures: (args: typeof m.read) => {
      m.read = args;
      return none;
    },
  };
});
vi.mock("../drafts", () => ({
  useCompileDraft: () => [
    m.draft,
    ({ advanced }: { advanced: { minh: string; maxh: string } }) => {
      m.ranges.push(`${advanced.minh},${advanced.maxh}`);
    },
  ],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
// Ground of 100 elmos in the middle of its range.
vi.mock("../sourceHeights", async (original) => {
  const read = {
    heights: null,
    error: null,
    words: new Uint16Array(129 * 129).fill(32768),
  };
  return { ...(await original<object>()), useSourceHeights: () => read };
});
// A level tile, but for the one called hill.
vi.mock("../tilePictures", async (original) => ({
  ...(await original<object>()),
  tilePicture: async () => "data:,",
  cutPicture: async () => "data:,",
  tileView: async ({ tile }: { tile: TileInfo }) => {
    if (m.viewFails.has(tile.id)) throw new Error("the picture is cut short");
    const columns = tile.sizeX / 8 + 1;
    const words = new Uint16Array(columns * (tile.sizeZ / 8 + 1));
    if (tile.id === "hill") words[0] = 65535;
    const { lowest, highest } = tile;
    return { image: {}, relief: { words, columns, lowest, highest } };
  },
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
vi.mock("./components/useTileEditing", () => ({
  useTileEditing: (opts: TileEditing) => {
    m.editing = opts;
  },
}));
// The hook has a test of its own.
vi.mock("./components/useTileCut", async () => {
  const { useState } = await import("react");
  const outline: never[] = [];
  return {
    useTileCut: ({
      mapNow,
      refresh,
    }: {
      mapNow: (() => CutPiece["map"]) | null;
      refresh: () => Promise<void>;
    }) => {
      const [piece, setPiece] = useState<CutPiece | null>(null);
      const [last, setLast] = useState<CutTool["last"]>(null);
      m.choosePiece = mapNow && ((area) => setPiece({ area, map: mapNow() }));
      const cut: CutTool = {
        can: mapNow !== null,
        on: false,
        setOn: () => {},
        piece,
        close: () => setPiece(null),
        saved: async (set) => {
          await refresh();
          setLast({ set });
          setPiece(null);
        },
        last,
      };
      return { cut, outline };
    },
  };
});
vi.mock("./components/useTileLayer", () => ({
  useTileLayer: () => ({
    loose: (tiles: LooseTile[]) => {
      m.loose = tiles;
    },
  }),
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
      value,
      onInfo,
    }: {
      label: string;
      value: string;
      onInfo?: (info: { width: number; height: number }) => void;
    }) => {
      useEffect(() => {
        if (m.size) onInfo?.(m.size);
      }, []);
      return <input aria-label={label} value={value} readOnly />;
    },
  };
});

const info = (id: string, sizeX = 256, rest: Partial<TileInfo> = {}) => ({
  id,
  name: `${id}-01`,
  world: "Demo",
  sizeX,
  sizeZ: 256,
  baseHeight: 10,
  lowest: 0,
  highest: 20,
  features: [],
  source: "Hills of Ice, sections/a.sct",
  licence: "",
  ...rest,
});
const TREE = { name: "tree", x: 44, z: 8, rot: 0 };
const flat = info("flat");
const hill = info("hill", 512);
const DEMO: InstalledSet = {
  id: "demo",
  set: { id: "demo", name: "Demo", tiles: [flat, hill] },
};
const own = (...tiles: TileInfo[]): ProjectSet => ({
  id: "demo",
  set: { id: "demo", name: "Demo", tiles },
  damaged: {},
});
const placed = (id: string, tile: string, x: number) => ({
  id,
  set: "demo",
  tile,
  x,
  z: 0,
  height: 10,
});

// The problems list waits for the ground and then for itself, 400 ms each, and a busy
// machine takes seconds over that.
configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

async function setup(open = true) {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      minh: "0",
      maxh: "100",
    },
    mapinfo: { startRows: [], ...m.mapinfo },
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  if (!open) return;
  fireEvent.click(screen.getByRole("button", { name: "Tiles" }));
  await waitFor(() => expect(m.editing?.active).toBe(true));
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
/** What the page last saved of the document. */
const saved = () => {
  const text = m.saved.at(-1);
  return text ? (JSON.parse(text) as MapDoc) : null;
};
const savedTiles = () => saved()?.tiles?.map(({ tile, x, z }) => [tile, x, z]);
const pick = async (name: string) =>
  fireEvent.click(await panel().findByRole("button", { name: RegExp(name) }));
/** Escape, with a tile in hand. */
const putDown = () => gesture((editing) => void editing.onEscape());
/** The tool's gestures, once the chosen tile has been loaded. */
const gesture = (run: (editing: TileEditing) => void) =>
  act(async () => run(m.editing as TileEditing));
const placeAt = async (x: number, z: number) => {
  await waitFor(() => expect(m.editing?.placing).toBe(true));
  // The picture that follows the pointer is loaded a moment after the choice.
  await act(async () => {});
  await gesture((editing) => editing.onPlace({ x, z }));
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, {
    doc: null,
    size: { width: 1024, height: 1024 },
    saved: [],
    installed: [],
    project: [],
    editing: null,
    loose: [],
    ranges: [],
    file: null,
    settings: async () => ({ settings: [] }),
    inspect: () => Promise.reject(new Error("not here")),
    mapinfo: {},
  });
  m.viewFails.clear();
  m.copy.mockReset();
  m.resize.mockReset();
  m.make.mockReset();
  m.remove.mockReset();
  m.cut.mockReset();
  m.saveCut.mockReset();
  m.forget.mockClear();
  m.exportSet.mockClear();
  m.savePath.mockReset();
  m.mirror.mockReset();
  m.compile.mockReset();
  m.write.mockReset();
  vi.unstubAllGlobals();
});

describe("the empty tray", () => {
  it("opens the drawer that makes tiles, with the game's folder filled in", async () => {
    await setup();
    m.make.mockResolvedValue({
      exists: [],
      sets: [{ id: "demo", name: "Demo" }],
      leftOut: [{ path: "a/b.sct", reason: "It has no ground." }],
    });
    fireEvent.click(
      await panel().findByRole("button", {
        name: "Make tiles from Total Annihilation",
      }),
    );
    const drawer = within(await screen.findByRole("dialog"));
    expect(
      drawer.getByRole<HTMLInputElement>("textbox", { name: "Game folder" })
        .value,
    ).toBe("/games/ta");
    m.installed = [DEMO];
    fireEvent.click(drawer.getByRole("button", { name: "Make tiles" }));
    expect(await drawer.findByText("Made Demo")).toBeTruthy();
    expect(m.make.mock.lastCall?.[0]).toMatchObject({
      source: "/games/ta",
      replace: false,
    });
    expect(drawer.getByText("1 section was left out")).toBeTruthy();
    expect(drawer.getByText("It has no ground.")).toBeTruthy();
    // The tray has the set as soon as it is made.
    fireEvent.click(drawer.getAllByRole("button", { name: "Close" })[0]);
    expect(
      await panel().findByRole("button", { name: /flat-01/ }),
    ).toBeTruthy();
  });

  it("asks before sets are replaced, and says where they came from when that differs", async () => {
    m.installed = [
      DEMO,
      {
        id: "ice",
        set: {
          id: "ice",
          name: "Ice",
          tiles: [info("a", 256, { source: "Game, b" })],
        },
      },
    ];
    m.make.mockResolvedValueOnce({
      exists: [
        { id: "demo", name: "Demo" },
        { id: "ice", name: "Ice" },
      ],
      sets: [],
      leftOut: [],
    });
    await setup();
    fireEvent.click(await panel().findByRole("button", { name: /options/ }));
    fireEvent.click(button("Make tiles from Total Annihilation"));
    fireEvent.click(await screen.findByRole("button", { name: "Make tiles" }));
    expect(
      await screen.findByText(
        "Replace these tile sets? Maps that use them keep their own copies.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Demo, from Hills of Ice")).toBeTruthy();
    expect(m.make).toHaveBeenCalledTimes(1);
    m.make.mockResolvedValue({ exists: [], sets: [], leftOut: [] });
    fireEvent.click(button("Replace"));
    await waitFor(() => expect(m.make).toHaveBeenCalledTimes(2));
    expect(m.make.mock.lastCall?.[0]).toMatchObject({ replace: true });
  });
});

describe("the tray", () => {
  it("is searched by name and filtered by size", async () => {
    m.installed = [DEMO];
    await setup();
    const tiles = () =>
      panel()
        .queryAllByRole("listitem")
        .map((li) => li.textContent);
    await waitFor(() => expect(tiles()).toEqual(["flat-01", "hill-01"]));
    const search = panel().getByRole("textbox", { name: "Search tiles" });
    fireEvent.change(search, { target: { value: "HILL" } });
    expect(tiles()).toEqual(["hill-01"]);
    fireEvent.change(search, { target: { value: "lake" } });
    expect(panel().getByText("No tiles match.")).toBeTruthy();
    // Hiding the settings loses nothing in them.
    fireEvent.click(button("Hide the settings"));
    expect(screen.queryByRole("textbox", { name: "Search tiles" })).toBeNull();
    fireEvent.click(button("Show the settings"));
    expect(
      panel().getByRole<HTMLInputElement>("textbox", { name: "Search tiles" })
        .value,
    ).toBe("lake");
  });

  it("shows and finds coilbox's own tiles by German names, and stores the same", async () => {
    // Only these, so the rest of the page can be found by its English words.
    const ids = [
      generateMessageId("Level ground"),
      generateMessageId("Cliff, straight"),
      generateMessageId("Temperate", "tile set"),
    ];
    i18n.loadAndActivate({
      locale: "de",
      messages: Object.fromEntries(ids.map((id) => [id, german[id]])),
    });
    try {
      const level = info("level-1", 256, { name: "Level ground 1" });
      const cliff = info("cliff-1", 512, { name: "Cliff, straight 1" });
      const set = {
        id: "coilbox-temperate",
        name: "Temperate",
        tiles: [level, cliff],
      };
      // A project from before the names were translated.
      const old = { ...placed("t1", "level-1", 0), set: set.id };
      m.doc = { version: 1, metalSpots: [], tiles: [old] };
      m.installed = [{ id: set.id, bundled: true, set }];
      m.project = [{ id: set.id, set, damaged: {} }];
      m.copy.mockResolvedValue({ tile: cliff, markPictures: {} });
      await setup();
      const names = () =>
        panel()
          .queryAllByRole("listitem")
          .map((li) => li.textContent);
      await waitFor(() =>
        expect(names()).toEqual(["Ebener Boden 1", "Klippe, gerade 1"]),
      );
      expect(
        panel().getByRole("combobox", { name: "Tile set" }).textContent,
      ).toBe("Gemäßigt");
      fireEvent.change(panel().getByRole("textbox", { name: "Search tiles" }), {
        target: { value: "klippe" },
      });
      expect(names()).toEqual(["Klippe, gerade 1"]);

      await pick("Klippe, gerade 1");
      await placeAt(768, 128);
      await waitFor(() =>
        expect(savedTiles()).toEqual([
          ["level-1", 0, 0],
          ["cliff-1", 512, 0],
        ]),
      );
      expect(saved()?.tiles?.[0]).toEqual(old);
      expect(m.saved.join()).not.toMatch(/Klippe|Ebener/);
      expect(JSON.stringify(m.copy.mock.calls)).not.toMatch(/Klippe/);
      await putDown();
      await gesture((e) => e.onSelect(["t1"]));
      expect(await panel().findByText("Ebener Boden 1")).toBeTruthy();
    } finally {
      i18n.loadAndActivate({ locale: "en", messages: {} });
    }
  });

  it("asks before a set is removed", async () => {
    m.installed = [DEMO];
    await setup();
    fireEvent.click(await panel().findByRole("button", { name: /options/ }));
    fireEvent.click(button("Remove Demo"));
    expect(m.remove).not.toHaveBeenCalled();
    // It asks in the menu's place.
    expect(screen.queryByRole("button", { name: "Remove Demo" })).toBeNull();
    expect(document.activeElement).toBe(button("Cancel"));
    m.installed = [];
    fireEvent.click(await screen.findByRole("button", { name: "Remove set" }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith({ id: "demo" }));
    expect(
      await panel().findByRole("button", { name: "Add tile set" }),
    ).toBeTruthy();
  });

  it("opens on the author's own sets, and offers no removal of the one that ships", async () => {
    const theirs = info("grass", 512, { name: "Grass" });
    const set = { id: "coilbox-temperate", name: "Temperate", tiles: [theirs] };
    m.installed = [DEMO, { id: set.id, bundled: true, set }];
    await setup();
    expect(await panel().findByText("flat-01")).toBeTruthy();
    cleanup();

    m.installed = [{ id: set.id, bundled: true, set }];
    await setup();
    expect(await panel().findByText("Grass")).toBeTruthy();
    fireEvent.click(await panel().findByRole("button", { name: /options/ }));
    expect(button("Save set as a zip")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("says why a set cannot be read", async () => {
    m.installed = [{ id: "demo", error: "tileset.json is not valid." }];
    await setup();
    expect(await panel().findByText("tileset.json is not valid.")).toBeTruthy();
  });
});

describe("cutting a tile", () => {
  const ROAD = {
    ...{ id: "p", name: "Road", picture: ".patches/road.png", x: 300, z: 300 },
    ...{ sizeX: 128, sizeZ: 64, angle: 0, blend: 0 },
  };
  const AREA = { x: 128, z: 256, sizeX: 512, sizeZ: 256 };
  const SEEN: CutSeen = {
    picture: "a.png",
    heights: "a.bin",
    columns: 65,
    rows: 33,
    baseHeight: 12.3456,
    lowest: -12.3456,
    highest: 87.6544,
    edges: 23.4,
    sea: false,
    tileSea: null,
    world: null,
    paintedLight: false,
    holes: false,
    features: 0,
    leftOut: 0,
  };
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: label }), {
      target: { value },
    });
  const start = async (seen: Partial<CutSeen> = {}) => {
    m.cut.mockResolvedValue({ ...SEEN, ...seen });
    await setup();
    await waitFor(() => expect(m.choosePiece).not.toBeNull());
    act(() => m.choosePiece?.(AREA));
    const drawer = within(await screen.findByRole("dialog"));
    await drawer.findByText(/^Edges/);
    await drawer.findByRole("img", { name: "The piece in 3D" });
    return drawer;
  };

  it("makes a new set, shows it in the tray and changes nothing on the map", async () => {
    m.mapinfo = { name: "Green Hills", author: "Ann" };
    m.doc = {
      version: 1,
      features: [{ ...TREE, x: 200, z: 300 }],
      groundMarks: [
        { picture: "scar", x: 9, z: 8 },
        { picture: "lost", x: 1, z: 1 },
      ],
      markPictures: { scar: ".marks/scar.png" },
      patches: [ROAD],
    };
    const drawer = await start({ features: 1, leftOut: 12 });
    expect(m.cut.mock.lastCall?.[0]).toMatchObject({
      cut: {
        folder: "/m",
        outDir: "/m",
        area: AREA,
        opts: { maintexture: "/m/texture.png", minh: 0, maxh: 100 },
        matched: false,
        marks: [{ picture: ".marks/scar.png", x: 9, z: 8 }],
        features: [{ name: "tree", x: 200, z: 300 }],
        patches: [ROAD],
      },
      shape: { base: null, level: 0 },
    });
    expect(drawer.getByText("Edges differ by up to 23 elmos")).toBeTruthy();
    expect(
      drawer.getByText("12 features cannot be copied, and are left out"),
    ).toBeTruthy();
    // There is no sea in it.
    expect(drawer.queryByRole("combobox", { name: "Sea" })).toBeNull();
    const save = button("Save tile");
    expect(save.disabled).toBe(true);
    type("Name", "Hill");
    type("Name of the new set", "My tiles");
    expect(save.disabled).toBe(true);
    type("World", "Lush");
    expect(save.disabled).toBe(false);

    const made = info("hill", 512);
    const mine = { id: "my-tiles", name: "My tiles", tiles: [made] };
    m.saveCut.mockResolvedValue({ set: "my-tiles", tile: made });
    m.installed = [DEMO, { id: "my-tiles", set: mine }];
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.saveCut.mock.lastCall?.[0].wanted).toEqual({
      newSet: "My tiles",
      name: "Hill",
      world: "Lush",
      paintedLight: false,
      features: true,
      source: "Cut from Green Hills by Ann",
    });
    const shown = panel().getByRole("combobox", { name: "Tile set" });
    expect(shown.textContent).toBe("My tiles");
    expect(panel().getByRole("button", { name: /hill-01/ })).toBeTruthy();
    expect(m.saved).toEqual([]);
    await waitFor(() => expect(m.forget).toHaveBeenCalledOnce());
  });

  it("has the sea and the light of the piece, for the author to change", async () => {
    m.mapinfo = { waterDamage: "30" };
    const drawer = await start({
      sea: true,
      paintedLight: true,
      world: "Acid",
    });
    const sea = drawer.getByRole("combobox", { name: "Sea" });
    expect(sea.textContent).toBe("Acid");
    type("Name", "Pool");
    type("Name of the new set", "Pools");
    m.saveCut.mockRejectedValueOnce(new Error("The disk is full."));
    fireEvent.click(button("Save tile"));
    // What was typed is still there to try again with.
    expect(await drawer.findByText("The disk is full.")).toBeTruthy();
    expect(m.saveCut.mock.lastCall?.[0].wanted).toMatchObject({
      sea: "acid",
      world: "Acid",
      paintedLight: true,
      damage: 30,
    });
    const name = drawer.getByRole<HTMLInputElement>("textbox", {
      name: "Name",
    });
    expect(name.value).toBe("Pool");
    expect(button("Save tile").disabled).toBe(false);
  });

  it("cuts the ground as it is for a tile with no sea", async () => {
    const drawer = await start({ sea: true, world: "Lush" });
    const sea = () => drawer.getByRole("combobox", { name: "Sea" });
    const sent = () => m.cut.mock.lastCall?.[0].cut.noSea;
    const pick = async (name: string) => {
      fireEvent.keyDown(sea(), { key: "Enter" });
      fireEvent.click(await screen.findByRole("option", { name }));
    };
    expect(sea().textContent).toBe("Water");
    expect(sent()).toBe(false);
    await pick("None");
    await waitFor(() => expect(sent()).toBe(true));
    expect(sea().textContent).toBe("None");

    type("Name", "Bay");
    type("Name of the new set", "Bays");
    m.saveCut.mockRejectedValue(new Error("The disk is full."));
    await waitFor(() => expect(button("Save tile").disabled).toBe(false));
    fireEvent.click(button("Save tile"));
    await drawer.findByText("The disk is full.");
    const none = m.saveCut.mock.lastCall?.[0];
    expect(none?.cut.noSea).toBe(true);
    expect(none?.wanted.sea).toBeUndefined();

    await pick("Lava");
    await waitFor(() => expect(sent()).toBe(false));
    await waitFor(() => expect(button("Save tile").disabled).toBe(false));
    fireEvent.click(button("Save tile"));
    await waitFor(() => expect(m.saveCut).toHaveBeenCalledTimes(2));
    expect(m.saveCut.mock.lastCall?.[0].wanted.sea).toBe("lava");
  });

  it("cuts again for another base and for level edges", async () => {
    const drawer = await start();
    const base = drawer.getByRole<HTMLInputElement>("textbox", {
      name: "Base height",
    });
    expect(base.value).toBe("12.35");
    fireEvent.change(base, { target: { value: "20" } });
    fireEvent.blur(base);
    const shape = () => m.cut.mock.lastCall?.[0].shape;
    await waitFor(() => expect(shape()).toEqual({ base: 20, level: 0 }));
    m.cut.mockResolvedValue({ ...SEEN, edges: 0 });
    fireEvent.click(drawer.getByRole("switch", { name: "Level the edges" }));
    await waitFor(() => expect(shape()).toEqual({ base: 20, level: 32 }));
    expect(await drawer.findByText("Edges level")).toBeTruthy();
    const slider = drawer.getByRole("slider", { name: "Width to level" });
    // Half of the shorter side.
    expect(slider.getAttribute("aria-valuemax")).toBe("128");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    await waitFor(() => expect(shape()).toEqual({ base: 20, level: 48 }));
  });

  it("says why a map cannot be cut, and saves nothing", async () => {
    m.cut.mockRejectedValue(new Error("could not read /m/texture.png"));
    await setup();
    await waitFor(() => expect(m.choosePiece).not.toBeNull());
    act(() => m.choosePiece?.(AREA));
    const drawer = within(await screen.findByRole("dialog"));
    expect(
      await drawer.findByText("could not read /m/texture.png"),
    ).toBeTruthy();
    type("Name", "Hill");
    type("World", "Lush");
    type("Name of the new set", "Mine");
    expect(button("Save tile").disabled).toBe(true);
  });

  it("saves the author's own set as a zip", async () => {
    m.installed = [DEMO];
    await setup();
    m.savePath.mockResolvedValue("/out/demo.zip");
    fireEvent.click(await panel().findByRole("button", { name: /options/ }));
    fireEvent.click(button("Save set as a zip"));
    await waitFor(() =>
      expect(m.exportSet).toHaveBeenCalledWith({
        id: "demo",
        path: "/out/demo.zip",
      }),
    );
  });

  it("does not offer that for a set that the tile maker made", async () => {
    const theirs = { id: "ta-lush", name: "Lush", tiles: [flat] };
    m.installed = [{ id: "ta-lush", set: theirs }];
    await setup();
    fireEvent.click(await panel().findByRole("button", { name: /options/ }));
    expect(button("Remove Lush")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /as a zip/ })).toBeNull();
  });
});

describe("a tile", () => {
  it("is copied into the project and placed, moved and deleted, each one step", async () => {
    m.installed = [DEMO];
    // The project had another tile of that name.
    const copy = { ...flat, id: "flat-2" };
    m.copy.mockResolvedValue({ set: "demo", tile: copy, markPictures: {} });
    await setup();
    await pick("flat");
    await placeAt(300, 300);
    expect(m.copy).toHaveBeenCalledWith({
      set: "demo",
      tile: "flat",
      folder: "/m",
    });
    await waitFor(() => expect(savedTiles()).toEqual([["flat-2", 128, 128]]));
    // The copy is known now, so another does not wait for the disk.
    await placeAt(700, 300);
    expect(m.copy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(savedTiles()).toHaveLength(2));

    // Once the tile is put down, the one it placed last is selected.
    expect(panel().queryByRole("textbox", { name: "X" })).toBeNull();
    await putDown();
    const field = panel().getByRole("textbox", { name: "X" });
    fireEvent.change(field, { target: { value: "130" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(savedTiles()?.[1]).toEqual(["flat-2", 128, 128]),
    );
    await gesture((e) => e.onMove({ x: 100, z: -9999 }, e.selected));
    await waitFor(() =>
      expect(savedTiles()?.[1]).toEqual(["flat-2", 256, -128]),
    );

    fireEvent.click(panel().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(savedTiles()).toHaveLength(1));
    fireEvent.click(button("Undo"));
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(savedTiles()?.[1]).toEqual(["flat-2", 128, 128]),
    );
  });

  it("has the features it brought read at once, and named for Compile once each", async () => {
    m.installed = [DEMO];
    // The copy has the names that its features have in the project.
    const oak = { ...TREE, name: "oak_1f3a9c02" };
    const tile = { ...flat, features: [oak, { ...oak, x: 60 }, TREE] };
    m.copy.mockResolvedValue({ set: "demo", tile, markPictures: {} });
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await setup();
    const before = m.read.filesVersion;
    await pick("flat");
    await placeAt(300, 300);
    await waitFor(() => expect(savedTiles()).toHaveLength(1));
    expect(m.read.filesVersion).toBeGreaterThan(before);
    const named = async (names: string[]) => {
      await waitFor(() =>
        expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
      );
      m.compile.mockClear();
      fireEvent.click(button("Compile"));
      await waitFor(() => expect(m.compile).toHaveBeenCalled());
      const { tileFeatures } = m.compile.mock.lastCall?.[0] ?? {};
      expect(tileFeatures).toEqual({ folder: "/m", names });
    };
    await named(["oak_1f3a9c02", "tree"]);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedTiles() ?? []).toEqual([]));
    await named([]);
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(savedTiles()).toHaveLength(1));
    await named(["oak_1f3a9c02", "tree"]);
  });

  it("is not placed when it cannot be copied, and the panel says why", async () => {
    m.installed = [DEMO];
    m.copy.mockRejectedValue(new Error("The disk is full."));
    await setup();
    await pick("flat");
    fireEvent.click(button("Hide the settings"));
    await placeAt(300, 300);
    expect(await panel().findByText("The disk is full.")).toBeTruthy();
    // It is said in the settings, so they are shown again.
    expect(button("Hide the settings")).toBeTruthy();
    expect(m.editing?.tiles).toEqual([]);
  });

  it("fills the map only when its edges are level", async () => {
    m.project = [own(flat, hill)];
    await setup();
    const fill = () => button("Fill the map");
    await pick("hill");
    await act(async () => {});
    expect(fill().disabled).toBe(true);
    await pick("flat");
    await waitFor(() => expect(fill().disabled).toBe(false));
    fireEvent.click(fill());
    await waitFor(() => expect(savedTiles()).toHaveLength(16));
    expect(m.copy).not.toHaveBeenCalled();
  });
});

describe("filling the map with tiles that stand for each other", () => {
  const level = ["a", "b", "c"].map((id) => info(id, 256, { group: "level" }));
  const set = { id: "demo", name: "Demo", tiles: [...level, flat] };
  const fill = async () => {
    await waitFor(() => expect(button("Fill the map").disabled).toBe(false));
    fireEvent.click(button("Fill the map"));
  };
  const used = () => new Set(savedTiles()?.map(([tile]) => tile));

  it("copies all of them first, and is one step", async () => {
    m.installed = [{ id: "demo", set }];
    m.copy.mockImplementation(async ({ tile }: { tile: string }) => ({
      set: "demo",
      tile: level.find(({ id }) => id === tile),
      markPictures: {},
    }));
    await setup();
    await pick("b-01");
    await fill();
    await waitFor(() => expect(savedTiles()).toHaveLength(16));
    expect(m.copy.mock.calls.map(([{ tile }]) => tile)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(used()).toEqual(new Set(["a", "b", "c"]));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedTiles() ?? []).toEqual([]));
  });

  it("changes nothing when one of them cannot be copied", async () => {
    m.installed = [{ id: "demo", set }];
    m.copy
      .mockResolvedValueOnce({ set: "demo", tile: level[0], markPictures: {} })
      .mockRejectedValue(new Error("The disk is full."));
    await setup();
    await pick("b-01");
    await fill();
    expect(await panel().findByText("The disk is full.")).toBeTruthy();
    expect(m.copy).toHaveBeenCalledTimes(2);
    expect(m.editing?.tiles).toEqual([]);
  });

  it("uses those that the project has, for one chosen from the project", async () => {
    m.project = [own(level[0], level[2], flat)];
    await setup();
    await pick("a-01");
    await fill();
    await waitFor(() => expect(savedTiles()).toHaveLength(16));
    expect(used()).toEqual(new Set(["a", "c"]));
    expect(m.copy).not.toHaveBeenCalled();
  });
});

describe("what is in hand and what is selected", () => {
  const X = { name: "X" };
  const part = (name: string) => panel().queryByRole("group", { name });
  const inHand = () => part("Turn the next tile");
  const isSelected = () => part("Turn the selected tiles");
  const ways = () => saved()?.tiles?.map(({ turn = 0 }) => turn);

  it("has one row of buttons, for the tile in hand until it is put down", async () => {
    m.project = [own(flat, hill)];
    await setup();
    expect([inHand(), isSelected()]).toEqual([null, null]);
    await pick("flat");
    await placeAt(128, 128);
    await waitFor(() => expect(savedTiles()).toHaveLength(1));
    expect(inHand()).toBeTruthy();
    expect(isSelected()).toBeNull();
    expect(m.editing?.selected.size).toBe(0);
    // It turns the next one, and not the one that lies there.
    fireEvent.click(panel().getByRole("button", { name: "Turn clockwise" }));
    await placeAt(640, 128);
    await waitFor(() => expect(ways()).toEqual([0, 1]));

    fireEvent.click(panel().getByRole("button", { name: "Put down" }));
    expect(inHand()).toBeNull();
    expect([...(m.editing?.selected ?? [])]).toEqual(["t2"]);
    fireEvent.click(panel().getByRole("button", { name: "Turn clockwise" }));
    await waitFor(() => expect(ways()).toEqual([0, 2]));
    // The key does the same.
    await gesture((e) => e.onTurn({ turn: 1, mirror: false }));
    await waitFor(() => expect(ways()).toEqual([0, 3]));

    // Another tile from the list drops the selection.
    await pick("hill");
    expect(isSelected()).toBeNull();
    expect(panel().getByText("512 × 256")).toBeTruthy();
    await gesture((e) => e.onSelect(["t1"]));
    expect(inHand()).toBeNull();
    expect(panel().getByRole("textbox", X)).toBeTruthy();
    fireEvent.click(panel().getByRole("button", { name: "Clear selection" }));
    expect(isSelected()).toBeNull();
  });

  it("keeps a tile in hand after Fill the map, which selects nothing", async () => {
    m.project = [own(flat)];
    await setup();
    await pick("flat");
    await waitFor(() => expect(button("Fill the map").disabled).toBe(false));
    fireEvent.click(button("Fill the map"));
    await waitFor(() => expect(savedTiles()).toHaveLength(16));
    expect(m.editing?.placing).toBe(true);
    await putDown();
    expect(isSelected()).toBeNull();
  });

  it("turns, moves and deletes several with their copies, each one step", async () => {
    m.project = [own(flat)];
    m.doc = {
      symmetry: "eastWest",
      tiles: [
        placed("t1", "flat", 0),
        placed("t2", "flat", 256),
        { ...placed("t3", "flat", 768), mirror: true },
        { ...placed("t4", "flat", 512), mirror: true },
      ],
    };
    await setup();
    await gesture((e) => e.onSelect(["t1", "t2"]));
    expect(panel().getByText("2 tiles selected")).toBeTruthy();
    const xs = () => saved()?.tiles?.map(({ x }) => x);
    await gesture((e) => e.onMove({ x: -128, z: 0 }, e.selected));
    await waitFor(() => expect(xs()).toEqual([-128, 128, 896, 640]));
    fireEvent.click(panel().getByRole("button", { name: "Turn clockwise" }));
    await waitFor(() => expect(ways()).toEqual([1, 1, 3, 3]));
    fireEvent.click(panel().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(savedTiles()).toEqual([]));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(ways()).toEqual([1, 1, 3, 3]));
    fireEvent.click(button("Undo"));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(xs()).toEqual([0, 256, 768, 512]));
    expect(button("Undo").disabled).toBe(true);
  });

  it("gives the panel the focus when the button that has it goes", async () => {
    m.project = [own(flat)];
    m.doc = {
      tiles: [
        placed("t1", "flat", 0),
        placed("t2", "flat", 256),
        placed("t3", "flat", 512),
      ],
    };
    await setup();
    const press = async (name: string) => {
      const found = panel().getByRole("button", { name });
      found.focus();
      fireEvent.click(found);
      await waitFor(() => expect(found.isConnected).toBe(false));
      expect(document.activeElement?.id).toBe("compile-tool");
    };
    await pick("flat");
    await press("Put down");
    await gesture((e) => e.onSelect(["t1"]));
    await press("Clear selection");
    await gesture((e) => e.onSelect(["t1"]));
    await press("Delete");
  });

  it("says to a screen reader what a button does, or why it is off", async () => {
    m.project = [own(flat)];
    m.doc = { tiles: [placed("t1", "gone", 0)] };
    await setup();
    await gesture((e) => e.onSelect(["t1"]));
    const says = (name: string) =>
      panel().getByRole("button", { name }).getAttribute("aria-description");
    expect(says("Cut a tile")).toMatch(/^Drag a square on the map/);
    expect(says("Turn clockwise")).toMatch(/so its size is not known/);
    expect(says("Bring to front")).toBeNull();
  });

  it("shows the licence of a set in its menu", async () => {
    const theirs = info("grass", 256, { licence: "CC0-1.0" });
    m.installed = [
      { id: "demo", set: { id: "demo", name: "Demo", tiles: [theirs] } },
    ];
    await setup();
    fireEvent.click(await panel().findByRole("button", { name: /options/ }));
    expect(screen.getByText("Licence: CC0-1.0")).toBeTruthy();
  });
});

describe("turning tiles", () => {
  const WRONG = "The light painted in this tile now comes from the wrong side.";
  const lit = info("lit", 512, { paintedLight: true });
  const lies = () =>
    saved()?.tiles?.map(({ x, z, turn = 0, mirror = false }) => [
      ...[x, z, turn],
      mirror,
    ]);
  const turns = (name: string) =>
    within(panel().getByRole("group", { name: `Turn the ${name}` }));
  const press = (on: ReturnType<typeof turns>, name: string) =>
    fireEvent.click(on.getByRole("button", { name }));

  it("turns the selected ones, with a sign while their light is wrong", async () => {
    m.project = [own(flat, lit)];
    m.doc = { tiles: [placed("t1", "lit", 256), placed("t2", "flat", 768)] };
    await setup();
    await gesture((e) => e.onSelect(["t1"]));
    const selected = () => turns("selected tiles");
    const sign = () => panel().queryByRole("img", { name: WRONG });
    expect(sign()).toBeNull();
    press(selected(), "Turn clockwise");
    await waitFor(() =>
      expect(lies()).toEqual([
        [384, -128, 1, false],
        [768, 0, 0, false],
      ]),
    );
    expect(sign()).toBeTruthy();
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(lies()?.[0]).toEqual([256, 0, 0, false]));
    expect(sign()).toBeNull();
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(lies()?.[0]).toEqual([384, -128, 1, false]));
    press(selected(), "Turn clockwise");
    press(selected(), "Mirror west to east");
    // Together they are a mirror from north to south.
    await waitFor(() => expect(lies()?.[0]).toEqual([256, 0, 2, true]));
    expect(sign()).toBeNull();
    press(selected(), "Mirror north to south");
    await waitFor(() => expect(lies()?.[0]).toEqual([256, 0, 0, false]));
    press(selected(), "Turn anticlockwise");
    await waitFor(() => expect(lies()?.[0]?.[2]).toBe(3));

    // One without painted light has no sign.
    await gesture((e) => e.onSelect(["t2"]));
    press(selected(), "Turn clockwise");
    await waitFor(() => expect(lies()?.[1]?.[2]).toBe(1));
    expect(sign()).toBeNull();
    await gesture((e) => e.onSelect(["t1", "t2"]));
    expect(panel().getByRole("img", { name: /some of these/ })).toBeTruthy();
  });

  it("keeps the chosen one turned for the next, until another is chosen", async () => {
    m.project = [own(flat, lit)];
    await setup();
    await pick("lit");
    await waitFor(() => expect(m.editing?.placing).toBe(true));
    press(turns("next tile"), "Turn clockwise");
    await gesture((e) => e.onTurn({ turn: 1, mirror: false }));
    press(turns("next tile"), "Turn clockwise");
    expect(panel().getByRole("img", { name: WRONG })).toBeTruthy();
    await placeAt(384, 512);
    await placeAt(640, 512);
    await waitFor(() =>
      expect(lies()).toEqual([
        [256, 256, 3, false],
        [512, 256, 3, false],
      ]),
    );
    // The size in the file is that of the stored tile.
    expect(saved()?.tiles?.[0]).toMatchObject({ sizeX: 512, sizeZ: 256 });
    await pick("flat");
    await placeAt(128, 128);
    await waitFor(() => expect(lies()?.[2]).toEqual([0, 0, 0, false]));
  });

  it("raises several by as much, as one step", async () => {
    m.project = [own(flat)];
    m.doc = {
      tiles: [
        placed("t1", "flat", 0),
        { ...placed("t2", "flat", 256), height: 20 },
      ],
    };
    await setup();
    await gesture((e) => e.onSelect(["t1", "t2"]));
    const field = panel().getByRole<HTMLInputElement>("textbox", {
      name: "Raise by",
    });
    fireEvent.change(field, { target: { value: "-5" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const heights = () => saved()?.tiles?.map(({ height }) => height);
    await waitFor(() => expect(heights()).toEqual([5, 15]));
    expect(field.value).toBe("");
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(heights()).toEqual([10, 20]));
  });

  it("is off where the size of one is not known", async () => {
    m.project = [own(flat)];
    m.doc = {
      tiles: [placed("t1", "flat", 0), placed("t2", "gone", 256)],
    };
    await setup();
    const off = (name: string) =>
      turns("selected tiles").getByRole<HTMLButtonElement>("button", { name })
        .disabled;
    await gesture((e) => e.onSelect(["t1"]));
    expect(off("Turn clockwise")).toBe(false);
    await gesture((e) => e.onSelect(["t2"]));
    expect(off("Turn clockwise")).toBe(true);
    expect(off("Mirror west to east")).toBe(true);
  });
});

describe("a new map size", () => {
  const apply = () => button("Apply");
  /** Types ground to add at the west. */
  const addGround = async () => {
    fireEvent.click(button("Map size"));
    const west = await screen.findByRole("spinbutton", { name: /^West/ });
    await waitFor(() =>
      expect((west as HTMLInputElement).disabled).toBe(false),
    );
    fireEvent.change(west, { target: { value: "2" } });
    await waitFor(() => expect(apply().disabled).toBe(false));
  };

  it("cannot be applied while a tile is still to land", async () => {
    m.installed = [DEMO];
    let finish = (_: object) => {};
    m.copy.mockReturnValue(
      new Promise((done) => {
        finish = done;
      }),
    );
    await setup();
    await addGround();
    await pick("flat");
    await placeAt(128, 128);
    expect(apply().disabled).toBe(true);
    await act(async () =>
      finish({ set: "demo", tile: flat, markPictures: {} }),
    );
    await waitFor(() => expect(apply().disabled).toBe(false));
    await waitFor(() => expect(savedTiles()).toHaveLength(1));
  });

  it("lets no tile be placed until it is applied", async () => {
    m.project = [own(flat)];
    let fail = (_: Error) => {};
    m.resize.mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await setup();
    await addGround();
    await pick("flat");
    await waitFor(() => expect(m.editing?.placing).toBe(true));
    fireEvent.click(apply());
    await waitFor(() => expect(m.resize).toHaveBeenCalled());
    expect(m.editing?.active).toBe(false);
    await gesture((e) => e.onPlace({ x: 128, z: 128 }));
    expect(m.editing?.tiles).toEqual([]);
    await act(async () => fail(new Error("The disk is full.")));
    expect(m.editing?.active).toBe(true);
    await placeAt(128, 128);
    await waitFor(() => expect(savedTiles()).toHaveLength(1));
  });
});

describe("a map with a symmetry", () => {
  const doc = { symmetry: "eastWest" };
  const drawn = () => m.loose.map(({ x, z }) => [x, z]);

  it("draws a tile's copies while it is carried, copied into the project and dragged", async () => {
    m.doc = doc;
    m.installed = [DEMO];
    let finish = (_: object) => {};
    m.copy.mockReturnValue(
      new Promise((done) => {
        finish = done;
      }),
    );
    await setup();
    await pick("hill");
    await waitFor(() => expect(m.editing?.placing).toBe(true));
    await act(async () => {});
    await gesture((e) => e.onHover({ x: 256, z: 128 }));
    expect(drawn()).toEqual([
      [0, 0],
      [512, 0],
    ]);
    // Turned, it does not reach the axis.
    await gesture((e) => e.onTurn({ turn: 1, mirror: false }));
    expect(m.loose.map(({ size }) => size.sizeX)).toEqual([256, 256]);
    await gesture((e) => e.onHover({ x: 512, z: 256 }));
    expect(drawn()).toEqual([[384, 0]]);
    await gesture((e) => e.onHover(null));
    expect(drawn()).toEqual([]);

    await placeAt(128, 256);
    await gesture((e) => {
      e.onHover({ x: 128, z: 256 });
      e.onHover(null);
    });
    expect(drawn()).toEqual([
      [0, 0],
      [768, 0],
    ]);
    expect(savedTiles()).toBeUndefined();
    await act(async () =>
      finish({ set: "demo", tile: hill, markPictures: {} }),
    );
    await waitFor(() => expect(drawn()).toEqual([]));
    await waitFor(() =>
      expect(savedTiles()).toEqual([
        ["hill", 0, 0],
        ["hill", 768, 0],
      ]),
    );
    await putDown();
    expect([...(m.editing?.selected ?? [])]).toEqual(["t1"]);

    await gesture((e) => e.onDrag({ x: 130, z: 0 }, e.selected));
    expect(drawn()).toEqual([
      [128, 0],
      [640, 0],
    ]);
    await gesture((e) => {
      e.onDrag(null, e.selected);
      e.onMove({ x: 130, z: 0 }, e.selected);
    });
    expect(drawn()).toEqual([]);
    await waitFor(() =>
      expect(savedTiles()).toEqual([
        ["hill", 128, 0],
        ["hill", 640, 0],
      ]),
    );
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedTiles()?.[1]).toEqual(["hill", 768, 0]));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedTiles() ?? []).toEqual([]));
  });

  it("leaves no copies when the tile cannot be copied into the project", async () => {
    m.doc = doc;
    m.installed = [DEMO];
    m.copy.mockRejectedValue(new Error("The disk is full."));
    await setup();
    await pick("flat");
    await placeAt(128, 128);
    expect(await panel().findByText("The disk is full.")).toBeTruthy();
    expect(drawn()).toEqual([]);
    expect(m.editing?.tiles).toEqual([]);
  });

  it("mirrors nothing with Mirror what I place off", async () => {
    m.doc = doc;
    m.project = [own(flat)];
    await setup();
    fireEvent.click(button(/^Symmetry/));
    fireEvent.click(
      await screen.findByRole("switch", { name: /Mirror what I place/ }),
    );
    await pick("flat");
    await placeAt(128, 128);
    await waitFor(() => expect(savedTiles()).toEqual([["flat", 0, 0]]));
  });
});

describe("a map with tiles", () => {
  it("is left alone until the size of the map is known", async () => {
    m.size = null;
    m.doc = {
      tiles: [
        { ...placed("t1", "flat", 0), fill: true },
        placed("t2", "flat", 256),
      ],
      features: [{ name: "tree", x: 300, z: 8, rot: 0, tile: "t2" }],
    };
    m.project = [own(info("flat", 256, { features: [TREE] }))];
    await setup();
    await pick("flat");
    expect(panel().getByText(/size of the ground picture/)).toBeTruthy();
    await gesture((e) => e.onSelect(["t2"]));
    expect(button("Fill the map").disabled).toBe(true);
    for (const name of ["Bring to front", "Send to back", "Delete"])
      expect(
        panel().getByRole<HTMLButtonElement>("button", { name }).disabled,
      ).toBe(true);
    expect(
      panel().getByRole<HTMLInputElement>("textbox", { name: "Height" })
        .disabled,
    ).toBe(true);
    await gesture((e) => {
      e.onDelete();
      e.onMove({ x: 128, z: 0 }, e.selected);
      e.onPlace({ x: 300, z: 300 });
    });
    expect(m.editing?.tiles).toHaveLength(2);
    expect(button("Undo").disabled).toBe(true);
  });

  it("has no step for a change that says the same", async () => {
    m.doc = { tiles: [placed("t1", "flat", 0)] };
    m.project = [own(flat)];
    await setup();
    await waitFor(() => expect(m.editing?.tiles).toHaveLength(1));
    await gesture((e) => e.onSelect(["t1"]));
    const height = panel().getByRole<HTMLInputElement>("textbox", {
      name: "Height",
    });
    await waitFor(() => expect(height.disabled).toBe(false));
    const type = (value: string) => {
      fireEvent.change(height, { target: { value } });
      fireEvent.keyDown(height, { key: "Enter" });
    };
    type("10.0");
    expect(button("Undo").disabled).toBe(true);
    type("12");
    expect(button("Undo").disabled).toBe(false);
  });

  it("remembers a tile's feature that the Features tool deleted, until that is undone", async () => {
    m.doc = {
      tiles: [placed("t1", "flat", 0)],
      features: [{ ...TREE, tile: "t1", tileFeature: 0 }],
    };
    m.project = [own(info("flat", 256, { features: [TREE] }))];
    await setup();
    fireEvent.click(screen.getAllByRole("button", { name: "Features" })[0]);
    fireEvent.click(await panel().findByRole("button", { name: /^tree/ }));
    fireEvent.click(await panel().findByRole("button", { name: /^Delete/ }));
    await waitFor(() => expect(saved()?.tiles?.[0].taken).toEqual([0]));
    expect(saved()?.features).toEqual([]);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.features).toHaveLength(1));
    expect(saved()?.tiles?.[0].taken).toBeUndefined();
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(saved()?.tiles?.[0].taken).toEqual([0]));
  });

  it("can be read again once the author has mended the file, with the settings hidden too", async () => {
    m.doc = "{";
    await setup(false);
    fireEvent.click(button("Hide the settings"));
    const again = await screen.findByRole("button", { name: "Read again" });
    m.doc = { tiles: [placed("t1", "flat", 0)] };
    m.project = [own(flat)];
    fireEvent.click(again);
    await waitFor(() => expect(m.editing?.tiles).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Read again" })).toBeNull();
  });

  it("lists one that cannot be read as an error, and Show selects it", async () => {
    m.doc = {
      tiles: [
        placed("t1", "flat", 0),
        placed("t2", "gone", 256),
        placed("t3", "gone", 512),
        placed("t4", "hill", 0),
      ],
    };
    m.project = [own(flat, hill)];
    m.viewFails.add("hill");
    await setup(false);
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    const line = await screen.findByText(
      "The project has no copy of the tile gone from Demo. Delete it or place it again. It is placed 1 more time.",
    );
    expect(
      await screen.findByText(
        "The tile hill-01 from Demo cannot be used: the picture is cut short",
      ),
    ).toBeTruthy();
    const row = line.closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: /^Show / }));
    await waitFor(() => expect(m.editing?.active).toBe(true));
    expect([...(m.editing?.selected ?? [])]).toEqual(["t2"]);
  });

  /** Opens Symmetry and asks for the preview. */
  const makeSymmetric = async () => {
    vi.stubGlobal("fetch", async () => new Response(new Uint16Array([1])));
    fireEvent.click(button(/^Symmetry/));
    const start = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Make symmetric",
    });
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    return screen.findByRole("button", { name: "Keep" });
  };
  const SYM = { files: ["/m/texture-sym.png", "/m/heightmap-sym.png"] };

  it("is made symmetric with its tiles, seen first and as one step", async () => {
    m.doc = {
      symmetry: "eastWest",
      tiles: [placed("t1", "flat", 0), placed("t2", "flat", 640)],
    };
    m.project = [own(flat)];
    m.mirror.mockResolvedValue(SYM);
    await setup();
    const shown = () => m.view.groundArt?.tiles.map(({ x }) => x);
    await waitFor(() => expect(shown()).toEqual([0, 640]));
    const keep = await makeSymmetric();
    await waitFor(() => expect(shown()).toEqual([0, 1024 - flat.sizeX]));
    // Nothing is changed before Keep.
    expect(m.saved).toEqual([]);
    fireEvent.click(keep);
    const tiles = [
      ["flat", 0, 0],
      ["flat", 1024 - flat.sizeX, 0],
    ];
    await waitFor(() => expect(savedTiles()).toEqual(tiles));
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(savedTiles()).toEqual([
        ["flat", 0, 0],
        ["flat", 640, 0],
      ]),
    );
    expect(button("Undo").disabled).toBe(true);
  });

  it("mirrors a tile that is placed while the copies are written", async () => {
    m.doc = {
      symmetry: "eastWest",
      features: [{ name: "tree", x: 10, z: 10, rot: 0 }],
    };
    m.installed = [DEMO];
    m.copy.mockResolvedValue({ set: "demo", tile: flat, markPictures: {} });
    let finish = (_: { files: string[] }) => {};
    m.mirror.mockReturnValue(
      new Promise((done) => {
        finish = done;
      }),
    );
    await setup();
    fireEvent.click(await makeSymmetric());
    await waitFor(() => expect(m.mirror).toHaveBeenCalled());

    await pick("flat");
    await placeAt(300, 300);
    await waitFor(() => expect(m.editing?.tiles).toHaveLength(2));
    await act(async () => finish(SYM));
    await waitFor(() => expect(saved()?.features).toHaveLength(2));
    expect(savedTiles()).toHaveLength(2);
  });

  it("moves its tiles with the sea level, as one step", async () => {
    // 5 below its base of -20, so the view's range starts lower than the form's.
    const deep = { ...placed("t1", "flat", 0), height: -20 };
    m.doc = { tiles: [deep] };
    m.project = [own(flat)];
    await setup();
    await waitFor(() => expect(m.view.minHeight).toBe(-20));
    fireEvent.click(screen.getAllByRole("button", { name: /^Terrain/ })[0]);
    const slider = await screen.findByRole("slider", { name: "Sea level" });
    expect(slider.getAttribute("aria-valuenow")).toBe("20");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    await waitFor(() => expect(saved()?.tiles?.[0].height).toBe(-19));
    await waitFor(() => expect(m.ranges.at(-1)).toBe("1,101"));
    expect(m.view.minHeight).toBe(-19);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.tiles?.[0].height).toBe(-20));
    await waitFor(() => expect(m.ranges.at(-1)).toBe("0,100"));
    expect([m.view.minHeight, m.view.maxHeight]).toEqual([-20, 100]);
    expect(button("Undo").disabled).toBe(true);
  });
});

const sea = (tint: number[], more = {}) => ({
  colour: [30, 80, 124],
  tint,
  base: [1.5, 1.3, 1.1],
  alpha: 2,
  lava: false,
  damage: null,
  ...more,
});
const ARCHIPELAGO = { planet: "archipelago", water: sea([0, 47, 153]) };
const LAVA = {
  planet: "lava",
  water: sea([22, 0, 0], { alpha: 1.1, lava: true, damage: 100 }),
};
const world = (
  id: string,
  name: string,
  settings: object | undefined,
  ...tiles: TileInfo[]
): ProjectSet => ({ id, set: { id, name, tiles, settings }, damaged: {} });
const wet = info("wet", 256, { sea: "water" });
const pool = info("pool", 256, { sea: "lava" });
const inSet = (set: string, tile: string, id: string) => ({
  ...placed(id, tile, 0),
  set,
});

describe("blending the joins", () => {
  it("is on until it is turned off, with a width that Compile gets", async () => {
    m.project = [own(flat)];
    m.doc = { tiles: [placed("t1", "flat", 0)] };
    await setup();
    fireEvent.click(
      await panel().findByRole("button", { name: "Blend joins" }),
    );
    const toggle = await screen.findByRole("switch", { name: "Blend joins" });
    const width = () => screen.queryByRole("combobox", { name: "Blend width" });
    expect(width()?.textContent).toBe("32 elmos");
    fireEvent.click(width() as HTMLElement);
    fireEvent.click(await screen.findByRole("option", { name: "48 elmos" }));
    await waitFor(() => expect(saved()?.tileBlend).toBe(48));
    fireEvent.click(toggle);
    await waitFor(() => expect(saved()?.tileBlend).toBe(0));
    expect(width()).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(saved()?.tileBlend).toBe(48));
    // Each was one step.
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(width()).toBeNull());
    fireEvent.click(button("Undo"));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(width()?.textContent).toBe("32 elmos"));
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(m.compile.mock.lastCall?.[0].tiles.blend).toBe(32);
    await waitFor(() =>
      expect(m.heightFile.mock.lastCall?.[0].tiles.blend).toBe(32),
    );
  });
});

describe("matching the map to its tiles", () => {
  const match = () =>
    fireEvent.click(panel().getByRole("button", { name: "Match map" }));
  /** Shows the tray of a set the project does not have. */
  const setupWith = async (sets: ProjectSet[], tiles: object[] = []) => {
    m.installed = sets as InstalledSet[];
    m.project = sets;
    m.doc = { tiles };
    await setup();
    await matchable();
  };
  /** Waits until the map's own file has been read. */
  const matchable = () =>
    waitFor(() =>
      expect(
        panel().getByRole<HTMLButtonElement>("button", {
          name: "Match map",
        }).disabled,
      ).toBe(false),
    );
  const problems = async () => {
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
  };
  const compile = async () => {
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    m.write.mockResolvedValue({ path: "/m/mapinfo.lua" });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    return m.compile.mock.lastCall?.[0];
  };

  it("is one step, and goes with an undo that keeps later typing", async () => {
    await setupWith([world("lava", "Lava", LAVA, pool)]);
    match();
    await waitFor(() =>
      expect(saved()?.tileLook).toEqual({
        set: "lava",
        settings: LAVA,
        uncrossable: 2,
        madeType: true,
      }),
    );
    expect(m.view.appearance.waterAlpha).toBe(1.1);
    fireEvent.click(button(/^Map info/));
    const name = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Name",
    });
    fireEvent.change(name, { target: { value: "Typed" } });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.tileLook).toBeUndefined());
    expect(m.view.appearance.waterAlpha).toBe(0.55);
    expect(name.value).toBe("Typed");
    expect(button("Undo").disabled).toBe(true);
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(saved()?.tileLook?.uncrossable).toBe(2));
    expect(m.view.appearance.waterAlpha).toBe(1.1);
    // The map has it, so there is nothing to undo of another press.
    match();
    fireEvent.click(button("Undo"));
    expect(button("Undo").disabled).toBe(true);
  });

  it("keeps a light typed over the look through an undo and a redo", async () => {
    await setupWith([world("lava", "Lava", LAVA, pool)]);
    match();
    fireEvent.click(button("Sky and light"));
    const alpha = () => m.view.appearance.waterAlpha;
    const x = screen.getByLabelText<HTMLInputElement>("Sun direction X");
    fireEvent.change(x, { target: { value: "9" } });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(alpha()).toBe(0.55));
    expect(x.value).toBe("9");
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(alpha()).toBe(1.1));
    expect(x.value).toBe("9");
  });

  it("keeps ground detail set up over the look through an undo and a redo", async () => {
    await setupWith([world("lava", "Lava", LAVA, pool)]);
    match();
    fireEvent.click(button(/^Ground detail/));
    const size = screen.getAllByLabelText<HTMLInputElement>(/^Tile size/)[0];
    fireEvent.change(size, { target: { value: "77" } });
    for (const step of ["Undo", "Redo"]) {
      fireEvent.click(button(step));
      await waitFor(() =>
        expect(m.view.appearance.waterAlpha).toBe(step === "Undo" ? 0.55 : 1.1),
      );
      expect(size.value).toBe("77");
    }
  });

  it("puts a lava type back that was removed, after a problem said so", async () => {
    await setupWith([world("lava", "Lava", LAVA, pool)]);
    match();
    await waitFor(() => expect(saved()?.tileLook?.uncrossable).toBe(2));
    fireEvent.click(button(/^Terrain types/));
    fireEvent.click(button("Remove terrain type 2"));
    await problems();
    const text =
      "Units can cross the map's lava, because no terrain type stops them.";
    await screen.findByText(text);
    match();
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    button("Remove terrain type 2");
    fireEvent.click(button("Undo"));
    await screen.findByText(text);
  });

  it("waits until the map's own file has been read", async () => {
    let read = (_: { settings: object[] }) => {};
    m.settings = () =>
      new Promise((resolve) => {
        read = resolve;
      });
    m.installed = [world("lava", "Lava", LAVA, pool) as InstalledSet];
    await setup();
    const found = await panel().findByRole<HTMLButtonElement>("button", {
      name: "Match map",
    });
    expect(found.disabled).toBe(true);
    await act(async () => read({ settings: [] }));
    await matchable();
  });

  it("says why the file cannot be read, and reads it again on focus", async () => {
    m.settings = async () => {
      throw new Error("line 3 has no end");
    };
    m.doc = { tileLook: { set: "lava", settings: LAVA, uncrossable: 2 } };
    m.installed = [world("lava", "Lava", LAVA, pool) as InstalledSet];
    await setup();
    const found = await panel().findByRole<HTMLButtonElement>("button", {
      name: "Match map",
    });
    expect(found.disabled).toBe(true);
    fireEvent.focus(found.closest("span") ?? found);
    await screen.findAllByText(/cannot be read: .*line 3 has no end/);
    // Whether units can cross the lava is in the file.
    await problems();
    expect(screen.queryByText(/^Units can cross/)).toBeNull();
    m.settings = async () => ({ settings: [] });
    fireEvent.focus(window);
    await matchable();
    await screen.findByText(/^Units can cross/);
  });

  it("is not offered for a set that does not say what it needs", async () => {
    m.installed = [DEMO];
    await setup();
    await pick("flat");
    expect(panel().queryByRole("button", { name: "Match map" })).toBeNull();
  });

  it("takes the problem away, which a change to the water brings back", async () => {
    await setupWith(
      [world("arch", "Archipelago", ARCHIPELAGO, wet)],
      [inSet("arch", "wet", "t1")],
    );
    await problems();
    const text = "The map's settings do not match its Archipelago tiles.";
    await screen.findByText(text);
    match();
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    fireEvent.click(button("Undo"));
    await screen.findByText(text);
  });

  it("turns on the shine of metal tiles, and undo takes it out", async () => {
    const metal = { planet: "metal", water: null };
    const tiles = [inSet("metal", "wet", "t1")];
    await setupWith([world("metal", "Metal", metal, wet)], tiles);
    match();
    await waitFor(() => expect(saved()?.tileLook?.shine).toBe(true));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.tileLook).toBeUndefined());
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(saved()?.tileLook?.shine).toBe(true));
    expect((await compile()).tiles.shine).toBe(true);
  });

  it("does not turn it on by itself for a map that was matched before", async () => {
    const settings = { planet: "metal", water: null };
    m.project = [world("metal", "Metal", settings, wet)];
    m.installed = m.project as InstalledSet[];
    m.doc = {
      tiles: [inSet("metal", "wet", "t1")],
      tileLook: { set: "metal", settings },
    };
    await setup();
    await matchable();
    expect((await compile()).tiles).not.toHaveProperty("shine");
  });

  it("turns it on when such a map is matched again", async () => {
    const settings = { planet: "metal", water: null };
    m.project = [world("metal", "Metal", settings, wet)];
    m.installed = m.project as InstalledSet[];
    m.doc = {
      tiles: [inSet("metal", "wet", "t1")],
      tileLook: { set: "metal", settings },
    };
    await setup();
    await matchable();
    match();
    await waitFor(() => expect(saved()?.tileLook?.shine).toBe(true));
  });

  it("leaves it off for the tiles of another world", async () => {
    const tiles = [inSet("arch", "wet", "t1")];
    await setupWith([world("arch", "Archipelago", ARCHIPELAGO, wet)], tiles);
    match();
    await waitFor(() => expect(saved()?.tileLook?.set).toBe("arch"));
    expect((await compile()).tiles).not.toHaveProperty("shine");
  });

  it("asks the installed set where the project's copy says nothing", async () => {
    m.installed = [
      world("arch", "Archipelago", ARCHIPELAGO, wet) as InstalledSet,
    ];
    m.project = [world("arch", "Archipelago", undefined, wet)];
    m.doc = { tiles: [inSet("arch", "wet", "t1")] };
    // The Tiles tool is not open.
    await setup(false);
    await problems();
    await screen.findByText(
      "The map's settings do not match its Archipelago tiles.",
    );
  });

  it("sends Compile the look, and one paint for the tiles and the marks", async () => {
    await setupWith(
      [world("lava", "Lava", LAVA, pool)],
      [inSet("lava", "pool", "t1")],
    );
    match();
    const sent = await compile();
    expect(sent.tileLook).toEqual({
      folder: "/m",
      ...LAVA,
      uncrossable: 2,
    });
    expect(sent.tiles.paint).toEqual(seaPaint(m.view.appearance));
    expect(sent.tiles.paint.tint[0]).toBeCloseTo(22, 1);
  });

  it("sends no type for a map with nothing deadly, until a lava tile is on it", async () => {
    await setupWith([
      world("arch", "Archipelago", ARCHIPELAGO, wet),
      world("lava", "Lava", LAVA, pool),
    ]);
    match();
    await waitFor(() => expect(saved()?.tileLook?.set).toBe("arch"));
    expect(saved()?.tileLook?.uncrossable).toBeUndefined();
    fireEvent.click(panel().getByRole("combobox", { name: "Tile set" }));
    fireEvent.click(
      await screen.findByRole("option", { name: "In this project" }),
    );
    await pick("pool");
    await placeAt(300, 300);
    await waitFor(() => expect(saved()?.tileLook?.uncrossable).toBe(2));
    // With the tile in one step.
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedTiles()).toEqual([]));
    expect(saved()?.tileLook).toEqual({ set: "arch", settings: ARCHIPELAGO });
    const sent = await compile();
    expect(sent.tileLook.uncrossable).toBeNull();
  });

  it("waits until it is known whether the lava is an import's", async () => {
    m.mapinfo = { terrainRows: [aircraftOnly("2", "Lava")] };
    // The problems list asks as well, before or after the look does, so all who ask
    // are answered at once.
    let read = (_: object) => {};
    const inspected = new Promise<object>((resolve) => {
      read = resolve;
    });
    m.inspect = () => inspected;
    m.installed = [world("arch", "Archipelago", ARCHIPELAGO, wet)] as never;
    m.project = m.installed as never;
    m.doc = { tiles: [] };
    await setup();
    const matches = await panel().findByRole<HTMLButtonElement>("button", {
      name: "Match map",
    });
    await act(async () => {});
    expect(matches.disabled).toBe(true);
    await act(async () => read(IMPORTED));
    await matchable();
    match();
    await waitFor(() => expect(saved()?.tileLook?.importType).toBe("Lava"));
  });

  it("puts back what mapinfo.lua said once the look is in it", async () => {
    m.file = { sunDir: [1, 2, 3], waterDamage: 7 };
    await setupWith([world("lava", "Lava", LAVA, pool)]);
    match();
    await compile();
    const write = async (times: number) => {
      const menu = await screen.findByRole<HTMLButtonElement>("button", {
        name: "Write",
      });
      await waitFor(() => expect(menu.disabled).toBe(false));
      fireEvent.click(menu);
      fireEvent.click(
        await screen.findByRole("button", { name: "Write mapinfo.lua" }),
      );
      await waitFor(() => expect(m.write).toHaveBeenCalledTimes(times));
      return m.write.mock.lastCall?.[0].opts;
    };
    expect((await write(1)).info.waterDamage).toBe(100);
    fireEvent.click(button("Undo"));
    const after = await write(2);
    expect(after.info).toMatchObject({ sunDir: [1, 2, 3], waterDamage: 7 });
    expect(after.other).toContainEqual({
      path: ["water", "normalTexture"],
      value: null,
    });
  });
});

describe("picking a world in Sky and light", () => {
  const field = () => screen.getByRole("combobox", { name: "World" });
  const pickWorld = async (name: string) => {
    await waitFor(() =>
      expect((field() as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(field());
    fireEvent.click(await screen.findByRole("option", { name }));
  };
  const types = () =>
    screen
      .queryAllByRole("button", { name: /^Remove terrain type/ })
      .map((one) => one.getAttribute("aria-label"));

  it("is one step that keeps the ground's own detail and light", async () => {
    await setup(false);
    fireEvent.click(button(/^Ground detail/));
    const [size] = screen.getAllByLabelText<HTMLInputElement>(/^Tile size/);
    fireEvent.change(size, { target: { value: "77" } });
    fireEvent.click(button("Sky and light"));
    const x = screen.getByLabelText<HTMLInputElement>("Sun direction X");
    fireEvent.change(x, { target: { value: "9" } });
    await pickWorld("Barathrum, lava");
    await waitFor(() =>
      expect(saved()?.tileLook).toMatchObject({
        set: "",
        settings: { planet: "lava" },
        uncrossable: 2,
        ownGround: true,
      }),
    );
    expect(field().textContent).toContain("Barathrum, lava");
    expect(m.view.appearance.waterAlpha).toBe(1.1);
    const noFog = () =>
      screen
        .getByRole("checkbox", { name: "No fog" })
        .getAttribute("aria-checked");
    expect(noFog()).toBe("true");
    expect([size.value, x.value]).toEqual(["77", "9"]);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.tileLook).toBeUndefined());
    expect(m.view.appearance.waterAlpha).toBe(0.55);
    expect(field().textContent).toBe("None");
    expect(noFog()).toBe("false");
    expect([size.value, x.value]).toEqual(["77", "9"]);
    expect(button("Undo").disabled).toBe(true);
  });

  it("takes the lava type of the last world with it, and undo brings it back", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    fireEvent.click(button(/^Terrain types/));
    await pickWorld("Barathrum, lava");
    await waitFor(() => expect(types()).toEqual(["Remove terrain type 2"]));
    await pickWorld("Gelidus, ice");
    await waitFor(() => expect(types()).toEqual([]));
    await waitFor(() => expect(saved()?.tileLook?.uncrossable).toBeUndefined());
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(types()).toEqual(["Remove terrain type 2"]));
    await pickWorld("Temblor, slate");
    await waitFor(() => screen.getByDisplayValue("Cloud"));
    expect(types()).toEqual(["Remove terrain type 2"]);
    fireEvent.click(button("Undo"));
    await waitFor(() => screen.getByDisplayValue("Lava"));
    expect(types()).toEqual(["Remove terrain type 2"]);
  });

  it("opens an import's lava for ships under another sea, and None shuts it again", async () => {
    m.mapinfo = { terrainRows: [aircraftOnly("2", "Lava")] };
    m.inspect = async () => IMPORTED;
    await setup(false);
    fireEvent.click(button("Sky and light"));
    fireEvent.click(button(/^Terrain types/));
    await screen.findByDisplayValue("Lava");
    await pickWorld("Gelidus, ice");
    await screen.findByDisplayValue("Old lava");
    expect(types()).toEqual(["Remove terrain type 2"]);
    await waitFor(() => expect(saved()?.tileLook?.importType).toBe("Lava"));
    expect(saved()?.tileLook?.uncrossable).toBeUndefined();
    fireEvent.click(button("Undo"));
    await screen.findByDisplayValue("Lava");
    fireEvent.click(button("Redo"));
    await screen.findByDisplayValue("Old lava");
    await pickWorld("None");
    await screen.findByDisplayValue("Lava");
    await waitFor(() => expect(saved()?.tileLook).toBeUndefined());
  });

  it("goes over the author's own fog and water, and None brings them back", async () => {
    m.mapinfo = { fogStart: "0.3", fogEnd: "0.8", waterDamage: "7" };
    await setup(false);
    fireEvent.click(button("Sky and light"));
    fireEvent.click(button(/^Water/));
    fireEvent.click(button(/^Terrain types/));
    const damage = screen.getByLabelText<HTMLInputElement>("Water damage");
    const noFog = () => screen.getByRole("checkbox", { name: "No fog" });
    const fog = () =>
      ["Fog start", "Fog end"].map(
        (name) => screen.getByLabelText<HTMLInputElement>(name).value,
      );
    await pickWorld("Barathrum, lava");
    await waitFor(() => expect(damage.value).toBe("100"));
    // The fog is that of before the world.
    fireEvent.click(noFog());
    expect(fog()).toEqual(["0.3", "0.8"]);
    fireEvent.click(noFog());
    await pickWorld("Aegus, moon");
    await waitFor(() => expect(damage.value).toBe("7"));
    await pickWorld("Barathrum, lava");
    await waitFor(() => expect(types()).toEqual(["Remove terrain type 2"]));
    await pickWorld("None");
    await waitFor(() => expect(saved()?.tileLook).toBeUndefined());
    expect([damage.value, ...fog()]).toEqual(["7", "0.3", "0.8"]);
    expect(types()).toEqual([]);
    expect(field().textContent).toBe("None");
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(damage.value).toBe("100"));
    expect(types()).toEqual(["Remove terrain type 2"]);
  });

  it("brings all of a world back with undo of None and of what was written after it", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    fireEvent.click(button(/^Water/));
    const opacity = screen.getByLabelText<HTMLInputElement>("Water opacity");
    await pickWorld("Barathrum, lava");
    await waitFor(() => expect(opacity.value).toBe("1.10"));
    await pickWorld("None");
    await waitFor(() => expect(opacity.value).toBe(""));
    await pickWorld("Aqueous Minor, wet desert");
    await waitFor(() => expect(opacity.value).toBe("4.00"));
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    m.write.mockImplementation(async ({ opts }) => {
      m.file = opts.info;
      return { path: "/m/mapinfo.lua" };
    });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(button("Compile"));
    fireEvent.click(await screen.findByRole("button", { name: "Write" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Write mapinfo.lua" }),
    );
    await waitFor(() => expect(m.write).toHaveBeenCalled());
    fireEvent.click(button("Undo"));
    // The file has the desert's now, so the field cannot be empty.
    await waitFor(() => expect(opacity.value).toBe("0.55"));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(opacity.value).toBe("1.10"));
    expect(isPainted()).toBe("true");
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(opacity.value).toBe("0.55"));
    fireEvent.click(button("Redo"));
    await waitFor(() => expect(opacity.value).toBe("4.00"));
  });

  it("says that lava needs a heightmap before it is compiled", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    await pickWorld("Barathrum, lava");
    await waitFor(() => expect(saved()?.tileLook?.uncrossable).toBe(2));
    fireEvent.click(button(/^Terrain(?! types)/));
    fireEvent.change(
      screen.getByLabelText(/Min height/, { selector: "input" }),
      {
        target: { value: "" },
      },
    );
    expect(button("Compile").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    await screen.findByText(/^The map has lava, so it needs a heightmap/);
  });

  it("keeps the ground that Match gave the map", async () => {
    const look = { set: "lava", settings: LAVA, uncrossable: 2, shine: true };
    m.doc = { tileLook: look };
    await setup(false);
    fireEvent.click(button("Sky and light"));
    await pickWorld("Gelidus, ice");
    await waitFor(() =>
      expect(saved()?.tileLook?.settings).toMatchObject({ planet: "ice" }),
    );
    expect(saved()?.tileLook?.ownGround).toBeUndefined();
    expect(saved()?.tileLook?.shine).toBe(true);
  });

  const paintFloor = () =>
    screen.queryByRole<HTMLButtonElement>("checkbox", {
      name: "Paint the sea floor",
    });
  const isPainted = () => paintFloor()?.getAttribute("aria-checked");

  it("paints the sea floor of the first world, and the switch is a step of its own", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    expect(paintFloor()).toBeNull();
    await pickWorld("Barathrum, lava");
    await waitFor(() => expect(isPainted()).toBe("true"));
    const lava = { colour: [178, 28, 0], kind: "lava" };
    expect(m.view.seaFloor).toMatchObject(lava);
    const compiled = async () => {
      m.compile.mockClear();
      m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
      await waitFor(() =>
        expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
      );
      fireEvent.click(button("Compile"));
      await waitFor(() => expect(m.compile).toHaveBeenCalled());
      return m.compile.mock.lastCall?.[0].tileLook;
    };
    const { seaFloor } = await compiled();
    expect(seaFloor).toMatchObject(lava);
    expect(seaFloor.paint.cover).toBeCloseTo(0.21);

    fireEvent.click(paintFloor() as HTMLElement);
    await waitFor(() => expect(saved()?.tileLook?.seaFloor).toBe(false));
    expect(m.view.seaFloor).toBeNull();
    expect((await compiled()).seaFloor).toBeUndefined();
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(isPainted()).toBe("true"));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(paintFloor()).toBeNull());
    await waitFor(() => expect(saved()?.tileLook).toBeUndefined());
  });

  it("paints no sea floor without the heights that Compile needs for it", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    await pickWorld("Hydross, water world");
    await waitFor(() => expect(m.view.seaFloor).toBeTruthy());
    const needs =
      "Needs a heightmap, a Min height and a Max height, under Terrain.";
    expect(screen.queryByText(needs)).toBeNull();
    fireEvent.click(button(/^Terrain(?! types)/));
    const max = () =>
      screen.getByLabelText(/Max height/, { selector: "input" });
    fireEvent.change(max(), { target: { value: "" } });
    await waitFor(() => expect(m.view.seaFloor).toBeNull());
    screen.getByText(needs);
    // The choice stays for when they are there.
    expect(isPainted()).toBe("true");
    fireEvent.change(max(), { target: { value: "90" } });
    await waitFor(() => expect(m.view.seaFloor).toBeTruthy());
  });

  it("hides the switch for a world with no sea, and cannot paint for the author's own water", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    fireEvent.click(button(/^Water/));
    await pickWorld("Hydross, water world");
    await waitFor(() => expect(isPainted()).toBe("true"));
    fireEvent.change(screen.getByLabelText("Water opacity"), {
      target: { value: "0.5" },
    });
    await waitFor(() => expect(paintFloor()?.disabled).toBe(true));
    expect(m.view.seaFloor).toBeNull();
    await pickWorld("Aegus, moon");
    await waitFor(() => expect(paintFloor()).toBeNull());
  });

  it("sends Compile the look, with no tiles on the map", async () => {
    await setup(false);
    fireEvent.click(button("Sky and light"));
    await pickWorld("Core Prime, metal");
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    expect(m.compile.mock.lastCall?.[0]).toMatchObject({
      tiles: undefined,
      tileLook: { planet: "metal", ownGround: true, uncrossable: null },
    });
  });
});

describe("a map whose size changes", () => {
  const trees = (x: number) => ({ ...TREE, x, z: 8 });
  const wide = info("wide", 1280, { features: [trees(100), trees(1100)] });

  it("gains the features on its new ground as one step, before it can be compiled", async () => {
    m.doc = {
      tiles: [placed("t1", "wide", 0)],
      features: [{ ...trees(100), tile: "t1", tileFeature: 0 }],
    };
    m.project = [own(wide)];
    m.size = { width: 2048, height: 1024 };
    await setup();
    await waitFor(() => expect(saved()?.features).toHaveLength(2));
    expect(saved()?.features.map(({ x }) => x)).toEqual([100, 1100]);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.features).toHaveLength(1));
    await act(async () => {});
    expect(button("Undo").disabled).toBe(true);
  });

  it("is left alone where its features are right", async () => {
    m.doc = {
      tiles: [placed("t1", "wide", 0)],
      features: [{ ...trees(100), tile: "t1", tileFeature: 0 }],
    };
    m.project = [own(wide)];
    await setup();
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
    );
    expect(button("Undo").disabled).toBe(true);
    expect(m.saved).toEqual([]);
  });

  it("is left alone while a tile on it cannot be read", async () => {
    m.doc = {
      tiles: [placed("t1", "wide", 0), placed("t2", "gone", 0)],
      features: [],
    };
    m.project = [own(wide)];
    m.size = { width: 2048, height: 1024 };
    await setup();
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).toBeNull(),
    );
    expect(button("Undo").disabled).toBe(true);
  });
});
