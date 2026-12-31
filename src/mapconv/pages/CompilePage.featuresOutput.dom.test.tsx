// @vitest-environment happy-dom
/**
 * Writing the placed features into the map file (issue #6082): the Features
 * tool's panel chooses how they are written, the Source maps section's features
 * file gives way while they go in the map file, and Compile writes the file
 * from them, passes it as `-features` and stops on a name the map file cannot
 * hold.
 *
 * The 3D view and the form's file pickers are stand-ins. The writing and the
 * angle conversion are tested in Rust, where the compiler runs.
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
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OverlayFile } from "../bindings";
import type { MapFeature } from "../mapDoc";
import { overlayFile } from "../overlayDisk.testhelper";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  saved: [] as string[],
  written: [] as { folder: string; features: unknown[] }[],
  writeError: null as string | null,
  compiled: [] as { features?: string }[],
  withoutVents: [] as unknown[],
  ventsLeft: false,
  placed: [] as { outDir: string; features: unknown[] }[],
  removed: [] as string[],
  kept: null as string | null,
  overlays: [] as unknown[],
  overlayFiles: [] as OverlayFile[],
  skipped: [] as unknown[],
  reads: 0,
  types: new Map<string, unknown>(),
  left: { places: [] as string[], scripts: [] as string[], runsGaia: false },
  inFeaturesFile: [] as unknown[],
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
  mcCompile: async (args: {
    opts: { features?: string };
    withoutVents?: unknown;
  }) => {
    m.compiled.push(args.opts);
    m.withoutVents.push(args.withoutVents);
    const { ventsLeft } = m;
    return { smfPath: "/m/m.smf", outSuffix: "m", ventsLeft };
  },
  mcWriteFeatures: async (args: { folder: string; features: unknown[] }) => {
    m.written.push(args);
    if (m.writeError) throw new Error(m.writeError);
    return { path: `${args.folder}/coilbox-features.txt` };
  },
  mcWriteFeaturePlacer: async (args: {
    outDir: string;
    features: unknown[];
  }) => {
    m.placed.push(args);
    return {
      written: m.kept ? [] : ["mapconfig/featureplacer/set.lua"],
      removed: [],
      kept: m.kept,
    };
  },
  mcRemoveFeaturePlacer: async ({ outDir }: { outDir: string }) => {
    m.removed.push(outDir);
    return { written: [], removed: [], kept: null };
  },
  mcReadOverlays: async () => ({ files: m.overlayFiles }),
  mcWriteOverlays: async (args: unknown) => {
    m.overlays.push(args);
    return {
      written: ["mapconfig/overlays/oil.lua"],
      removed: [],
      skipped: m.skipped,
    };
  },
  mcResizeLeft: async () => m.left,
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map(() => 1),
  }),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => {
    m.reads += 1;
    return { text: m.docText };
  },
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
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
    games: ["Alpha"],
    gameName: "Alpha",
    chooseGame: () => {},
    set: null,
    unmodelled: [],
    fromFiles: [],
    inFeaturesFile: m.inFeaturesFile,
    types: [],
    custom: [],
    customErrors: [],
    gameNames: [],
    typesLoading: false,
    readTypes: async () => m.types,
    source: null,
  }),
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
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
  useWriteRoot: () => ({ path: "/spring/maps" }),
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
    placeholder,
    disabled,
  }: {
    label: string;
    value: string;
    placeholder?: string;
    disabled?: boolean;
  }) => (
    <input
      aria-label={label}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      readOnly
    />
  ),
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
    features: "/m/own-features.txt",
  },
  mapinfo: { startRows: [] },
};

const rock = (x: number, z: number, rot = 0): MapFeature => ({
  name: "rock",
  x,
  z,
  rot,
});

async function setup(doc?: object) {
  m.draft = READY;
  m.docText = doc ? JSON.stringify(doc) : null;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  // The folder's document is read when the page has its folder.
  await waitFor(() => expect(m.reads).toBeGreaterThan(0));
  await act(async () => {});
  fireEvent.click(screen.getByRole("heading", { name: /^Source maps$/ }));
}

const panel = () => within(screen.getByRole("complementary"));
const featuresField = () =>
  screen.getByRole("textbox", {
    name: "Features file",
  }) as HTMLInputElement;
const compile = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));

/** Open the Features tool, the way the author does from the rail. */
function chooseFeatures() {
  const tool = screen
    .getAllByRole("button", { name: /^Features$/ })
    .find(
      (b) =>
        b.getAttribute("aria-pressed") !== null &&
        b.closest("[data-slot=button-group]"),
    ) as HTMLButtonElement;
  fireEvent.click(tool);
}

const way = (name: string) =>
  panel().getByRole("radio", { name }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  m.settings = {};
  m.saved = [];
  m.written = [];
  m.compiled = [];
  m.placed = [];
  m.removed = [];
  m.kept = null;
  m.overlays = [];
  m.overlayFiles = [];
  m.skipped = [];
  m.writeError = null;
  m.reads = 0;
  m.types = new Map();
  m.left = { places: [], scripts: [], runsGaia: false };
  m.withoutVents = [];
  m.ventsLeft = false;
  m.inFeaturesFile = [];
});

describe("the Write the features choice", () => {
  it("lists the three ways", async () => {
    await setup({ features: [rock(100, 200)] });
    chooseFeatures();
    expect(way("In the map file")).toBeTruthy();
    expect(way("Do not write them")).toBeTruthy();
    expect(way("With Lua, when the match starts").disabled).toBe(false);
  });

  it("starts a project with placed features on the map file", async () => {
    await setup({ features: [rock(100, 200)] });
    chooseFeatures();
    await waitFor(() =>
      expect(way("In the map file").getAttribute("aria-checked")).toBe("true"),
    );
  });

  it("starts a project with no placed features on not writing them", async () => {
    await setup();
    chooseFeatures();
    expect(way("Do not write them").getAttribute("aria-checked")).toBe("true");
  });

  it("saves the choice as outputs.features, and undo takes it back", async () => {
    await setup({ features: [rock(100, 200)] });
    chooseFeatures();
    await waitFor(() =>
      expect(way("In the map file").getAttribute("aria-checked")).toBe("true"),
    );
    fireEvent.click(way("Do not write them"));
    expect(way("Do not write them").getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(m.saved.length).toBeGreaterThan(0));
    expect(JSON.parse(m.saved[m.saved.length - 1]).outputs).toEqual({
      features: "none",
    });
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/ }));
    expect(way("In the map file").getAttribute("aria-checked")).toBe("true");
  });
});

describe("the Features file field in Source maps", () => {
  it("is off and reads from the placed features while they go in the map file", async () => {
    await setup({ features: [rock(100, 200)] });
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    expect(featuresField().value).toBe("");
    expect(featuresField().placeholder).toBe("from the placed features");
  });

  it("keeps the author's file when the features are not written", async () => {
    await setup({
      features: [rock(100, 200)],
      outputs: { features: "none" },
    });
    await waitFor(() => expect(featuresField().disabled).toBe(false));
    expect(featuresField().value).toBe("/m/own-features.txt");
  });

  it("keeps the author's file in a project that places no features", async () => {
    await setup();
    expect(featuresField().disabled).toBe(false);
    expect(featuresField().value).toBe("/m/own-features.txt");
  });
});

describe("the Lua way", () => {
  const features = [rock(100, 200, 90)];
  const lua = { features, outputs: { features: "lua" } };

  it("compiles with no features file and writes the Lua", async () => {
    await setup(lua);
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    expect(featuresField().placeholder).toBe("none, Lua places the features");
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.compiled[0].features).toBeUndefined();
    expect(m.written).toEqual([]);
    expect(m.placed).toEqual([{ outDir: "/m", features }]);
  });

  it("writes them again from the Write menu", async () => {
    await setup(lua);
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    const write = screen.getByRole("button", {
      name: /^Write$/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(write.disabled).toBe(false));
    fireEvent.click(write);
    fireEvent.click(
      screen.getByRole("button", { name: /^Write features Lua$/ }),
    );
    await waitFor(() => expect(m.placed).toHaveLength(2));
  });

  it("says why when an author's file is in the way", async () => {
    m.kept = "set.lua was not written by coilbox";
    await setup(lua);
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    compile();
    expect(
      await screen.findByText("set.lua was not written by coilbox"),
    ).toBeTruthy();
  });

  it("takes the Lua away when another way is chosen", async () => {
    await setup(lua);
    chooseFeatures();
    await waitFor(() =>
      expect(
        way("With Lua, when the match starts").getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(m.removed).toEqual([]);
    fireEvent.click(way("In the map file"));
    await waitFor(() => expect(m.removed).toEqual(["/m"]));
  });
});

describe("Compile", () => {
  it("writes the placed features and passes that file as -features", async () => {
    const features = [rock(100, 200, 90), rock(300, 400, 270)];
    await setup({ features });
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.written).toEqual([{ folder: "/m", features }]);
    expect(m.compiled[0].features).toBe("/m/coilbox-features.txt");
  });

  it("passes the author's own file when the features are not written", async () => {
    await setup({ features: [rock(100, 200)], outputs: { features: "none" } });
    await waitFor(() => expect(featuresField().disabled).toBe(false));
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.written).toEqual([]);
    expect(m.compiled[0].features).toBe("/m/own-features.txt");
  });

  it("passes no features file when the map file is chosen and nothing is placed", async () => {
    await setup({ outputs: { features: "smf" } });
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.written).toEqual([]);
    expect(m.compiled[0].features).toBeUndefined();
  });

  it("stops on a name the map file cannot hold and shows its message", async () => {
    const long = "x".repeat(32);
    m.writeError = `Too long: "${long}" (32 characters). Choose "With Lua"`;
    await setup({ features: [{ name: long, x: 1, z: 2, rot: 0 }] });
    await waitFor(() => expect(featuresField().disabled).toBe(true));
    compile();
    expect(await screen.findByText(new RegExp(long))).toBeTruthy();
    expect(m.compiled).toEqual([]);
  });
});

describe("a long feature that is turned sideways", () => {
  const fence = (rot: number): MapFeature => ({
    name: "Fence",
    x: 100,
    z: 200,
    rot,
  });
  const type = (footprintX: number, footprintZ: number) => ({
    footprintX,
    footprintZ,
    blocking: true,
  });
  const ready = async (doc: object) => {
    m.types = new Map([
      ["fence", type(8, 2)],
      ["rock", type(2, 2)],
    ]);
    await setup(doc);
    await waitFor(() => expect(featuresField().disabled).toBe(true));
  };

  it("is placed by Lua, and the map file has the rest", async () => {
    const features = [fence(0), fence(90), rock(3, 4, 90), fence(180)];
    await ready({ features });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.written).toEqual([
      { folder: "/m", features: [features[0], features[2], features[3]] },
    ]);
    expect(m.placed).toEqual([{ outDir: "/m", features: [features[1]] }]);
    expect(m.compiled[0].features).toBe("/m/coilbox-features.txt");
    await waitFor(() => expect(m.saved.length).toBeGreaterThan(0));
    expect(JSON.parse(m.saved[m.saved.length - 1]).outputs).toEqual({
      turnedFeatures: true,
    });
  });

  it("has no features file where Lua places all there is", async () => {
    await ready({ features: [fence(270)] });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.written).toEqual([]);
    expect(m.compiled[0].features).toBeUndefined();
  });

  it("writes no Lua for square features, or for a type nothing is known of", async () => {
    const features = [rock(1, 2, 90), { ...fence(90), name: "unknown" }];
    await ready({ features });
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    await act(async () => {});
    expect(m.written).toEqual([{ folder: "/m", features }]);
    expect(m.placed).toEqual([]);
    expect(m.removed).toEqual([]);
  });

  it("has its Lua taken away once the project has no features", async () => {
    await setup({ features: [], outputs: { turnedFeatures: true } });
    compile();
    await waitFor(() => expect(m.removed).toEqual(["/m"]));
    expect(m.placed).toEqual([]);
  });

  it("stays in the map file beside an author's list, and the problems say so", async () => {
    m.left.places = ["mapconfig/featureplacer/set.lua"];
    const features = [fence(90)];
    await ready({ features });
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.written).toEqual([{ folder: "/m", features }]);
    expect(m.placed).toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: /problem/i }));
    const said = await screen.findByText(/blocks the wrong ground/);
    expect(said.textContent).toContain("mapconfig/featureplacer/set.lua");
  });

  it("says why when its Lua cannot be written after all", async () => {
    m.kept = "set.lua was not written by coilbox";
    await ready({ features: [fence(90)] });
    compile();
    expect(
      await screen.findByText("set.lua was not written by coilbox"),
    ).toBeTruthy();
  });

  it("leaves the map as it is on Do not write them, until the next compile writes neither", async () => {
    await ready({ features: [fence(0), fence(90)] });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.written).toHaveLength(1);
    await act(async () => {});
    chooseFeatures();
    fireEvent.click(way("Do not write them"));
    await act(async () => {});
    expect(m.removed).toEqual([]);
    compile();
    await waitFor(() => expect(m.removed).toEqual(["/m"]));
    expect(m.compiled).toHaveLength(2);
    expect(m.compiled[1].features).toBe("/m/own-features.txt");
    expect(m.written).toHaveLength(1);
    expect(m.placed).toHaveLength(1);
  });

  it("keeps its Lua when the way goes to Lua and back without a compile", async () => {
    const features = [fence(0), fence(90)];
    await ready({ features });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    await act(async () => {});
    chooseFeatures();
    fireEvent.click(way("With Lua, when the match starts"));
    fireEvent.click(way("In the map file"));
    await waitFor(() => expect(m.placed).toHaveLength(2));
    expect(m.placed[1]).toEqual({ outDir: "/m", features: [features[1]] });
    expect(m.removed).toEqual([]);
  });
});

describe("a geothermal vent", () => {
  const vent: MapFeature = { name: "GeoVent", x: 8, z: 16, rot: 0 };
  const fence: MapFeature = { name: "fence", x: 100, z: 200, rot: 90 };
  const ready = async (doc: object) => {
    m.types = new Map([
      ["fence", { footprintX: 8, footprintZ: 2, blocking: true }],
      ["steam", { footprintX: 1, footprintZ: 1, geoThermal: true }],
    ]);
    await setup(doc);
    await waitFor(() => expect(featuresField().disabled).toBe(true));
  };
  const problems = async () =>
    fireEvent.click(await screen.findByRole("button", { name: /problem/i }));

  it("is placed by Lua beside a turned fence", async () => {
    await ready({ features: [vent, rock(1, 2), fence] });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.placed[0].features).toEqual([vent, fence]);
    expect(m.written).toEqual([{ folder: "/m", features: [rock(1, 2)] }]);
    expect(m.withoutVents).toEqual([undefined]);
  });

  it("stays in the map file of a map with no Lua", async () => {
    await ready({ features: [vent, rock(1, 2)] });
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    await act(async () => {});
    expect(m.written[0].features).toEqual([vent, rock(1, 2)]);
    expect(m.withoutVents).toEqual([{ folder: "/m", features: [rock(1, 2)] }]);
    expect(m.placed).toEqual([]);
    expect(m.removed).toEqual([]);
  });

  it("is placed by Lua where Compile finds that the map runs some", async () => {
    m.ventsLeft = true;
    const steam = { ...vent, name: "Steam" };
    await ready({ features: [vent, rock(1, 2), steam] });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.placed[0].features).toEqual([vent, steam]);
    await waitFor(() => expect(m.saved.length).toBeGreaterThan(0));
    expect(JSON.parse(m.saved[m.saved.length - 1]).outputs).toEqual({
      turnedFeatures: true,
    });
  });

  it("goes with the rest where Lua places everything", async () => {
    const features = [vent, rock(1, 2)];
    await setup({ features, outputs: { features: "lua" } });
    compile();
    await waitFor(() => expect(m.placed).toHaveLength(1));
    expect(m.placed[0].features).toEqual(features);
    expect(m.written).toEqual([]);
    expect(m.withoutVents).toEqual([undefined]);
  });

  it("is a problem where the author's own main.lua is in the way", async () => {
    m.left.scripts = ["LuaGaia/main.lua"];
    m.left.runsGaia = true;
    await ready({ features: [vent] });
    await problems();
    const said = await screen.findByText(/geothermal vent can be missing/);
    expect(said.textContent).toContain("the map has its own LuaGaia/main.lua");
  });

  it("is a problem in a features file of the author's on a map that runs Lua", async () => {
    m.inFeaturesFile = [{ ...vent, name: "geovent" }];
    m.left.runsGaia = true;
    await setup();
    await problems();
    expect(
      await screen.findByText(/they come from a features file of your own/),
    ).toBeTruthy();
  });
});

describe("the point overlays", () => {
  const oil = {
    key: "oil",
    name: "Oil",
    color: "#123456",
    kinds: [{ id: "k1", feature: "seep" }, { id: "k2" }],
    points: [
      { x: 1, z: 2, rot: 90, value: 150, kind: "k1" },
      { x: 3, z: 4, rot: 0, kind: "k2" },
    ],
  };

  it("are written with their features, which nothing else places", async () => {
    await setup({ overlays: [oil] });
    compile();
    await waitFor(() => expect(m.overlays).toHaveLength(1));
    expect(m.overlays).toEqual([
      {
        outDir: "/m",
        project: expect.any(String),
        overlays: [
          {
            id: "oil",
            replaces: null,
            key: "oil",
            name: "Oil",
            points: [
              { x: 1, z: 2, rot: 90, value: 150, feature: "seep" },
              { x: 3, z: 4, rot: 0 },
            ],
          },
        ],
        removed: [],
      },
    ]);
    expect(m.written).toEqual([]);
    expect(m.placed).toEqual([]);
    // A compile that worked closes the Output drawer, so it is opened after the run.
    const write = screen.getByRole<HTMLButtonElement>("button", {
      name: /^Write$/,
    });
    await waitFor(() => expect(write.disabled).toBe(false));
    await act(async () => {});
    const drawer = document.querySelector(
      '[aria-controls="compile-output"]',
    ) as HTMLElement;
    expect(drawer.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(drawer);
    expect(await screen.findByText("Wrote the point overlays")).toBeTruthy();
  });

  it("are written again from the Write menu", async () => {
    await setup({ overlays: [oil] });
    compile();
    await waitFor(() => expect(m.overlays).toHaveLength(1));
    const write = screen.getByRole("button", {
      name: /^Write$/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(write.disabled).toBe(false));
    fireEvent.click(write);
    fireEvent.click(
      screen.getByRole("button", { name: /^Write point overlays$/ }),
    );
    await waitFor(() => expect(m.overlays).toHaveLength(2));
  });

  it("have their files taken away when the last one is deleted", async () => {
    const file = overlayFile("oil", null, { project: "p", overlay: "a" });
    m.overlayFiles = [file];
    await setup({ projectId: "p", deletedOverlays: ["a"] });
    compile();
    await waitFor(() => expect(m.overlays).toHaveLength(1));
    expect(m.overlays[0]).toMatchObject({
      project: "p",
      overlays: [],
      removed: [{ key: "oil", digest: file.digest }],
    });
  });

  it("are left out of a project that never had any", async () => {
    await setup({});
    compile();
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    await act(async () => {});
    expect(m.overlays).toEqual([]);
  });

  it("say which were not written, and why", async () => {
    m.skipped = [
      { index: 0, key: "oil", why: "changed" },
      { index: 1, key: "../up", why: "badKey" },
      { index: 2, key: "gas", why: "repeated" },
    ];
    await setup({ overlays: [oil] });
    compile();
    const said = await screen.findByText(/The overlay oil was not written/);
    expect(said.textContent).toContain("mapconfig/overlays/oil.lua");
    expect(said.textContent).toContain('"../up"');
    expect(said.textContent).toContain("A second overlay with the key gas");
  });
});
