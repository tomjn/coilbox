// @vitest-environment happy-dom
/**
 * The problems list in the action bar (issue #6097): the count, the list, Show
 * going to the section or tool, and an error turning Package off.
 *
 * The 3D view and the form's file pickers are stand-ins. Each check is tested
 * on its own in `problems.test.ts`, and the reads from disk in Rust.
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
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sectionId } from "../compileSections";
import { type Heights, heightsOf } from "../playability";
import { PROBLEM_SECTIONS, type Problem } from "../problems";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  missing: [] as string[],
  /** What is wrong, in place of what the page finds. */
  problems: null as Problem[] | null,
  size: { width: 1024, height: 1024 },
  /** The texture cannot be read. */
  broken: false,
  decompiled: false,
  /** The ground pictures that were asked about. */
  grounds: [] as unknown[],
  heights: { heights: null as Heights | null, error: null },
  /** What the game's units are, or null while they are read. */
  defs: null as { units: Record<string, object>; moveDefs: [] } | null,
}));

vi.mock("../problems", async (original) => {
  const real = await original<typeof import("../problems")>();
  return {
    ...real,
    findProblems: (inputs: Parameters<typeof real.findProblems>[0]) =>
      m.problems ?? real.findProblems(inputs),
  };
});
vi.mock("../imageCache", () => ({
  getImageInfo: async (path: string) => {
    if (!path.endsWith("texture.png"))
      return { width: 129, height: 129, thumb: "" };
    if (m.broken) throw new Error("broken");
    return { ...m.size, thumb: "" };
  },
  invalidateImage: () => {},
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (key: string, fallback: unknown) => {
      const [value, set] = useState(m.settings[key] ?? fallback);
      return [value, set];
    },
  };
});
vi.mock("../bindings", () => ({
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcReadVentMark: async () => ({
    width: 1,
    height: 1,
    previewWidth: 1,
    previewHeight: 1,
    rgba: btoa("\x00\x00\x00\x00"),
  }),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcCompile: async () => ({ smfPath: "/m/m.smf", outSuffix: "m" }),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteFeatures: async () => ({ path: "/m/coilbox-features.txt" }),
  mcRemoveFeaturePlacer: async () => ({ written: [], removed: [] }),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcInspectProject: async ({ opts }: { opts: { ground?: string } }) => ({
    ...(m.grounds.push(opts.ground) && {}),
    decompiled: m.decompiled,
    images: {},
    mapinfo: { entries: [], teams: [] },
    mirroredMetal: null,
    longFeatureNames: [],
  }),
  mcPackageList: async () => ({
    files: [],
    missing: m.missing,
    compiled: true,
  }),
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
    types: [],
    custom: [],
    customErrors: [],
    gameNames: [],
    readTypes: async () => new Map(),
    typesLoading: false,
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
  useSourceHeights: () => m.heights,
}));
vi.mock("@/content/config", async (original) => {
  const selection = { selected: { enginePath: "/engine", rootPath: "/data" } };
  const games = [{ name: "Alpha", primaryArchive: { name: "alpha.sdz" } }];
  const scan = { data: { games, maps: [], errors: [] }, loading: false };
  return {
    ...(await original<Record<string, unknown>>()),
    useScanTargetSelection: () => selection,
    useUnitsyncScan: () => scan,
    useUnitsyncUnitDataset: () => ({ dataset: null }),
  };
});
vi.mock("@/workshop/config", () => ({
  useUnitDefs: (_e: string, _d: string, archive?: string) =>
    archive && m.defs
      ? { defs: m.defs, defsFor: archive, status: "ready", error: null }
      : { defs: null, defsFor: null, status: "loading", error: null },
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
    onInfo,
  }: {
    label: string;
    value: string;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    useEffect(() => {
      if (value) onInfo?.(m.size);
    }, [value, onInfo]);
    return <input aria-label={label} value={value} readOnly />;
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const LONG = "a".repeat(32);
const GOOD = {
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
};

function show(draft: Record<string, unknown> = GOOD) {
  m.draft = draft;
  const page = () => (
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>
  );
  const { rerender } = render(page());
  return () => rerender(page());
}

const counted = (name: string | RegExp) =>
  screen.findByRole("button", { name }, { timeout: 3000 });
const pack = () =>
  screen.getByRole("button", { name: "Package" }) as HTMLButtonElement;

async function compile() {
  const button = screen.getByRole("button", {
    name: "Compile",
  }) as HTMLButtonElement;
  // Compile waits for the map document to be read.
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(button);
  await screen.findByRole("button", { name: /^Compiled at/ });
}

/** Opens the list and presses Show on the line holding `text`. */
async function showLine(count: string, text: RegExp) {
  fireEvent.click(await counted(count));
  const line = within(screen.getByRole("dialog", { name: "Problems" }))
    .getByText(text)
    .closest("li") as HTMLElement;
  fireEvent.click(within(line).getByRole("button", { name: /^Show / }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Problems" })).toBeNull(),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  m.settings = {};
  m.docText = null;
  m.missing = [];
  m.problems = null;
  m.broken = false;
  m.decompiled = false;
  m.grounds = [];
  m.size = { width: 1024, height: 1024 };
  m.heights = { heights: null, error: null };
  m.defs = null;
  vi.restoreAllMocks();
});

describe("the problems list", () => {
  it("shows nothing for a good map, and leaves Package on", async () => {
    show();
    await compile();
    // Both delays, then the list would be there.
    await new Promise((r) => setTimeout(r, 1200));
    expect(screen.queryByRole("button", { name: /^Problems/ })).toBeNull();
    expect(pack().disabled).toBe(false);
  });

  it("counts the problems and lists them with a Show each", async () => {
    m.missing = ["maps/detail.dds"];
    show({ ...GOOD, mapinfo: { ...GOOD.mapinfo, startRows: [] } });
    const count = await counted("Problems 2");
    // The number is all that shows. The word is for screen readers.
    expect(count.querySelector(".sr-only")?.textContent).toBe("Problems");
    fireEvent.focus(count);
    expect((await screen.findByRole("tooltip")).textContent).toBe("Problems");
    fireEvent.click(count);
    const list = screen.getByRole("dialog", { name: "Problems" });
    expect(within(list).getByText(/fewer than two start/)).toBeTruthy();
    expect(within(list).getByText(/maps\/detail\.dds/)).toBeTruthy();
    expect(
      within(list).getAllByRole("button", { name: /^Show / }),
    ).toHaveLength(2);
    // Each says for which problem it is.
    within(list).getByRole("button", { name: /^Show .*maps\/detail\.dds/ });
    // A warning leaves Package on.
    fireEvent.keyDown(list, { key: "Escape" });
    await compile();
    expect(pack().disabled).toBe(false);
  });

  it("opens the section a problem belongs to", async () => {
    show({ ...GOOD, mapinfo: { ...GOOD.mapinfo, startRows: [] } });
    expect(
      screen.queryByRole("button", { name: "Add start position" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hide the settings" }));
    await showLine("Problems 1", /fewer than two start/);
    expect(
      screen.getByRole("button", { name: "Add start position" }),
    ).toBeTruthy();
  });

  it.each(PROBLEM_SECTIONS)(
    "goes to the shut section %s, and puts the focus there",
    async (section) => {
      m.problems = [{ level: "warning", text: "Wrong.", where: { section } }];
      const scrolled: string[] = [];
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.id);
      };
      show({ ...GOOD, openSections: [] });
      const heading = () =>
        document.getElementById(sectionId(section))?.querySelector("button");
      expect(heading()?.getAttribute("aria-expanded")).toBe("false");
      await showLine("Problems 1", /Wrong/);
      expect(heading()?.getAttribute("aria-expanded")).toBe("true");
      expect(scrolled).toEqual([sectionId(section)]);
      await waitFor(() => expect(document.activeElement).toBe(heading()));
    },
  );

  it("reads the size of the texture while its section is shut", async () => {
    m.size = { width: 1000, height: 1024 };
    show({ ...GOOD, openSections: [] });
    fireEvent.click(await counted(/^Problems/));
    expect(screen.getByText(/Texture is 1000 × 1024px/)).toBeTruthy();
  });

  it("names a texture that cannot be read while its section is shut", async () => {
    m.broken = true;
    show({ ...GOOD, openSections: [] });
    await showLine(
      "Problems 1",
      /The main texture \/m\/texture\.png cannot be read/,
    );
    expect(
      document
        .getElementById(sectionId("texture"))
        ?.querySelector("button")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("turns Package off for an error, and Show picks up its tool", async () => {
    m.docText = JSON.stringify({
      version: 1,
      features: [{ name: LONG, x: 5, z: 5, rot: 0 }],
    });
    show();
    await compile();
    fireEvent.click(screen.getByRole("button", { name: "Hide the settings" }));
    await showLine("Problems 1", /over 31 characters/);
    expect(pack().disabled).toBe(true);
    fireEvent.focus(pack());
    expect((await screen.findByRole("tooltip")).textContent).toBe(
      "Fix the errors in the problems list to package the map.",
    );
    expect(screen.getByRole("heading", { name: "Features" })).toBeTruthy();
    // What Show opened stays after the tool.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("heading", { name: "Features" })).toBeNull();
    expect(screen.getByRole("complementary")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Compile" })
        .getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("warns of a metal spot nothing can be built on, until something can", async () => {
    const land = (at: (x: number) => number) => {
      const words = new Uint16Array(129 * 129).map((_, i) => at(i % 129));
      return {
        heights: heightsOf({ words, width: 129, height: 129 }, 0, 400),
        error: null,
      };
    };
    const units = (maxslope: number) => ({
      units: { mex: { extractsmetal: 0.001, footprintx: 3, maxslope } },
      moveDefs: [] as [],
    });
    const hills = land((x) => (x % 4 < 2 ? 0 : 20000));
    m.docText = JSON.stringify({
      version: 1,
      metalSpots: [{ x: 512, z: 512, metal: 2 }],
    });
    m.heights = hills;
    m.defs = units(10);
    const again = show();
    const gone = () =>
      waitFor(
        () =>
          expect(
            screen.queryByRole("button", { name: /^Problems/ }),
          ).toBeNull(),
        { timeout: 3000 },
      );
    await showLine(
      "Problems 1",
      /Spot 1 at X 512, Z 512 is on ground too steep .* of Alpha\./,
    );
    expect(screen.getByLabelText("Metal spots")).toBeTruthy();
    // Other ground.
    m.heights = land(() => 1000);
    again();
    await gone();
    m.heights = hills;
    again();
    await counted("Problems 1");
    // Another game's extractors.
    m.defs = units(89);
    again();
    await gone();
  });
});

describe("the threshold of an empty field", () => {
  const compression = { ...GOOD, openSections: ["compression"] };
  const threshold = () =>
    screen.getByRole("spinbutton", { name: /Threshold/ }) as HTMLInputElement;
  const inspected = () =>
    waitFor(() => expect(m.grounds).toContain("/m/texture.png"), {
      timeout: 3000,
    });

  it("is 0 for a decompiled map", async () => {
    m.decompiled = true;
    show(compression);
    await waitFor(() => expect(threshold().placeholder).toBe("0"), {
      timeout: 3000,
    });
    expect(threshold().value).toBe("");
    expect(m.grounds).toContain("/m/texture.png");
  });

  it("is 0 for a map with a mark on its ground", async () => {
    m.docText = JSON.stringify({
      version: 1,
      ventMark: "/m/vent.png",
      features: [{ name: "GeoVent", x: 64, z: 64, rot: 0 }],
    });
    show(compression);
    await waitFor(() => expect(threshold().placeholder).toBe("0"));
  });

  it("is that of mapcompile for any other", async () => {
    show(compression);
    await inspected();
    await act(async () => {});
    expect(threshold().placeholder).toBe("0.8");
  });

  it("comes with fewer squares to compare on ground with tones", async () => {
    const count = () =>
      screen.getByRole("spinbutton", {
        name: /Compare count/,
      }) as HTMLInputElement;
    const grass = {
      ...{ id: "grass", picture: ".materials/a.png", tileSize: 512 },
      ...{ angle: 0, detail: "ground" },
    };
    const tones = [
      [1, 1, 1],
      [2, 2, 2],
      [1, 1, 1],
    ];
    const covered = (material: object) =>
      JSON.stringify({
        version: 1,
        materials: { list: [material], cover: "grass" },
      });
    m.docText = covered(grass);
    show(compression);
    await waitFor(() => expect(threshold().placeholder).toBe("0"));
    expect(count().placeholder).toBe("64");
    cleanup();
    m.docText = covered({ ...grass, tones });
    show(compression);
    await waitFor(() => expect(count().placeholder).toBe("8"));
    fireEvent.change(threshold(), { target: { value: "0.5" } });
    expect(count().placeholder).toBe("64");
  });
});
