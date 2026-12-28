// @vitest-environment happy-dom
/**
 * The layer switches on the Compile page's 3D view (issue #6068): the Metal chip
 * is off until a metal map is chosen and says why, shows the spot count once it
 * can, and the choice is saved.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findSpots } from "../metalSpots";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  metal: {
    grid: null as null | { bytes: Uint8Array; width: number; height: number },
    error: null as string | null,
    settled: false,
  },
  layer: vi.fn(),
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
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({ useImageMetalGrid: () => m.metal }));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useMetalLayer", () => ({
  useMetalLayer: (opts: unknown) => m.layer(opts),
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: ({ part }: { part?: string }) => <p>playability {part}</p>,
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
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [{ x: "100", z: "200" }] },
};
const WITH_METAL = {
  ...READY,
  advanced: { ...READY.advanced, metalmap: "/m/metalmap.png" },
};

/** Three spots on a 4 by 4 grid, none touching. */
const THREE_SPOTS = {
  bytes: Uint8Array.from([9, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0]),
  width: 4,
  height: 4,
};

function setup(draft: Record<string, unknown>) {
  m.draft = draft;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
}

const metalButtons = () =>
  screen.getAllByRole("button", {
    name: /^Metal( \d+)?$/,
  }) as HTMLButtonElement[];
/** The chip is the one that can be pressed and is not in the tool rail. The
 *  Metal section's header is a button too, and so is the Metal tool. */
const chip = () => {
  const found = metalButtons().find(
    (b) =>
      b.hasAttribute("aria-pressed") && !b.closest("[data-slot=button-group]"),
  );
  if (!found) throw new Error("no Metal chip");
  return found;
};

afterEach(() => {
  cleanup();
  m.settings = {};
  m.metal = { grid: null, error: null, settled: false };
  m.layer.mockReset();
});

describe("the Metal chip", () => {
  it("is off with no metal map, and its tooltip says to choose one", async () => {
    setup(READY);
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(chip().getAttribute("aria-disabled")).toBe("true");
    expect(chip().textContent).toBe("Metal");
    fireEvent.focus(chip());
    expect(
      (await screen.findAllByText(/Choose a metal map/)).length,
    ).toBeGreaterThan(0);
  });

  it("does not turn on, or save, when pressed with no metal map", () => {
    setup(READY);
    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(m.settings["mapconv.compile.layers"]).toBeUndefined();
  });

  it("stays off while the metal map is read, and when it cannot be", async () => {
    m.settings["mapconv.compile.layers"] = ["metal"];
    setup(WITH_METAL);
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    fireEvent.focus(chip());
    expect(
      (await screen.findAllByText(/Reading the metal map/)).length,
    ).toBeGreaterThan(0);
    cleanup();

    m.metal = { grid: null, error: "bad png", settled: true };
    setup(WITH_METAL);
    fireEvent.focus(chip());
    expect((await screen.findAllByText(/bad png/)).length).toBeGreaterThan(0);
  });

  it("says there is no metal when the map holds none", async () => {
    m.metal = {
      grid: { bytes: new Uint8Array(16), width: 4, height: 4 },
      error: null,
      settled: true,
    };
    setup(WITH_METAL);
    expect(chip().getAttribute("aria-disabled")).toBe("true");
    fireEvent.focus(chip());
    expect(
      (await screen.findAllByText(/The metal map has no metal/)).length,
    ).toBeGreaterThan(0);
  });

  it("shows the spot count, and the choice is saved and read back", () => {
    m.metal = { grid: THREE_SPOTS, error: null, settled: true };
    setup(WITH_METAL);
    expect(chip().textContent).toBe("Metal 3");
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(chip().getAttribute("aria-disabled")).toBeNull();

    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(m.settings["mapconv.compile.layers"]).toEqual(["metal"]);
    expect(m.layer.mock.lastCall?.[0].grid).toBe(THREE_SPOTS);
    expect(m.layer.mock.lastCall?.[0].spots).toHaveLength(3);

    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(m.settings["mapconv.compile.layers"]).toEqual([]);
    expect(m.layer.mock.lastCall?.[0].grid).toBeNull();
  });

  it("gives the metal a second of each spot of the metal map, not its bytes", () => {
    m.metal = { grid: THREE_SPOTS, error: null, settled: true };
    setup({
      ...WITH_METAL,
      mapinfo: { ...WITH_METAL.mapinfo, maxMetal: "2" },
    });
    fireEvent.click(chip());
    const bytes = findSpots(THREE_SPOTS).map((spot) => spot.metal);
    const { spots } = m.layer.mock.lastCall?.[0] ?? {};
    expect(spots).toHaveLength(3);
    // An extractor takes 0.001 of it.
    for (const [i, spot] of spots.entries())
      expect(spot.metal).toBeCloseTo(bytes[i] * 0.002);
  });

  it("comes back on from the saved choice once there is metal to show", () => {
    m.settings["mapconv.compile.layers"] = ["metal"];
    m.metal = { grid: THREE_SPOTS, error: null, settled: true };
    setup(WITH_METAL);
    expect(chip().getAttribute("aria-pressed")).toBe("true");
  });

  it("draws at the form's extractor radius, or the engine's when blank", () => {
    m.metal = { grid: THREE_SPOTS, error: null, settled: true };
    setup(WITH_METAL);
    expect(m.layer.mock.lastCall?.[0].extractorRadius).toBe(500);
    cleanup();
    setup({
      ...WITH_METAL,
      mapinfo: { ...WITH_METAL.mapinfo, extractorRadius: "320" },
    });
    expect(m.layer.mock.lastCall?.[0].extractorRadius).toBe(320);
  });
});

describe("the Metal section", () => {
  const openMetal = () => {
    const header = metalButtons().find((b) => !b.hasAttribute("aria-pressed"));
    if (header) fireEvent.click(header);
  };

  it("holds the metal figures once a metal map is chosen", () => {
    setup(WITH_METAL);
    openMetal();
    expect(
      within(screen.getByRole("complementary")).getByText("playability metal"),
    ).toBeTruthy();
  });

  it("has none with no metal map", () => {
    setup(READY);
    openMetal();
    expect(screen.queryByText("playability metal")).toBeNull();
  });
});
