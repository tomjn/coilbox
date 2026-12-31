// @vitest-environment happy-dom
/**
 * Test play on the Compile page (issue #6098): the popover's choices, the steps
 * a click runs, the replace prompt and what the engine is asked to start.
 *
 * The 3D view, the file pickers, the scan and the engine are stand-ins. The
 * step runner is tested on its own in `testPlay.test.ts`.
 */
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapFeature, PlacedTile } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const INSTALLED = "/spring/maps/m.sdz";

const m = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  stamp: "1",
  exists: false,
  calls: [] as string[],
  launch: vi.fn(),
  formats: [] as string[],
  tiles: undefined as PlacedTile[] | undefined,
  features: undefined as MapFeature[] | undefined,
  runsGaia: false,
  /** The project's own copy of the tiles the tests place. */
  set: {
    id: "demo",
    set: {
      ...{ id: "demo", name: "Demo" },
      tiles: [
        {
          ...{ id: "hill", name: "hill-01", world: "Demo" },
          ...{ sizeX: 128, sizeZ: 128, baseHeight: 10, lowest: 0, highest: 20 },
          ...{ features: [], source: "", licence: "" },
        },
      ],
    },
    damaged: {},
  },
  compiled: [] as { tiles?: unknown }[],
  stamped: [] as string[],
  /** Holds the read of the source files' stamps until it is released. */
  stampGate: null as Promise<void> | null,
  options: [] as unknown[],
  rooms: false,
}));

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
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  // The page reads these a moment after it opens. A read that is missing here adds an
  // error to the problems list, which turns Test play off.
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcImageInfo: async ({ path }: { path: string }) =>
    path === "/m/heightmap.png"
      ? { width: 129, height: 129 }
      : { width: 1024, height: 1024 },
  mcCleanPatches: async () => ({ removed: [] }),
  mcProjectTiles: async () => ({ sets: [m.set] }),
  mcListTileSets: async () => ({ sets: [] }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => {
    m.stamped.push(...paths);
    await m.stampGate;
    return { stamps: paths.map(() => m.stamp) };
  },
  mcCompile: async (args: { tiles?: unknown; withoutVents?: unknown }) => {
    m.compiled.push(args);
    m.calls.push("compile");
    // As the compiler finds the folder.
    const ventsLeft = args.withoutVents !== undefined && m.runsGaia;
    return { smfPath: "/m/m.smf", outSuffix: "m", ventsLeft };
  },
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => {
    m.calls.push("write");
    return { path: "/m/mapinfo.lua", created: true, changed: true };
  },
  mcPackMap: async ({ format }: { format: string }) => {
    m.formats.push(format);
    m.calls.push("package");
    return { path: "/m/m.sdz", files: [] };
  },
  mcInstallMap: async ({ replace }: { replace: boolean }) => {
    m.calls.push(replace ? "replace" : "install");
    const installed = replace || !m.exists;
    if (installed) m.exists = true;
    return { installed, replaced: installed && replace, path: INSTALLED };
  },
  mcResizeLeft: async () => ({
    ...{ places: [], scripts: [], pictures: [] },
    ...{ runsGaia: m.runsGaia, detail: false, paintedLight: false },
  }),
  mcWriteFeatures: async () => ({ path: "/m/coilbox-features.txt" }),
  mcWriteFeaturePlacer: async () => ({ written: [], removed: [], kept: null }),
  mcRemoveFeaturePlacer: async () => ({ written: [], removed: [] }),
  mcReadMapDoc: async () => ({ text: null }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcInspectProject: async () => ({
    images: {},
    mapinfo: { entries: [], teams: [] },
    mirroredMetal: null,
    longFeatureNames: [],
  }),
  mcPackageList: async () => ({ files: [], missing: [], compiled: true }),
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
vi.mock("../useCompileFeatures", () => ({
  useCompileFeatures: () => ({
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
  }),
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../drafts", () => ({
  useCompileDraft: () => [
    {
      maintexture: "/m/texture.png",
      // The field says how large the texture is.
      openSections: ["mapinfo", "texture", "output", "playability"],
      outDir: "/m",
      outSuffix: "m",
      advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
      mapinfo: {
        name: "Tumbledown",
        version: "1",
        startRows: [
          { x: "100", z: "100" },
          { x: "900", z: "900" },
        ],
      },
    },
    () => {},
  ],
}));
vi.mock("../useMapDoc", async () => {
  const real =
    await vi.importActual<typeof import("../useMapDoc")>("../useMapDoc");
  return {
    // Nothing on the page places a tile yet.
    useMapDoc: (folder: string | undefined) => {
      const held = real.useMapDoc(folder);
      const { tiles, features } = m;
      const doc = {
        ...held.doc,
        ...(tiles && { tiles }),
        ...(features && { features }),
      };
      return tiles || features ? { ...held, doc } : held;
    },
  };
});
vi.mock("../tilePictures", async (original) => ({
  ...(await original<object>()),
  tilePicture: async () => "data:,",
  tileEdges: async () => null,
  tileView: async () => ({
    image: {},
    relief: {
      ...{ words: new Uint16Array(17 * 17), columns: 17 },
      ...{ lowest: 0, highest: 1 },
    },
  }),
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useFeatureEditing", () => ({
  useFeatureEditing: () => {},
}));
vi.mock("./components/useFeatureSelectionLayer", () => ({
  useFeatureSelectionLayer: () => ({ preview: () => {} }),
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
    onInfo,
  }: {
    label: string;
    value: string;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    useEffect(() => {
      if (value) onInfo?.({ width: 1024, height: 1024 });
    }, [value, onInfo]);
    return <input aria-label={label} value={value} readOnly />;
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

// The engine, the games installed and the match.
vi.mock("@/play/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/play/config")),
  usePreferredTarget: () => ({
    target: {
      enginePath: "/e",
      executable: "/e/spring",
      dataDir: "/spring",
    },
    loading: false,
  }),
  useSkirmishAis: () => ({
    ais: [
      { kind: "native", shortName: "NullAI", name: "Null AI" },
      { kind: "native", shortName: "BARb", name: "BARb" },
    ],
    loaded: true,
    failed: false,
  }),
  useLastAi: () => {
    const value = (m.settings["play.lastAi"] as string) ?? "native:BARb";
    return [value, (next: string) => (m.settings["play.lastAi"] = next)];
  },
}));
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => ({ running: false, launch: m.launch }),
}));
vi.mock("@/play/drafts", () => ({
  useSkirmishDraft: () => [{ gameName: "Beta" }],
}));
vi.mock("@/content/compatSettings", () => ({
  useCompatSettings: () => [{}],
}));
const SCAN = {
  data: {
    games: ["Alpha", "Beta"].map((name) => ({
      name,
      primaryArchive: { name: `${name}.sdz` },
      info: {},
    })),
    maps: [],
  },
  error: null,
};
vi.mock("@/content/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/content/config")),
  useUnitsyncScan: () => SCAN,
  useScanTargetSelection: () => ({ selected: undefined }),
  primeGameInfo: async () => ({ options: m.options }),
  primeMapInfo: async (_engine: string, _data: string, map: string) => {
    m.calls.push(`read ${map}`);
    return { options: [], hasRooms: m.rooms, hasMetal: m.rooms };
  },
  primeScan: async () => {
    m.calls.push("scan");
    return {
      maps: [
        {
          name: "Tumbledown 1",
          archives: [{ name: "Tumbledown 1", path: INSTALLED }],
          info: {},
        },
      ],
    };
  },
}));
vi.mock("@/content/bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/content/bindings")),
  contentRescan: async () => {
    m.calls.push("rescan");
  },
}));

beforeEach(() => {
  m.launch.mockImplementation(async () => {
    m.calls.push("launch");
    return { exitCode: 0, signal: null };
  });
});

// The longest wait here took 0.18 seconds on a free machine and 1.6 at macOS's background
// priority, where the slowest of the Compile page's tests took 5.3. Testing Library gives
// up after 1. This is what the page's other tests use.
configure({ asyncUtilTimeout: 15_000 });

afterEach(() => {
  cleanup();
  m.settings = {};
  m.stamp = "1";
  m.exists = false;
  m.calls = [];
  m.formats = [];
  m.tiles = undefined;
  m.features = undefined;
  m.runsGaia = false;
  m.compiled = [];
  m.stamped = [];
  m.options = [];
  m.rooms = false;
  m.stampGate = null;
  m.launch.mockReset();
});

function show() {
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
}

const testPlay = () =>
  screen.getByRole("button", { name: "Test play" }) as HTMLButtonElement;

async function press() {
  await waitFor(() => expect(testPlay().disabled).toBe(false));
  m.calls = [];
  fireEvent.click(testPlay());
}

const ended = () => screen.findByText("The engine exited normally.");

const ALL = [
  "compile",
  "write",
  "package",
  "install",
  "rescan",
  "scan",
  "launch",
];

describe("Test play", () => {
  it("runs every step and starts the scanned map at fixed positions", async () => {
    show();
    await press();
    await ended();
    expect(m.calls).toEqual(ALL);
    const [kind, opts] = m.launch.mock.calls[0];
    expect(kind).toBe("skirmish");
    expect(opts.executable).toBe("/e/spring");
    expect(opts.about).toMatchObject({ game: "Beta" });
    expect(opts.config).toMatchObject({
      mapName: "Tumbledown 1",
      // The Skirmish page's game, until another is picked.
      gameType: "Beta",
      startPosType: 0,
      // Or Splinter Faction places the commanders itself.
      modOptions: { skipplacement: "1" },
      ais: [{ shortName: "BARb", team: 1 }],
      players: [{ team: 0 }],
    });
  });

  it("asks for the map's own metal spots once the map with rooms is scanned", async () => {
    m.options = [
      {
        key: "placementalgo",
        type: "list",
        default: "stratified_random",
        listItems: [{ key: "stratified_random" }, { key: "map_defined" }],
      },
    ];
    m.rooms = true;
    show();
    await press();
    await ended();
    expect(m.calls).toEqual([
      ...ALL.slice(0, -1),
      "read Tumbledown 1",
      "launch",
    ]);
    expect(m.launch.mock.calls[0][1].config.modOptions).toEqual({
      skipplacement: "1",
      placementalgo: "map_defined",
    });
  });

  it("compiles the terrain tiles, and again when one has moved", async () => {
    const page = () => (
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    );
    const tile = { id: "t1", set: "demo", tile: "hill", z: 0, height: 2 };
    m.tiles = [{ ...tile, x: 128 }];
    const { rerender } = render(page());
    await press();
    await ended();
    expect(m.compiled.at(-1)?.tiles).toEqual({
      folder: "/m",
      tiles: m.tiles,
      blend: 32,
    });
    // One replaced under the same name is another map too.
    for (const file of ["tileset.json", "hill.png", "hill.height.png"])
      expect(m.stamped).toContain(`/m/.tiles/demo/${file}`);
    await press();
    await ended();
    expect(m.compiled).toHaveLength(1);

    m.tiles = [{ ...tile, x: 256 }];
    rerender(page());
    await press();
    await ended();
    expect(m.compiled).toHaveLength(2);
    expect(m.compiled[1].tiles).toEqual({
      folder: "/m",
      tiles: m.tiles,
      blend: 32,
    });
  });

  it("sends no tiles when there are none", async () => {
    show();
    await press();
    await ended();
    expect(m.compiled[0].tiles).toBeUndefined();
  });

  it("compiles again only when a source file has changed", async () => {
    show();
    await press();
    await ended();
    await press();
    await waitFor(() => expect(m.calls).toContain("launch"));
    expect(m.calls).not.toContain("compile");
    await ended();
    m.stamp = "2";
    await press();
    await waitFor(() => expect(m.calls).toContain("launch"));
    expect(m.calls[0]).toBe("compile");
  });

  it("compiles vents again only when the map has got Lua since", async () => {
    m.features = [{ name: "GeoVent", x: 8, z: 8, rot: 0 }];
    show();
    await press();
    await ended();
    await press();
    await ended();
    expect(m.compiled).toHaveLength(1);
    m.runsGaia = true;
    await press();
    await ended();
    expect(m.compiled).toHaveLength(2);
    await press();
    await ended();
    expect(m.compiled).toHaveLength(2);
  });

  it("takes one press while it looks for changed source files", async () => {
    show();
    await press();
    await ended();
    let release = () => {};
    m.stampGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await press();
    expect(testPlay().disabled).toBe(true);
    // How the match before ended is not how this one did.
    expect(screen.queryByText("The engine exited normally.")).toBeNull();
    fireEvent.click(testPlay());

    release();
    await ended();
    expect(m.launch).toHaveBeenCalledTimes(2);
  });

  it("replaces its own install without asking", async () => {
    show();
    await press();
    await ended();
    expect(m.settings["mapconv.testInstalls"]).toEqual([INSTALLED]);
    await press();
    await waitFor(() => expect(m.calls).toContain("launch"));
    expect(m.calls).toContain("replace");
    expect(screen.queryByText("Replace m.sdz?")).toBeNull();
  });

  it("asks before replacing an archive it did not install", async () => {
    m.exists = true;
    show();
    await press();
    await screen.findByText("Replace m.sdz?");
    expect(m.calls).not.toContain("replace");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(testPlay().disabled).toBe(false));
    expect(m.calls).not.toContain("launch");
    expect(m.settings["mapconv.testInstalls"]).toBeUndefined();

    await press();
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    await ended();
    expect(m.calls).toContain("replace");
    expect(m.settings["mapconv.testInstalls"]).toEqual([INSTALLED]);
  });

  it("says what is missing when the map cannot be compiled", async () => {
    show();
    await waitFor(() => expect(testPlay().disabled).toBe(false));
    fireEvent.change(screen.getByPlaceholderText("mymap"), {
      target: { value: "" },
    });
    expect(testPlay().disabled).toBe(true);
    fireEvent.focus(testPlay());
    expect((await screen.findByRole("tooltip")).textContent).toMatch(
      /^Still needed to compile: output name\./,
    );
  });

  it("saves the popover's choices", async () => {
    show();
    await waitFor(() => expect(testPlay().disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Test play options" }));
    const popover = screen.getByRole("dialog");
    fireEvent.click(within(popover).getByRole("combobox", { name: /Game/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Alpha" }));
    fireEvent.click(within(popover).getByRole("combobox", { name: /Against/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Null AI" }));
    fireEvent.click(
      within(popover).getByRole("checkbox", { name: "Look around alone" }),
    );
    expect(m.settings["mapconv.testGame"]).toBe("Alpha");
    expect(m.settings["play.lastAi"]).toBe("native:NullAI");
    expect(m.settings["mapconv.testAlone"]).toBe(true);
    fireEvent.keyDown(popover, { key: "Escape" });

    await press();
    await ended();
    expect(m.launch.mock.calls[0][1].config).toMatchObject({
      gameType: "Alpha",
      ais: [],
    });
  });

  it("saves the package format and packages in it", async () => {
    show();
    await press();
    await ended();
    fireEvent.click(screen.getByRole("button", { name: "Package options" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Package format" }));
    fireEvent.click(await screen.findByRole("option", { name: ".sdz" }));
    expect(m.settings["mapconv.packageFormat"]).toBe("sdz");

    fireEvent.click(screen.getByRole("button", { name: "Package" }));
    await waitFor(() => expect(m.formats).toEqual(["sd7", "sdz"]));
    await press();
    await waitFor(() => expect(m.formats).toEqual(["sd7", "sdz", "sdz"]));
    await ended();
  });

  it("stops at a failed step, names it and opens the drawer", async () => {
    m.launch.mockRejectedValue(new Error("no engine there"));
    show();
    await press();
    expect((await screen.findByRole("status")).textContent).toBeTruthy();
    await screen.findByText(/no engine there/);
    expect(screen.getByRole("status").textContent).toBe(
      "Test play stopped at Start the match.",
    );
  });
});
