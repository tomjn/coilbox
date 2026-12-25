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
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => m.look,
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  // Only beside a mapinfo.lua, which a project has in its output folder.
  mcReadSkybox: async ({ path }: { path: string }) => ({
    dataUrl: path === ONE.outDir ? "data:one" : null,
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
  mcCompile: async () => ({}),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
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
vi.mock("../projects", () => {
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
vi.mock("../imageCache", () => ({ getImageInfo: async () => ({ thumb: "" }) }));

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

async function open(name: string) {
  fireEvent.click(screen.getByRole("link", { name: "projects" }));
  fireEvent.click(screen.getByRole("link", { name }));
  await settle();
  expect(m.draft.outDir).toBe(`/maps/${name}`);
}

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

  it("shows the sky named by the mapinfo.lua in its output folder", async () => {
    // The 3D view needs heights.
    m.draft = {
      ...ONE,
      advanced: { ...defaultAdvanced, heightmap: "/maps/One/h.png" },
    };
    render(
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>,
    );
    await settle();
    expect(screen.getByText("sky: data:one")).toBeTruthy();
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
      advanced: {
        heightmap: "/maps/One/h.png",
        heightFilter: "bilinear",
        metalmap: "/maps/One/m.png",
        typemap: "/maps/One/type.png",
        minimap: "/maps/One/mini.png",
        vegmap: "/maps/One/v.png",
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
  const choose = async (folder: string) => {
    fireEvent.change(screen.getByLabelText("Output folder"), {
      target: { value: folder },
    });
    await settle();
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
    await open("One");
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

  it("keeps the settings for the new folder once a map is compiled into it", async () => {
    await start(keptTwo);
    await choose("/maps/Unused");
    expect(m.draft.home).toBe("/maps/One");
    fireEvent.click(screen.getByRole("button", { name: "Compile" }));
    await settle();
    await settle();
    expect(m.draft.home).toBeUndefined();
    type(minHeight(), "-131");
    await settle();
    expect(m.settings["mapconv.projectMapinfo"]).toMatchObject({
      "/maps/One": { form: { advanced: { minh: "" } } },
      "/maps/Unused": { form: { advanced: { minh: "-131" } } },
    });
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
