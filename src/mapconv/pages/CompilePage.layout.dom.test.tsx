// @vitest-environment happy-dom
/**
 * The Compile page with the map as its stage (issue #6067): the sections in a
 * panel beside it, a rail of tools, and the actions in a bar under it with the
 * run's output in a drawer above the bar.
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
import { Pickaxe } from "lucide-react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { MapTool } from "./components/mapTools";
import { MIN_MAP, NARROW } from "./components/previewLayout";

const m = vi.hoisted(() => ({
  compile: vi.fn(),
  pack: vi.fn(),
  save: vi.fn(),
  list: vi.fn(),
  options: vi.fn(),
  layout: vi.fn(),
  docText: null as string | null,
  draft: {} as Record<string, unknown>,
  drag: null as null | {
    onMove: (team: number, pos: { x: number; z: number }) => void;
  },
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", async (importOriginal) => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  MAP_OPTION_TYPES: (await importOriginal<typeof import("../bindings")>())
    .MAP_OPTION_TYPES,
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcImageInfo: async () => ({ width: 1024, height: 1024 }),
  // The heightmap is larger than the map needs. Without this the problems list gains
  // an error of the mock's own a moment after the page opens.
  mcConvertHeightmap: async () => ({ path: "/m/heightmap.png" }),
  mcCancel: async () => {},
  mcCompile: m.compile,
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: m.pack,
  mcPackageList: m.list,
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({ path: "/m/mapinfo.lua", created: true }),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadMapOptions: async () => ({ file: null }),
  mcWriteMapOptions: m.options,
  mcWriteMetalLayout: m.layout,
  mcWriteMapDoc: async (write: { text: string }) => m.save(write.text),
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
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("../layers", () => ({
  useCompileLayers: () => [new Set<string>(), () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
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
  PathField: ({ label, value }: { label: string; value: string }) => (
    <input aria-label={label} value={value} readOnly />
  ),
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: (opts: NonNullable<typeof m.drag>) => {
    m.drag = opts;
  },
}));
// A second tool with a panel, so the rail has something to switch to.
vi.mock("./components/mapTools", async (importOriginal) => {
  const real = await importOriginal<typeof import("./components/mapTools")>();
  const stamp: MapTool = {
    id: "stamp",
    group: "ground",
    hotkey: "A",
    label: "Stamp",
    what: "Stamps the map.",
    icon: Pickaxe,
    panel: () => <p>Stamp tool panel</p>,
  };
  return { ...real, MAP_TOOLS: [...real.MAP_TOOLS, stamp] };
});

const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [{ x: "100", z: "200" }] },
};

function setup(draft: Record<string, unknown> = READY) {
  m.draft = draft;
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
}

const panel = () => within(screen.getByRole("complementary"));
const button = (name: RegExp) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

/** Compile waits for the map document to be read. */
const compileReady = () =>
  waitFor(() =>
    expect(button(/^Compile$/).getAttribute("aria-disabled")).toBeNull(),
  );

// The longest wait here took 0.46 seconds on a free machine and 0.64 at macOS's background
// priority, where the slowest of the Compile page's tests took 5.3. Testing Library gives
// up after 1. This is what the page's other tests use.
configure({ asyncUtilTimeout: 15_000 });

// The command always answers with a promise, and the reset below takes that away.
beforeEach(() => m.list.mockRejectedValue(new Error("not mocked")));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  m.drag = null;
  m.docText = null;
});

describe("the settings panel", () => {
  it("holds every section in order, with what a compile reads last", () => {
    setup();
    const titles = panel()
      .getAllByRole("heading")
      .map((h) => h.textContent);
    expect(titles).toEqual([
      "Map info",
      "Symmetry",
      "Map size",
      "Terrain",
      "Metal",
      "Start positions",
      "Look",
      "Sky and light",
      "Water",
      "Gameplay",
      "Terrain types",
      "Map options",
      "Playability",
      "Files",
      "Other settings",
      "Ground texture",
      "Materials",
      "Automatic ground",
      "Automatic features",
      "Ground detail",
      "Source maps",
      "Output",
      "Compression tuning",
    ]);
  });
});

describe("the settings panel on a page that changes width", () => {
  const WIDTH = "coilbox.lego.width.mapconv.compile.panel";
  let pageWidth = 0;
  let watchers = new Set<() => void>();

  /** happy-dom lays nothing out, so the width is given and told of here. */
  function layOut(width: number) {
    pageWidth = width;
    watchers = new Set();
    vi.stubGlobal("innerWidth", 4000);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private run: () => void) {}
        observe() {
          watchers.add(this.run);
        }
        unobserve() {}
        disconnect() {
          watchers.delete(this.run);
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      () => pageWidth,
    );
    setup();
  }
  const resize = (width: number) =>
    act(() => {
      pageWidth = width;
      for (const run of [...watchers]) run();
    });
  const shown = () => screen.queryByRole("complementary") !== null;
  const edge = () =>
    screen.queryByRole("separator", { name: "Resize the settings panel" });

  it("hides on a narrow page and comes back, at the width it was dragged to", () => {
    localStorage.setItem(WIDTH, "900");
    layOut(2000);
    expect(edge()?.getAttribute("aria-valuenow")).toBe("900");
    resize(NARROW + 100);
    expect(edge()?.getAttribute("aria-valuenow")).toBe(
      String(NARROW + 100 - MIN_MAP),
    );
    resize(NARROW - 1);
    expect(shown()).toBe(false);
    expect(edge()).toBeNull();
    resize(2000);
    expect(shown()).toBe(true);
    expect(edge()?.getAttribute("aria-valuenow")).toBe("900");
    expect(localStorage.getItem(WIDTH)).toBe("900");
  });

  it("opens for a tool on a narrow page, and Escape gives the map its room back", () => {
    layOut(NARROW - 1);
    expect(shown()).toBe(false);
    fireEvent.click(button(/^Stamp$/));
    expect(panel().getByText("Stamp tool panel")).toBeTruthy();
    fireEvent.click(button(/^Hide the settings$/));
    expect(shown()).toBe(false);
    // The tool that is on is chosen again.
    fireEvent.click(button(/^Stamp$/));
    expect(shown()).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(shown()).toBe(false);
  });

  it("opens under the map alone, beside a rail that scrolls", () => {
    layOut(NARROW - 1);
    fireEvent.click(button(/^Stamp$/));
    const settings = screen.getByRole("complementary");
    const parts = [...(settings.parentElement?.children ?? [])];
    // The rail is a column of its own, as high as the map and the settings together.
    expect(parts).toHaveLength(3);
    const [rail] = parts;
    expect(rail.contains(button(/^Undo$/))).toBe(true);
    expect(rail.contains(button(/^Stamp$/))).toBe(true);
    expect([...rail.classList]).toEqual(
      expect.arrayContaining(["row-span-full", "min-h-0", "overflow-y-auto"]),
    );
    expect(settings.classList.contains("col-start-2")).toBe(true);
  });

  it("stays while the author is in one of its fields", () => {
    layOut(2000);
    const field = panel().getAllByRole("textbox")[0];
    field.focus();
    resize(NARROW - 1);
    expect(shown()).toBe(true);
    expect(document.activeElement).toBe(field);
  });

  it("saves a field that is being typed in when Escape hides it with its tool", async () => {
    layOut(NARROW - 1);
    await compileReady();
    fireEvent.click(button(/^Stamp$/));
    fireEvent.click(panel().getByRole("heading", { name: "Map options" }));
    fireEvent.click(button(/^Add option$/));
    fireEvent.click(button(/^Number$/));
    // The closed popover gives focus back, which would leave the field for us.
    await waitFor(() =>
      expect(document.activeElement).toBe(button(/^Add option$/)),
    );
    const key = panel().getByLabelText("Key");
    key.focus();
    fireEvent.change(key, { target: { value: "tide" } });
    fireEvent.keyDown(key, { key: "Escape" });
    expect(shown()).toBe(false);
    await waitFor(() =>
      expect(JSON.parse(m.save.mock.lastCall?.[0]).mapOptions).toMatchObject([
        { key: "tide" },
      ]),
    );
  });

  it("has its button with no map to show", () => {
    setup({ ...READY, maintexture: "" });
    expect(screen.queryByRole("button", { name: /^Slope$/ })).toBeNull();
    const hide = button(/^Hide the settings$/);
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    expect(hide.getAttribute("aria-controls")).toBe("compile-panel");
    fireEvent.click(hide);
    expect(shown()).toBe(false);
    expect(button(/^Show the settings$/).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  it("leaves the tool on when Escape closes a popover", () => {
    setup();
    fireEvent.click(button(/^Stamp$/));
    fireEvent.click(button(/^Package options$/));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(button(/^Stamp$/).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("the tool rail", () => {
  it("switches the tool, shows its panel, and Escape returns to Select", () => {
    setup();
    expect(button(/^Select$/).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("Stamp tool panel")).toBeNull();
    fireEvent.click(button(/^Stamp$/));
    expect(button(/^Stamp$/).getAttribute("aria-pressed")).toBe("true");
    expect(button(/^Select$/).getAttribute("aria-pressed")).toBe("false");
    expect(panel().getByText("Stamp tool panel")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(button(/^Select$/).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("Stamp tool panel")).toBeNull();
  });

  it("shows the settings of a tool that is chosen, and leaves the focus (issue #7417)", () => {
    const scrolled: [string, unknown][] = [];
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, how) {
      if (this.id.startsWith("compile-")) scrolled.push([this.id, how]);
    };
    try {
      setup();
      const top = ["compile-tool", { block: "start" }];
      expect(scrolled).toEqual([]);
      const stamp = button(/^Stamp$/);
      stamp.focus();
      fireEvent.click(stamp);
      expect(scrolled).toEqual([top]);
      expect(document.activeElement).toBe(stamp);
      // Something changed in the panel.
      fireEvent.click(panel().getByRole("heading", { name: "Map options" }));
      expect(scrolled).toEqual([top]);
      fireEvent.click(button(/^Select$/));
      expect(scrolled).toEqual([top]);
      fireEvent.keyDown(document.body, { key: "M" });
      expect(document.querySelector("#compile-tool h2")?.textContent).toBe(
        "Metal",
      );
      expect(scrolled).toEqual([top, top]);
      expect(document.activeElement).toBe(stamp);
    } finally {
      Element.prototype.scrollIntoView = real;
    }
  });

  it("undoes and redoes a dragged start position", async () => {
    setup();
    fireEvent.click(panel().getByRole("heading", { name: "Start positions" }));
    const x = () =>
      (panel().getByLabelText("Team 1 X") as HTMLInputElement).value;
    expect(button(/^Undo$/).disabled).toBe(true);
    act(() => m.drag?.onMove(0, { x: 512, z: 640 }));
    expect(x()).toBe("512");
    fireEvent.click(button(/^Undo$/));
    expect(x()).toBe("100");
    expect(button(/^Undo$/).disabled).toBe(true);
    fireEvent.click(button(/^Redo$/));
    expect(x()).toBe("512");
  });
});

describe("the Files section", () => {
  it("reads its list on opening and again after a compile", async () => {
    const holds = (path: string) =>
      m.list.mockResolvedValue({
        files: [{ path, disk: `/m/${path}`, size: 1, removable: false }],
        missing: [],
        compiled: false,
      });
    holds("before.txt");
    setup();
    expect(m.list).not.toHaveBeenCalled();
    fireEvent.click(panel().getByRole("heading", { name: "Files" }));
    // By what it shows. The problems list reads the same list when it likes, so a count
    // of the reads says nothing about this section.
    await panel().findByText("before.txt");
    holds("after.txt");
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await compileReady();
    fireEvent.click(button(/^Compile$/));
    await panel().findByText("after.txt");
    expect(m.list).toHaveBeenLastCalledWith({ outDir: "/m", outSuffix: "m" });
  });
});

describe("the action bar", () => {
  it("says why compile is off, and Show leads to the field", async () => {
    setup({ ...READY, outDir: "", outSuffix: " " });
    const compile = button(/^Compile$/);
    const why =
      "Still needed to compile: output folder, output name. The problems list in this bar shows where.";
    // A keyboard reaches it and a screen reader reads the reason.
    expect(compile.disabled).toBe(false);
    expect(compile.getAttribute("aria-disabled")).toBe("true");
    const described = compile.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(described)?.textContent).toBe(why);
    fireEvent.click(compile);
    expect(m.compile).not.toHaveBeenCalled();
    fireEvent.focus(compile);
    expect((await screen.findByRole("tooltip")).textContent).toBe(why);
    fireEvent.blur(compile);
    // Nothing is compiled, so these wait for the same.
    fireEvent.focus(button(/^Package$/));
    expect((await screen.findByRole("tooltip")).textContent).toBe(why);

    // The section is shut and the settings are hidden.
    fireEvent.click(panel().getByRole("heading", { name: "Output" }));
    fireEvent.click(button(/^Hide the settings$/));
    expect(screen.queryByPlaceholderText("mymap")).toBeNull();
    fireEvent.click(button(/Problems 2/));
    const line = within(screen.getByRole("dialog", { name: "Problems" }))
      .getByText(/no output name/)
      .closest("li") as HTMLElement;
    fireEvent.click(within(line).getByRole("button", { name: /^Show / }));
    const name = panel().getByPlaceholderText("mymap");
    expect(
      document.getElementById("compile-section-output")?.contains(name),
    ).toBe(true);

    fireEvent.change(name, { target: { value: "valley" } });
    expect(document.getElementById(described)?.textContent).toBe(
      "Still needed to compile: output folder. The problems list in this bar shows where.",
    );
  });

  it("asks for the main texture", () => {
    setup({ ...READY, maintexture: "" });
    expect(document.getElementById("compile-why-not")?.textContent).toBe(
      "Still needed to compile: main texture. The problems list in this bar shows where.",
    );
  });

  it("is on, and says no more than its name, once nothing is missing", async () => {
    setup();
    expect(document.getElementById("compile-why-not")?.textContent).toMatch(
      /^Wait until/,
    );
    await compileReady();
    const compile = button(/^Compile$/);
    expect(compile.getAttribute("aria-describedby")).toBeNull();
    fireEvent.focus(compile);
    expect((await screen.findByRole("tooltip")).textContent).toBe("Compile");
  });

  it("keeps the actions on a compiled map off until there is one", async () => {
    setup();
    await compileReady();
    for (const name of [/^Write$/, /^Package$/])
      expect(button(name).disabled).toBe(true);

    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    fireEvent.click(button(/^Compile$/));
    await waitFor(() => expect(button(/^Package$/).disabled).toBe(false));
    expect(button(/^Write$/).disabled).toBe(false);
    fireEvent.click(button(/^Package options$/));
    expect(button(/Show in folder/).disabled).toBe(false);
    // Install takes the packaged archive.
    expect(button(/^Install$/).disabled).toBe(true);

    m.pack.mockResolvedValue({ path: "/m/m.sdz", files: [] });
    fireEvent.click(button(/^Package$/));
    await waitFor(() => expect(button(/^Install$/).disabled).toBe(false));
  });

  it("opens the output drawer when a compile starts", async () => {
    m.compile.mockReturnValue(new Promise(() => {}));
    setup();
    await compileReady();
    expect(document.getElementById("compile-output")).toBeNull();
    fireEvent.click(button(/^Compile$/));
    expect(document.getElementById("compile-output")).not.toBeNull();
  });

  it("shuts the output drawer after a compile that worked, unless the author opened it", async () => {
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    setup();
    await compileReady();
    const drawer = () => document.getElementById("compile-output");
    fireEvent.click(button(/^Compile$/));
    expect(drawer()).not.toBeNull();
    await waitFor(() => expect(drawer()).toBeNull());
    fireEvent.click(button(/^Compiled at/));
    expect(drawer()).not.toBeNull();
    fireEvent.click(button(/^Compile$/));
    await screen.findByRole("button", { name: /^Compiled at/ });
    expect(drawer()).not.toBeNull();
  });

  it("leaves the output open where a file after the compile failed", async () => {
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    m.options.mockRejectedValueOnce(new Error("disk full"));
    m.docText = JSON.stringify({
      version: 1,
      mapOptions: [{ key: "tide", name: "Tide", type: "bool", def: "1" }],
    });
    setup();
    await compileReady();
    fireEvent.click(button(/^Compile$/));
    await screen.findByRole("button", { name: /^Compiled at/ });
    expect(screen.getByText("disk full")).toBeTruthy();
  });

  it("does not package where the metal layout could not be written", async () => {
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    m.layout.mockResolvedValue({ written: [], kept: null, spots: [] });
    m.docText = JSON.stringify({ version: 1, outputs: { metalLayout: true } });
    setup();
    await compileReady();
    fireEvent.click(button(/^Compile$/));
    await waitFor(() => expect(button(/^Package$/).disabled).toBe(false));
    m.layout.mockRejectedValue(new Error("layout is read only"));
    fireEvent.click(button(/^Package$/));
    await screen.findAllByText("layout is read only");
    await waitFor(() => expect(button(/^Package$/).disabled).toBe(false));
    expect(m.pack).not.toHaveBeenCalled();
  });

  it("opens the output drawer on a failed compile, with the error", async () => {
    let fail: (e: Error) => void = () => {};
    m.compile.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    setup();
    await compileReady();
    fireEvent.click(button(/^Compile$/));
    // Shut it, so the failure is what opens it again.
    fireEvent.click(button(/Compiling/));
    expect(document.getElementById("compile-output")).toBeNull();
    await act(async () => fail(new Error("mapcompile exited with 1")));
    const drawer = document.getElementById("compile-output");
    expect(drawer).not.toBeNull();
    expect(
      within(drawer as HTMLElement).getByText("mapcompile exited with 1"),
    ).toBeTruthy();
    expect(button(/Compile failed/)).toBeTruthy();
  });
});
