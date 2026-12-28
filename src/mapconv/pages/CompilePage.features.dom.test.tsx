// @vitest-environment happy-dom
/**
 * The Features chip on the Compile page's 3D view (issue #6080): it counts what
 * the project places, says why it is off, lists the types the game has no model
 * for, and hands the features to the preview only while it is on.
 */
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
import type { MapFeatureSet } from "@/lib/mapFeatures/featuresLayer";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  preview: vi.fn(),
  hook: vi.fn(),
  features: {} as Record<string, unknown>,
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
  mcCompile: async () => ({}),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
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
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../useCompileFeatures", () => ({
  useCompileFeatures: (args: unknown) => {
    m.hook(args);
    return m.features;
  },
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
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: unknown) => {
    m.preview(props);
    return null;
  },
}));
vi.mock("@/components/GameIcon", () => ({
  GameIcon: ({ name }: { name: string }) => <i data-testid="icon">{name[0]}</i>,
}));
vi.mock("@/play/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/play/config")>()),
  usePreferredTarget: () => ({ target: null }),
}));
/** The drawer's grid, as the games it is given to offer. */
vi.mock("@/play/pages/components/GamePickerGrid", () => ({
  GamePickerGrid: (props: {
    games: { name: string }[];
    onSelect: (name: string) => void;
  }) =>
    props.games.map((g) => (
      <button key={g.name} type="button" onClick={() => props.onSelect(g.name)}>
        {`Pick ${g.name}`}
      </button>
    )),
}));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => ({}) }));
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
    features: "/m/features.txt",
  },
  mapinfo: { startRows: [] },
};

const SET: MapFeatureSet = {
  placed: [
    { type: "tree", x: 1, z: 2, rotation: 0 },
    { type: "geovent", x: 3, z: 4, rotation: 0 },
    { type: "nosuch", x: 5, z: 6, rotation: 0 },
  ],
  types: new Map(),
  models: new Map(),
};

const placed = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    type: "tree",
    x: i,
    z: 0,
    rotation: 0,
  }));

function features(over: Record<string, unknown> = {}) {
  return {
    placed: placed(3),
    errors: [],
    loading: false,
    games: ["Alpha", "Beta"],
    gameItems: [{ name: "Alpha" }, { name: "Beta" }],
    gameName: "Alpha",
    chooseGame: vi.fn(),
    set: SET,
    unmodelled: ["nosuch", "wreck"],
    fromFiles: [],
    types: [],
    typesLoading: false,
    source: null,
    ...over,
  };
}

function setup() {
  m.draft = READY;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
}

/** The chip, not the Source maps section's field of the same name or the
 *  Features tool in the rail. */
const chip = () => {
  const found = screen
    .getAllByRole("button", { name: /^Features( \d+)?$/ })
    .find(
      (b) =>
        b.hasAttribute("aria-pressed") &&
        !b.closest("[data-slot=button-group]"),
    );
  if (!found) throw new Error("no Features chip");
  return found as HTMLButtonElement;
};
const lastPreview = () =>
  m.preview.mock.lastCall?.[0] as Record<string, unknown>;

afterEach(() => {
  cleanup();
  m.settings = {};
  m.preview.mockReset();
  m.hook.mockReset();
});

describe("the Features chip", () => {
  it("is off with nothing placed, and its tooltip says so", async () => {
    m.features = features({ placed: [], set: null, unmodelled: [] });
    setup();
    expect(chip().getAttribute("aria-disabled")).toBe("true");
    expect(chip().textContent).toBe("Features");
    fireEvent.focus(chip());
    expect(
      (await screen.findAllByText(/places no features/)).length,
    ).toBeGreaterThan(0);
  });

  it("says why when the files could not be read", async () => {
    m.features = features({
      placed: [],
      set: null,
      errors: ["config.lua would not run"],
    });
    setup();
    fireEvent.focus(chip());
    expect(
      (await screen.findAllByText(/config.lua would not run/)).length,
    ).toBeGreaterThan(0);
  });

  it("shows the count and lists the types the game has no model for", async () => {
    m.features = features();
    setup();
    expect(chip().textContent).toBe("Features 3");
    expect(chip().getAttribute("aria-disabled")).toBeNull();
    fireEvent.focus(chip());
    expect(
      (await screen.findAllByText(/No model in Alpha: nosuch, wreck/)).length,
    ).toBeGreaterThan(0);
  });

  it("gives the preview the features only while it is on, and the choice is saved", () => {
    m.features = features();
    setup();
    expect(lastPreview().features).toBeNull();
    expect(m.hook.mock.lastCall?.[0]).toMatchObject({
      folder: "/m",
      featuresFile: "/m/features.txt",
      on: false,
    });

    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(m.settings["mapconv.compile.layers"]).toEqual(["features"]);
    expect(lastPreview().features).toBe(SET);
    expect(m.hook.mock.lastCall?.[0]).toMatchObject({ on: true });

    fireEvent.click(chip());
    expect(lastPreview().features).toBeNull();
  });

  it("asks for posts and leaves the switch to the chip", () => {
    m.features = features();
    setup();
    expect(lastPreview()).toMatchObject({
      featurePosts: true,
      featureSwitch: false,
    });
  });

  it("ends the row with the game to draw from, only while it is on", async () => {
    const chooseGame = vi.fn();
    m.features = features({ chooseGame });
    setup();
    const name = "Game the feature models come from: Alpha";
    expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(chip());
    const game = screen.getByRole("button", { name });
    expect(game.textContent).toContain("Alpha");
    expect(within(game).getByTestId("icon")).toBeTruthy();
    const grass = screen.getByRole("button", { name: "Grass" });
    expect(
      grass.compareDocumentPosition(game) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(game);
    expect(
      screen
        .getAllByRole("button", { name: /^Pick / })
        .map((b) => b.textContent),
    ).toEqual(["Pick Alpha", "Pick Beta"]);
    fireEvent.click(screen.getByRole("button", { name: "Pick Beta" }));
    expect(chooseGame).toHaveBeenCalledWith("Beta");
    expect(screen.queryByRole("button", { name: "Pick Beta" })).toBeNull();
    // Or a keyboard would start again from the top of the page.
    await waitFor(() => expect(document.activeElement).toBe(game));
  });
});
