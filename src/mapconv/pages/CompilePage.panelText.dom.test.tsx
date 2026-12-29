// @vitest-environment happy-dom
/**
 * The words of the settings panel (issue #6699): a label says what a field is, the unit is
 * after the field, and Help opens on a click with the wiki page and the compiler's option.
 */

import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SECTION_KEYS } from "../compileSections";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  openUrl: vi.fn(async () => {}),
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
  mcCancel: async () => {},
  mcResizeLeft: async () => ({
    places: [],
    pictures: [],
    scripts: [],
    detail: false,
  }),
  mcCompile: async () => ({}),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcPackageList: async () => ({ files: [], missing: [] }),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({ path: "/m/mapinfo.lua", created: true }),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadMapOptions: async () => ({ file: null }),
  mcWriteMapOptions: async () => ({ written: [], removed: [], kept: null }),
  mcWriteMapDoc: async () => {},
  mcOpenUrl: m.openUrl,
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
vi.mock("./components/AssetPreview", () => ({
  AssetThumb: () => null,
  AssetPreview: () => null,
}));

const READY = {
  maintexture: "/m/texture.png",
  openSections: SECTION_KEYS,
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
const help = (name: string) =>
  panel().getByRole("button", { name: `Help: ${name}` });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the words of the settings panel", () => {
  it("have no compiler option, no unit and no line of help in a label", () => {
    setup();
    const labels = [
      ...screen.getByRole("complementary").querySelectorAll("label"),
    ];
    const texts = labels.map((label) => label.textContent ?? "");
    expect(texts.some((text) => text.startsWith("Heightmap"))).toBe(true);
    expect(texts.some((text) => text.startsWith("Threshold"))).toBe(true);
    expect(texts.filter((text) => /\(-\w+\)|\(elmos\)/.test(text))).toEqual([]);
    // Where `Field` puts its hint.
    const hints = labels.flatMap((label) => [
      ...label.querySelectorAll("span.leading-snug"),
    ]);
    expect(hints.map((hint) => hint.textContent)).toEqual([]);
    expect(panel().queryByRole("button", { name: /Learn more/ })).toBeNull();
  });

  it("have Help where a field needs more", () => {
    setup();
    const names = panel()
      .getAllByRole("button", { name: /^Help/ })
      .map((button) => button.getAttribute("aria-label")?.slice(6));
    expect(names).toEqual([
      "Map size units to add",
      "Heightmap",
      "Min height and Max height",
      "Metal map",
      "Main texture",
      "Minimap",
      "Mip levels",
      "Automatic features",
      "Detail textures",
      "Close up texture",
      "Detail distribution",
      "Normal map for the whole map",
      "Specular map",
      "Type map",
      "Vegetation map",
      "Shine map",
      "Features file",
      "Compression type",
      "Threshold",
    ]);
  });

  it("have the unit after the field", () => {
    setup();
    const unit = (name: RegExp) =>
      panel().getAllByRole("spinbutton", { name })[0].nextElementSibling
        ?.textContent;
    expect(unit(/^Max height/)).toBe("elmos");
    expect(unit(/^West/)).toBe("units");
    expect(unit(/^Team 1 Z/)).toBe("elmos");
  });
});

describe("Help", () => {
  it("stays shut when the words and the units beside it are clicked", () => {
    setup();
    for (const label of screen
      .getByRole("complementary")
      .querySelectorAll("label")) {
      expect(label.control?.getAttribute("aria-label") ?? "").not.toMatch(
        /^Help/,
      );
    }
    fireEvent.click(panel().getByText("Heightmap"));
    fireEvent.click(panel().getByText("Min height"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens with the compiler's option and the wiki page, and puts the focus on its link", async () => {
    setup();
    fireEvent.click(help("Heightmap"));
    const open = within(
      screen.getByRole("dialog", { name: "Help: Heightmap" }),
    );
    expect(open.getByText(/Compiler option:/).textContent).toBe(
      "Compiler option: -h",
    );
    const link = open.getByRole("button", { name: "Learn more" });
    await waitFor(() => expect(document.activeElement).toBe(link));
    fireEvent.click(link);
    expect(m.openUrl).toHaveBeenCalledWith({
      url: "https://springrts.com/wiki/Mapdev:height",
    });
  });

  it("closes with Escape, gives the focus back and leaves the tool on", async () => {
    setup();
    const tool = screen.getByRole("button", { name: /^Measure/ });
    fireEvent.click(tool);
    expect(tool.getAttribute("aria-pressed")).toBe("true");
    help("Heightmap").focus();
    fireEvent.click(help("Heightmap"));
    const link = screen.getByRole("button", { name: "Learn more" });
    await waitFor(() => expect(document.activeElement).toBe(link));
    fireEvent.keyDown(link, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(help("Heightmap"));
    expect(tool.getAttribute("aria-pressed")).toBe("true");
  });
});
