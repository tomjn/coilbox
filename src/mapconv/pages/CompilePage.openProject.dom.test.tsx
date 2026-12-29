// @vitest-environment happy-dom
/**
 * Opening a project from its card brings back that project's own map info and
 * ground detail, never the previous map's (#6193), and every other setting as
 * the author left it, compiled or not (#6637).
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultGroundDetail } from "../groundDetail";
import { defaultMapinfoDraft } from "../mapinfoForm";
import { type LookSettings, lookPatch, withLook } from "../tileLook";
import { worldOf } from "../worlds";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import ProjectsPage from "./ProjectsPage";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  /** What the map's own files say of its heights. */
  look: {} as { minHeight?: number; maxHeight?: number },
  /** The images in the map's folder, or null when it cannot be read. */
  suggested: {} as Record<string, string> | null,
  picked: "",
  upsert: vi.fn(),
  /** The `coilbox-map.json` of each folder, and the folders it was read from. */
  docs: {} as Record<string, string>,
  read: [] as string[],
  /** The folders whose mapinfo.lua was read, and what each has. */
  formReads: [] as string[],
  info: {} as Record<string, object>,
  written: [] as { outDir: string }[],
  /** The folders a map was compiled into. */
  compiled: [] as string[],
  /** The folders that coilbox's start boxes were taken out of. */
  boxesRemoved: [] as string[],
  /** Folders that are not there. */
  gone: [] as string[],
  /** What runs when the app is asked to close. */
  closing: new Set<() => unknown>(),
}));

vi.mock("@/lib/beforeExit", () => ({
  onBeforeExit: (flush: () => unknown) => {
    m.closing.add(flush);
    return () => m.closing.delete(flush);
  },
}));
vi.mock("@/lib/storedSetting", async (original) => ({
  ...(await original<typeof import("@/lib/storedSetting")>()),
  settingsWritten: async () => {},
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => m.picked }));

vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (p: { skyboxSrc?: string | null }) => (
    <p>sky: {p.skyboxSrc ?? "generated"}</p>
  ),
}));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    // The store the frame would keep, held in the test so a write can be read.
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
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => m.look,
  mcReadMapinfoForm: async ({ dir }: { dir: string }) => {
    m.formReads.push(dir);
    return { form: m.info[dir] ?? null };
  },
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map((path) => {
      const dir = path.replace("/mapinfo.lua", "");
      const there =
        dir === path ||
        m.info[dir] ||
        m.written.some((one) => one.outDir === dir);
      return m.gone.includes(dir) || !there ? null : "1";
    }),
  }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  // Only beside a mapinfo.lua, which a project has in its output folder.
  mcReadSkybox: async ({ path }: { path: string }) => ({
    ...(path === ONE.outDir && { dataUrl: "data:one", name: "One.dds" }),
  }),
  mcSuggestSources: async () => {
    if (!m.suggested) throw new Error("no such folder");
    return m.suggested;
  },
  mcCancel: async () => {},
  mcImageInfo: async ({ path }: { path: string }) => ({
    width: 65,
    height: 65,
    thumb: `data:${path}`,
  }),
  mcHeightField: async () => {
    throw new Error("no backend");
  },
  mcCompile: async ({ outDir }: { outDir: string }) => {
    m.compiled.push(outDir);
    return { smfPath: `${outDir}/m.smf`, outSuffix: "m" };
  },
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcCardPicture: async () => ({ thumbFile: null, thumb: null }),
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async ({ opts }: { opts: { outDir: string } }) => {
    m.written.push(opts);
    return {};
  },
  mcReadMapDoc: async ({ folder }: { folder: string }) => {
    m.read.push(folder);
    return { text: m.docs[folder] ?? null };
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadStartBoxes: async () => ({ boxes: null }),
  mcWriteStartBoxes: async () => ({ written: [], removed: [] }),
  mcRemoveStartBoxes: async ({ outDir }: { outDir: string }) => {
    m.boxesRemoved.push(outDir);
    return { written: [], removed: [] };
  },
  mcWriteMapDoc: async ({ folder, text }: { folder: string; text: string }) => {
    m.docs[folder] = text;
  },
  mcGroundTextures: async () => ({
    layers: [0, 1, 2, 3].map((i) => ({ url: `data:layer${i}` })),
    closeUp: null,
    foreign: [],
  }),
  mcGroundWeights: async () => ({
    distribution: "data:distribution",
    detailNormals: "data:normals",
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
  invoke: async () => {
    throw new Error("no backend");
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
vi.mock("../drafts", async () => {
  const { useState } = await import("react");
  return {
    // The stored draft outlives the page, so it is kept in the test.
    useCompileDraft: () => {
      const [draft, set] = useState(m.draft);
      return [
        draft,
        (next: Record<string, unknown>) => {
          m.draft = next;
          set(next);
        },
      ];
    },
  };
});
vi.mock("../projects", async (importOriginal) => {
  const project = (name: string) => ({
    id: `/maps/${name}`,
    name,
    folderPath: `/maps/${name}`,
    kind: "compile",
    compileOpts: { maintexture: `/maps/${name}/t.png`, outSuffix: name },
  });
  const taken = {
    id: "/maps/Taken",
    name: "Taken",
    folderPath: "/maps/Taken",
    kind: "decompiled",
  };
  return {
    ...(await importOriginal<object>()),
    useMapProjects: () => ({
      projects: [project("One"), project("Two"), taken],
      upsertProject: m.upsert,
      removeProject: () => {},
    }),
  };
});
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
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
// The texture field reads the map's size, which the preview waits for.
vi.mock("./components/PathField", async () => {
  const { useEffect } = await import("react");
  return {
    // The picker is a native dialog, so a plain input stands in for it.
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
      useEffect(() => onInfo?.({ width: 512, height: 512 }), [onInfo]);
      return (
        <input
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    },
  };
});
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

vi.mock("@/content/bindings", () => ({ unitsyncArchiveTree: vi.fn() }));
vi.mock("@/content/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/content/config")),
  useUnitsyncScan: () => ({ data: null, loading: false, error: null }),
  useUnitsyncThumbnails: () => ({ thumbs: {} }),
}));
vi.mock("@/play/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/play/config")),
  usePreferredTarget: () => ({ target: null }),
}));
vi.mock("@/play/pages/components/MapPickerDrawer", () => ({
  MapPickerDrawer: () => null,
}));
vi.mock("./components/PublishButton", () => ({
  PublishItem: () => null,
  PublishPopover: () => null,
  PublishStatus: () => null,
}));
vi.mock("./components/NewProjectDrawer", () => ({
  NewProjectDrawer: () => null,
}));
vi.mock("../imageCache", () => ({
  getImageInfo: async () => ({ width: 512, height: 512, thumb: "" }),
}));

/** The draft before any map was worked on. */
const NO_MAP = {
  maintexture: "",
  outDir: "",
  outSuffix: "",
  advanced: defaultAdvanced,
};

const ONE = {
  maintexture: "/maps/One/t.png",
  outDir: "/maps/One",
  outSuffix: "One",
  advanced: defaultAdvanced,
  mapinfo: {
    ...defaultMapinfoDraft,
    name: "First Map",
    startRows: [{ x: "100", z: "200" }],
  },
  ground: defaultGroundDetail,
};

/**
 * Runs the debounced writes. The timers are faked, so a busy machine cannot
 * make the test read the draft before it is written.
 */
const settle = () => act(() => vi.advanceTimersByTimeAsync(500));

async function open(name: string, outDir = `/maps/${name}`) {
  fireEvent.click(screen.getByRole("link", { name: "projects" }));
  fireEvent.click(screen.getByRole("link", { name }));
  await settle();
  expect(m.draft.outDir).toBe(outDir);
}

const choose = async (folder: string) => {
  if (!screen.queryByLabelText("Output folder"))
    fireEvent.click(screen.getByRole("heading", { name: "Output" }));
  fireEvent.change(screen.getByLabelText("Output folder"), {
    target: { value: folder },
  });
  await settle();
};

const compile = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Compile" }));
  await settle();
  await settle();
};

/** What an author has placed, as `coilbox-map.json` has it. */
const PLACED = JSON.stringify({ groundMarks: [{ picture: "p", x: 1, z: 1 }] });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  m.settings = {};
  m.look = {};
  m.suggested = {};
  m.upsert.mockReset();
  m.docs = {};
  m.read = [];
  m.formReads = [];
  m.info = {};
  m.written = [];
  m.compiled = [];
  m.gone = [];
  m.boxesRemoved = [];
});

/** The browser's Back button, and where the page is. */
function Bar() {
  const navigate = useNavigate();
  return (
    <>
      <Link to="/">projects</Link>
      <button type="button" onClick={() => navigate(-1)}>
        back
      </button>
      <output>{useLocation().pathname}</output>
    </>
  );
}

function app(at: string | { pathname: string; state: unknown }) {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Bar />
      <Routes>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/mapconv/compile" element={<CompilePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const minHeight = () => {
  if (!screen.queryByRole("spinbutton", { name: /Min height/ }))
    fireEvent.click(screen.getByRole("heading", { name: /^Terrain$/ }));
  return screen.getByRole("spinbutton", {
    name: /Min height/,
  }) as HTMLInputElement;
};
const type = (field: HTMLInputElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const advanced = () => m.draft.advanced as typeof defaultAdvanced;

describe("opening a project after another", () => {
  it("shows its own map info, and brings the first one's back", async () => {
    m.draft = ONE;
    render(
      <MemoryRouter initialEntries={["/mapconv/compile"]}>
        <Link to="/">projects</Link>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<CompilePage />} />
        </Routes>
      </MemoryRouter>,
    );
    await settle();

    await open("Two");
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    expect(m.draft.ground).toBeUndefined();

    await open("One");
    expect(m.draft.mapinfo).toEqual(ONE.mapinfo);
    expect(m.draft.ground).toEqual(ONE.ground);
  });

  it.each([
    [undefined, "data:one"],
    ["one.dds", "data:one"],
    ["metal_space.dds", "generated"],
    [null, "generated"],
  ])(
    "shows the sky of its output folder where the form has %s",
    async (raw, sky) => {
      const other = [{ path: ["atmosphere", "skyBox"], raw }];
      m.draft = {
        ...ONE,
        ...(raw !== undefined && { mapinfo: { ...ONE.mapinfo, other } }),
        // The 3D view needs heights.
        advanced: { ...defaultAdvanced, heightmap: "/maps/One/h.png" },
      };
      render(
        <MemoryRouter>
          <CompilePage />
        </MemoryRouter>,
      );
      await settle();
      expect(screen.getByText(`sky: ${sky}`)).toBeTruthy();
    },
  );
});

describe("the open sections of a project (#6699)", () => {
  const opened = () =>
    within(screen.getByRole("complementary"))
      .getAllByRole("heading", { level: 2 })
      .filter((h) => h.closest("button")?.matches("[aria-expanded=true]"))
      .map((h) => h.textContent);
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("heading", { name }));

  it("are its own, and come back after another project and a restart", async () => {
    m.draft = NO_MAP;
    app("/");
    await open("One");
    expect(opened()).toEqual(["Map info"]);
    press("Map info");
    press("Symmetry");
    press("Output");
    await open("Two");
    expect(opened()).toEqual(["Map info"]);
    press("Water");
    await settle();

    cleanup();
    app("/mapconv/compile");
    expect(opened()).toEqual(["Map info", "Water"]);
    await open("One");
    expect(opened()).toEqual(["Symmetry", "Output"]);
    await open("Two");
    expect(opened()).toEqual(["Map info", "Water"]);
  });

  it("are Map info alone for one kept before this", async () => {
    m.draft = { ...ONE, openSections: ["terrain"] };
    const { mapinfo, ground, outDir: _, ...form } = ONE;
    m.settings = {
      "mapconv.projectMapinfo": {
        "/maps/One": { mapinfo, ground, form },
        // A kept form with no map info reads the folder's mapinfo.lua.
        "/maps/Two": { form: { ...form, openSections: ["water", "gone"] } },
      },
    };
    app("/");
    await open("One");
    expect(opened()).toEqual(["Map info"]);
    await open("Two");
    expect(m.formReads).toContain("/maps/Two");
    expect(opened()).toEqual(["Water"]);
  });

  it("do not grow with what Recompile finds beside the texture", async () => {
    m.draft = { ...ONE, openSections: ["output"] };
    m.look = { minHeight: -50, maxHeight: 300 };
    m.suggested = {
      heightmap: "/maps/Taken/heightmap.png",
      metalmap: "/maps/Taken/metalmap.png",
      typemap: "/maps/Taken/typemap.png",
      minimap: "/maps/Taken/minimap.png",
    };
    app({
      pathname: "/mapconv/compile",
      state: { recompileDir: "/maps/Taken" },
    });
    await settle();
    await settle();
    expect(advanced()).toMatchObject({ minh: "-50", ...m.suggested });
    expect(opened()).toEqual(["Map info"]);
  });
});

describe("opening a project that was changed and not compiled (#6637)", () => {
  it("shows the heights the author set, left within the pause", async () => {
    m.draft = NO_MAP;
    app("/");
    await open("One");
    type(minHeight(), "-131");
    await act(() => vi.advanceTimersByTimeAsync(100));
    await open("One");
    expect(minHeight().value).toBe("-131");
  });

  it("keeps a change made just before the app closes", async () => {
    m.draft = NO_MAP;
    app("/");
    await open("One");
    type(minHeight(), "-131");
    for (const flush of m.closing) await act(async () => flush());
    expect(advanced().minh).toBe("-131");
    expect(m.settings["mapconv.projectMapinfo"]).toMatchObject({
      "/maps/One": { form: { advanced: { minh: "-131" } } },
    });
  });

  it("brings back every setting after another project was open", async () => {
    const whole = {
      ...ONE,
      ct: "3",
      groundAfterCompile: "/maps/One",
      mapinfoSeed: "/maps/Source",
      noclampFor: "/maps/One/h.png",
      openSections: ["terrain", "output"],
      advanced: {
        heightmap: "/maps/One/h.png",
        heightFilter: "bilinear",
        metalmap: "/maps/One/m.png",
        typemap: "/maps/One/type.png",
        minimap: "/maps/One/mini.png",
        vegmap: "/maps/One/v.png",
        shinemap: "/maps/One/s.png",
        features: "/maps/One/f.txt",
        mip1: "/maps/One/1.png",
        mip2: "/maps/One/2.png",
        mip3: "/maps/One/3.png",
        maxh: "500",
        minh: "-131",
        th: "0.5",
        ccount: "7",
        noclamp: true,
        smooth: true,
      },
    };
    m.draft = whole;
    app("/mapconv/compile");
    await settle();
    await open("Two");
    expect(advanced()).toMatchObject({ heightmap: "", minh: "", mip3: "" });
    expect(m.draft.mapinfoSeed).toBeNull();
    await open("One");
    expect(m.draft).toEqual(whole);
  });

  it("takes what an older coilbox kept in its draft", async () => {
    m.draft = {
      ...ONE,
      advanced: { ...defaultAdvanced, minh: "-131" },
    };
    app("/");
    await open("One");
    expect(advanced().minh).toBe("-131");
  });

  it("starts from the last compile when nothing else was kept", async () => {
    m.draft = NO_MAP;
    m.settings = {
      "mapconv.projectMapinfo": {
        "/maps/One": { mapinfo: ONE.mapinfo, ground: ONE.ground },
      },
    };
    app("/");
    await open("One");
    expect(m.draft.maintexture).toBe("/maps/One/t.png");
    expect(m.draft.mapinfo).toEqual(ONE.mapinfo);
    expect(m.draft.ground).toEqual(ONE.ground);
  });
});

describe("a project with the look of a world (#6549)", () => {
  const section = () => {
    if (!screen.queryByRole("combobox", { name: "World" }))
      fireEvent.click(screen.getByRole("button", { name: "Sky and light" }));
  };
  const pick = async (name: string) => {
    section();
    fireEvent.click(screen.getByRole("combobox", { name: "World" }));
    fireEvent.click(screen.getByRole("option", { name }));
    await settle();
  };
  const info = () => m.draft.mapinfo as typeof ONE.mapinfo;

  it("gets the author's own back with None, once it was closed", async () => {
    const mapinfo = { ...ONE.mapinfo, waterDamage: "7", skyColor: "#336699" };
    m.draft = { ...ONE, mapinfo };
    app("/mapconv/compile");
    await settle();
    await pick("Barathrum, lava");
    expect(info().waterDamage).toBe("100");
    await open("Two");
    await open("One");
    expect(info().waterDamage).toBe("100");
    await pick("None");
    expect(info().waterDamage).toBe("7");
    expect(info().skyColor).toBe("#336699");
    expect(info().other).toEqual([]);
    // Nothing of that is another project's.
    await open("Two");
    section();
    expect(screen.getByRole("combobox", { name: "World" }).textContent).toBe(
      "None",
    );
  });
});

describe("a project whose look an older coilbox kept (#6549)", () => {
  const lava = worldOf("lava")?.look as LookSettings;
  const info = () => m.draft.mapinfo as typeof ONE.mapinfo;
  const pick = async (name: string) => {
    if (!screen.queryByRole("combobox", { name: "World" }))
      fireEvent.click(screen.getByRole("button", { name: "Sky and light" }));
    fireEvent.click(screen.getByRole("combobox", { name: "World" }));
    fireEvent.click(screen.getByRole("option", { name }));
    await settle();
  };

  it("gets nothing of the project that was open before", async () => {
    m.draft = { ...ONE, mapinfo: { ...ONE.mapinfo, waterDamage: "7" } };
    // It kept no form.
    const mapinfo = withLook(defaultMapinfoDraft, lookPatch(lava, false));
    m.settings = { "mapconv.projectMapinfo": { "/maps/Two": { mapinfo } } };
    m.docs["/maps/Two"] = JSON.stringify({
      tileLook: { set: "", settings: lava, ownGround: true },
    });
    app("/mapconv/compile");
    await settle();
    await pick("Barathrum, lava");
    await open("Two");
    expect(info().waterDamage).toBe("100");
    await pick("None");
    expect(info().waterDamage).toBe("");
    await open("One");
    await pick("None");
    expect(info().waterDamage).toBe("7");
  });

  it("gets its ground back from a match under a world, once it was closed", async () => {
    m.draft = {
      ...ONE,
      ground: undefined,
      mapinfo: withLook(ONE.mapinfo, lookPatch(lava)),
    };
    m.docs["/maps/One"] = JSON.stringify({
      tileLook: { set: "ta-lava", settings: lava },
    });
    app("/mapconv/compile");
    await settle();
    await pick("Gelidus, ice");
    expect(info().groundAmbientColor).toBe("#bababa");
    await open("Two");
    await open("One");
    await pick("None");
    expect(info().groundAmbientColor).toBe("");
    expect(info().other).toEqual([]);
  });
});

describe("choosing the output folder of another project (#6637)", () => {
  const TWO = { ...defaultAdvanced, heightmap: "/maps/Two/h.png", minh: "-2" };
  const keptTwo = {
    "/maps/Two": {
      form: {
        maintexture: "/maps/Two/own.png",
        outSuffix: "Two",
        advanced: TWO,
      },
    },
  };
  const start = async (kept: object) => {
    m.draft = ONE;
    m.settings = { "mapconv.projectMapinfo": kept };
    app("/mapconv/compile");
    await settle();
  };

  it("leaves that project's settings alone", async () => {
    await start(keptTwo);
    await choose("/maps/Two");
    await choose("/maps/One");
    await open("Two");
    expect(m.draft.maintexture).toBe("/maps/Two/own.png");
    expect(advanced()).toEqual(TWO);
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    await open("One");
    expect(m.draft.mapinfo).toEqual(ONE.mapinfo);
  });

  it("keeps what is changed meanwhile for the project it was opened from", async () => {
    await start(keptTwo);
    await choose("/maps/Two");
    type(minHeight(), "-131");
    await settle();
    await open("Two");
    expect(advanced()).toEqual(TWO);
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    await open("One", "/maps/Two");
    expect(advanced().minh).toBe("-131");
    expect(m.draft.mapinfo).toEqual(ONE.mapinfo);
  });

  it("does so for a project with nothing kept but its last compile", async () => {
    await start({});
    await choose("/maps/Two");
    await open("Two");
    expect(m.draft.maintexture).toBe("/maps/Two/t.png");
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
  });

  it("keeps what is changed after a look at an unused folder", async () => {
    await start(keptTwo);
    await choose("/maps/Unused");
    await choose("/maps/One");
    type(minHeight(), "-131");
    await settle();
    await open("Two");
    await open("One");
    expect(advanced().minh).toBe("-131");
  });

  it("stays the project it was opened from once a map is compiled there", async () => {
    await start(keptTwo);
    await choose("/maps/Two");
    await compile();
    expect(m.draft.home).toBe("/maps/One");
    expect(m.upsert.mock.lastCall?.[0].folderPath).toBe("/maps/One");
    type(minHeight(), "-131");
    await settle();
    await open("Two");
    expect(advanced()).toEqual(TWO);
    await open("One", "/maps/Two");
    expect(advanced().minh).toBe("-131");
  });

  it("has what is so of its folder among the problems while Output is shut", async () => {
    const list = () => {
      fireEvent.click(screen.getByRole("button", { name: /Problems/ }));
      const dialog = screen.getByRole("dialog", { name: "Problems" });
      const found = within(dialog)
        .getAllByRole("listitem")
        .map((li) => li.textContent);
      fireEvent.click(screen.getByRole("button", { name: /Problems/ }));
      return found.join("|");
    };
    await start(keptTwo);
    await choose("/maps/Two");
    fireEvent.click(screen.getByRole("heading", { name: "Output" }));
    expect(screen.queryByText(/also the folder of/)).toBeNull();
    expect(list()).toMatch(/Output folder: This is also the folder of Two/);
    // A page that is no project yet, in the folder of one.
    cleanup();
    m.draft = { ...NO_MAP, maintexture: "/new.png", outDir: "/maps/Two" };
    m.draft.home = "";
    app("/mapconv/compile");
    await settle();
    expect(list()).toMatch(
      /Output folder: This is the folder of the map project/,
    );
  });

  it("warns of its own folder that is gone, which stops nothing", async () => {
    m.draft = ONE;
    app("/mapconv/compile");
    await settle();
    // It goes with the page open, so the top of the settings says nothing of it.
    m.gone = ["/maps/One"];
    fireEvent.focus(window);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /Problems/ }));
    expect(
      screen.getAllByText(/Output folder: This folder is not there/),
    ).toHaveLength(1);
    expect(
      screen
        .getByRole("button", { name: "Compile" })
        .getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("says which project has the folder, and stops nothing", async () => {
    await start(keptTwo);
    expect(screen.queryByText(/also the folder of/)).toBeNull();
    await choose("/maps/Two");
    expect(screen.getByText(/also the folder of Two/)).toBeTruthy();
    // One that has chosen a folder has it too.
    await open("One", "/maps/Two");
    await choose("/maps/Both");
    await open("Two");
    await choose("/maps/Both");
    expect(screen.getByText(/also the folder of One/)).toBeTruthy();
  });
});

describe("another output folder (#6641)", () => {
  const settings = () =>
    m.settings["mapconv.projectMapinfo"] as Record<
      string,
      { form: Record<string, unknown> }
    >;
  const start = async () => {
    m.draft = ONE;
    app("/mapconv/compile");
    await settle();
  };

  it.each([false, true])(
    "comes back with every other setting and what was placed, compiled: %s",
    async (compiled) => {
      m.docs = { "/maps/One": PLACED };
      await start();
      await choose("/games/maps");
      expect(m.read.at(-1)).toBe("/maps/One");
      if (compiled) await compile();
      type(minHeight(), "-131");
      await settle();
      await open("Two");
      expect(m.read.at(-1)).toBe("/maps/Two");
      await open("One", "/games/maps");
      expect(m.read.at(-1)).toBe("/maps/One");
      expect(m.draft.home).toBe("/maps/One");
      expect(advanced().minh).toBe("-131");
      expect(m.draft.mapinfo).toEqual(ONE.mapinfo);
      expect(m.draft.ground).toEqual(ONE.ground);
      expect(Object.keys(settings()).sort()).toEqual([
        "/maps/One",
        "/maps/Two",
      ]);
      if (compiled) {
        expect(m.compiled).toEqual(["/games/maps"]);
        expect(m.upsert).toHaveBeenCalledTimes(1);
        expect(m.upsert.mock.lastCall?.[0].folderPath).toBe("/maps/One");
      }
    },
  );

  it("is not noted for a project that has its own", async () => {
    await start();
    await choose("/games/maps");
    await choose("/maps/One");
    expect(settings()["/maps/One"].form).not.toHaveProperty("outDir");
  });

  it("is its own for a project from before", async () => {
    m.settings = {
      "mapconv.projectMapinfo": {
        "/maps/One": {
          mapinfo: ONE.mapinfo,
          form: {
            maintexture: "/old.png",
            outSuffix: "One",
            advanced: { ...defaultAdvanced, minh: "-7" },
          },
        },
      },
    };
    m.draft = NO_MAP;
    app("/");
    await open("One");
    expect(m.draft.maintexture).toBe("/old.png");
    expect(advanced().minh).toBe("-7");
  });

  it("is as it was in a draft from before", async () => {
    m.docs = { "/maps/One": PLACED };
    m.draft = { ...ONE, home: "/maps/One", outDir: "/games/maps" };
    app("/mapconv/compile");
    await settle();
    expect(m.draft.outDir).toBe("/games/maps");
    expect(m.read).toEqual(["/maps/One"]);
  });

  it("starts mapinfo.lua from the project's own, and that is what the page shows", async () => {
    m.info = { "/maps/One": { extractorRadius: 77 } };
    await start();
    await choose("/games/maps");
    expect(m.formReads.at(-1)).toBe("/maps/One");
    await compile();
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Write mapinfo.lua" }));
    await settle();
    expect(m.written.at(-1)).toMatchObject({
      outDir: "/games/maps",
      seedFrom: "/maps/One",
    });
    // The one written last is the start for the next folder, while it is there.
    await choose("/games/next");
    expect(m.formReads.at(-1)).toBe("/games/maps");
    m.gone = ["/games/maps"];
    await choose("/games/third");
    expect(m.formReads.at(-1)).toBe("/maps/One");
  });

  it("is left as it is when it is gone, and nothing is written", async () => {
    await start();
    await choose("/drive/maps");
    type(minHeight(), "-131");
    await settle();
    m.gone = ["/drive/maps"];
    await open("One", "/drive/maps");
    expect(advanced().minh).toBe("-131");
    expect(screen.getByText(/This folder is not there/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Compile" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    await settle();
    expect(m.compiled).toEqual([]);
    // The drive is plugged in, and the author comes back to the window.
    m.gone = [];
    fireEvent.focus(window);
    await settle();
    expect(screen.queryByText(/This folder is not there/)).toBeNull();
    // It goes again with the page open.
    m.gone = ["/drive/maps"];
    await compile();
    expect(m.compiled).toEqual([]);
    expect(screen.getByText(/This folder is not there/)).toBeTruthy();
  });

  it("does not get a map without what was placed while the project's folder is gone", async () => {
    m.docs = { "/maps/One": PLACED };
    await start();
    await choose("/games/maps");
    m.gone = ["/maps/One"];
    const placed = m.docs;
    m.docs = {};
    await open("Two");
    await open("One", "/games/maps");
    const why = /project's folder .* is not there/;
    // At the top of the panel, as the map looks like one with nothing on it.
    expect(screen.getAllByText(why)).toHaveLength(1);
    const button = screen.getByRole("button", { name: "Compile" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    await settle();
    expect(m.compiled).toEqual([]);
    // Back with its drive, it is read before anything is compiled.
    m.gone = [];
    m.docs = placed;
    const reads = m.read.length;
    fireEvent.focus(window);
    await settle();
    expect(m.read.slice(reads)).toContain("/maps/One");
    await compile();
    expect(m.compiled).toEqual(["/games/maps"]);
    // It goes with the page open.
    m.gone = ["/maps/One"];
    await compile();
    expect(m.compiled).toEqual(["/games/maps"]);
    expect(screen.getAllByText(/project's folder .* is not there/).length).toBe(
      1,
    );
  });

  it("keeps the files of another project until a compile", async () => {
    const boxes = JSON.stringify({ outputs: { startBoxes: true } });
    m.docs = { "/maps/One": boxes };
    await start();
    await choose("/maps/Two");
    fireEvent.click(screen.getByRole("button", { name: "Start boxes" }));
    await settle();
    const toggle = () =>
      fireEvent.click(
        screen.getByRole("switch", { name: "Write the Zero-K start box file" }),
      );
    toggle();
    await settle();
    expect(m.boxesRemoved).toEqual([]);
    await compile();
    expect(m.boxesRemoved).toEqual(["/maps/Two"]);
    // From here on they are this project's.
    toggle();
    await settle();
    toggle();
    await settle();
    expect(m.boxesRemoved).toEqual(["/maps/Two", "/maps/Two"]);
  });

  it("shows what a write starts from, and not the folder above", async () => {
    await start();
    await choose("/games/maps");
    expect(m.formReads).not.toContain("/games/maps");
    m.info = { "/games/own": { extractorRadius: 5 } };
    await choose("/games/own");
    expect(m.formReads.at(-1)).toBe("/games/own");
  });

  it("of a listed project is taken over by a compile only, with a word before", async () => {
    const kept = {
      form: {
        maintexture: "/own.png",
        outSuffix: "Two",
        advanced: defaultAdvanced,
      },
    };
    m.settings = { "mapconv.projectMapinfo": { "/maps/Two": kept } };
    m.draft = { ...NO_MAP, maintexture: "/new.png", outSuffix: "new" };
    app("/mapconv/compile");
    await settle();
    await choose("/maps/Two");
    expect(
      screen.getByText(
        /in place of the ones kept for it. What you place on the map is saved in/,
      ),
    ).toBeTruthy();
    expect(settings()["/maps/Two"]).toEqual(kept);
    await open("One");
    await open("Two");
    expect(m.draft.maintexture).toBe("/own.png");
  });

  it("of a listed project keeps that project's card and places after a takeover", async () => {
    m.docs = { "/maps/Two": PLACED };
    m.draft = { ...NO_MAP, maintexture: "/new.png", outSuffix: "new" };
    app("/mapconv/compile");
    await settle();
    await choose("/maps/Two");
    expect(m.read.at(-1)).toBe("/maps/Two");
    expect(m.settings["mapconv.projectMapinfo"]).toBeUndefined();
    await compile();
    expect(m.upsert.mock.lastCall?.[0].folderPath).toBe("/maps/Two");
    expect(settings()["/maps/Two"].form.maintexture).toBe("/new.png");
  });
});

describe("opening a decompiled map again (#6637)", () => {
  /** What is found in the folder is saved after a pause of its own. */
  const openTaken = async () => {
    await open("Taken");
    await settle();
  };

  beforeEach(() => {
    m.draft = NO_MAP;
    m.look = { minHeight: -50, maxHeight: 300 };
    m.suggested = { heightmap: "/maps/Taken/heightmap.png" };
  });

  it("shows the heights the author set, and the sources they took away", async () => {
    app("/");
    await openTaken();
    expect(advanced()).toMatchObject({
      heightmap: "/maps/Taken/heightmap.png",
      minh: "-50",
      noclamp: true,
    });
    type(minHeight(), "-131");
    await settle();
    m.suggested = { ...m.suggested, metalmap: "/maps/Taken/metalmap.png" };
    await open("Two");
    await openTaken();
    expect(advanced()).toMatchObject({
      heightmap: "/maps/Taken/heightmap.png",
      metalmap: "",
      minh: "-131",
      maxh: "300",
      noclamp: true,
    });
    expect(m.draft.mapinfoSeed).toBe("/maps/Taken");
  });

  it("follows heights changed by hand in its mapinfo.lua", async () => {
    app("/");
    await openTaken();
    type(minHeight(), "-131");
    await settle();
    m.look = { minHeight: -70, maxHeight: 900 };
    await open("Two");
    await openTaken();
    // The author typed the first and not the second.
    expect(advanced()).toMatchObject({ minh: "-131", maxh: "900" });
  });

  it("looks for the images again when it was left before they were found", async () => {
    app("/");
    fireEvent.click(screen.getByRole("link", { name: "Taken" }));
    fireEvent.click(screen.getByRole("link", { name: "projects" }));
    await settle();
    await openTaken();
    expect(advanced().heightmap).toBe("/maps/Taken/heightmap.png");
  });

  it("looks for the images again after the folder could not be read", async () => {
    const images = m.suggested;
    m.suggested = null;
    app("/");
    await openTaken();
    expect(advanced().heightmap).toBe("");
    m.suggested = images;
    await openTaken();
    expect(advanced().heightmap).toBe("/maps/Taken/heightmap.png");
  });

  it("does not start Recompile again on the way Back", async () => {
    app({
      pathname: "/mapconv/compile",
      state: { recompileDir: "/maps/Taken" },
    });
    await settle();
    type(minHeight(), "-131");
    fireEvent.click(screen.getByRole("link", { name: "projects" }));
    fireEvent.click(screen.getByRole("button", { name: "back" }));
    await settle();
    expect(screen.getByRole("status").textContent).toBe("/mapconv/compile");
    expect(advanced().minh).toBe("-131");
  });
});

describe("Open from folder", () => {
  const pick = async (folder: string) => {
    m.picked = folder;
    app("/");
    fireEvent.click(screen.getByRole("button", { name: "Open from folder" }));
    await settle();
    return m.upsert.mock.calls[0][0];
  };

  it("leaves a project that is listed the way it is (#6637)", async () => {
    expect(await pick("/maps/One")).toEqual({
      folderPath: "/maps/One",
      name: "One",
      kind: "compile",
    });
  });

  it("finds the settings of a project that was taken off the list", async () => {
    m.settings = {
      "mapconv.projectMapinfo": {
        "/maps/Gone/maps": { form: { maintexture: "/maps/Gone/t.png" } },
      },
    };
    expect(await pick("/maps/Gone")).toMatchObject({
      folderPath: "/maps/Gone",
      kind: "compile",
      outDir: "/maps/Gone/maps",
    });
  });

  it("lists any other folder as a decompiled map", async () => {
    expect(await pick("/maps/New.sdd")).toMatchObject({
      folderPath: "/maps/New.sdd",
      kind: "decompiled",
    });
  });
});
