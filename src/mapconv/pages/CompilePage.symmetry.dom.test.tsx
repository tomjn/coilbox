// @vitest-environment happy-dom
/**
 * The Symmetry section of the Compile page (issue #6072): the diagonal kinds and
 * the quarter turn are off on a map that is not square, the choice is saved to
 * `coilbox-map.json`, the stage is told which axis to draw and names it, and the
 * "Mirror what I place" switch is saved.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  size: { width: 1024, height: 1024 },
  docText: null as string | null,
  extra: {} as object,
  writes: [] as { folder: string; text: string }[],
  axis: vi.fn(),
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
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async (write: { folder: string; text: string }) => {
    m.writes.push(write);
  },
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
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => {} }));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: (opts: unknown) => m.axis(opts),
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
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.(m.size), []);
    return <input aria-label={label} value={value} readOnly />;
  },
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
  mapinfo: { startRows: [] },
};

async function setup(
  size: { width: number; height: number },
  saved: string | null = null,
) {
  m.size = size;
  m.docText = saved && JSON.stringify({ symmetry: saved, ...m.extra });
  m.draft = READY;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  // The document is read once the page has a folder.
  await waitFor(() => expect(m.axis).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "Symmetry" }));
  await screen.findByRole("radiogroup", { name: "Symmetry" });
}

const kind = (name: string) => screen.getByRole("radio", { name });
const lastAxis = () => m.axis.mock.lastCall?.[0].symmetry;

const DIAGONAL = "Diagonal, top left to bottom right";
const OTHER_DIAGONAL = "Diagonal, top right to bottom left";
const SQUARE_ONLY = [DIAGONAL, OTHER_DIAGONAL, "Quarter turn"];
const ANY_SHAPE = ["None", "Left to right", "Top to bottom", "Half turn"];

afterEach(() => {
  cleanup();
  m.settings = {};
  m.writes = [];
  m.axis.mockReset();
});

describe("the symmetry picker on a wide map", () => {
  it("turns off the diagonals and the quarter turn, and leaves the rest", async () => {
    await setup({ width: 2048, height: 1024 });
    for (const name of SQUARE_ONLY) {
      expect(kind(name).getAttribute("aria-disabled")).toBe("true");
    }
    for (const name of ANY_SHAPE) {
      expect(kind(name).getAttribute("aria-disabled")).toBeNull();
    }
  });

  it("says in a tooltip that the kind needs a square map", async () => {
    await setup({ width: 2048, height: 1024 });
    fireEvent.focus(kind(DIAGONAL));
    expect(
      (
        await screen.findAllByText(
          "Needs a square map. This one is 2048 by 1024.",
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it("does not save a choice that is off", async () => {
    await setup({ width: 2048, height: 1024 });
    fireEvent.click(kind("Quarter turn"));
    expect(kind("Quarter turn").getAttribute("aria-checked")).toBe("false");
    expect(kind("None").getAttribute("aria-checked")).toBe("true");
    cleanup();
    expect(m.writes).toEqual([]);
  });

  it("draws no axis for a diagonal saved before the map was resized", async () => {
    await setup({ width: 2048, height: 1024 }, "diagonal");
    expect(lastAxis()).toBe("none");
    expect(screen.queryByText(/^Mirror:/)).toBeNull();
  });
});

describe("the symmetry picker on a square map", () => {
  it("has every kind on", async () => {
    await setup({ width: 1024, height: 1024 });
    for (const name of [...SQUARE_ONLY, ...ANY_SHAPE]) {
      expect(kind(name).getAttribute("aria-disabled")).toBeNull();
    }
  });

  it("saves the choice to the document", async () => {
    await setup({ width: 1024, height: 1024 });
    expect(kind("None").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(kind(DIAGONAL));
    expect(kind(DIAGONAL).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(m.writes.length).toBeGreaterThan(0));
    const saved = m.writes[m.writes.length - 1];
    expect(saved.folder).toBe("/m");
    expect(JSON.parse(saved.text).symmetry).toBe("diagonal");
  });

  it("keeps what else the document holds", async () => {
    m.docText = null;
    await setup({ width: 1024, height: 1024 });
    fireEvent.click(kind("Top to bottom"));
    await waitFor(() => expect(m.writes.length).toBeGreaterThan(0));
    const doc = JSON.parse(m.writes[m.writes.length - 1].text);
    expect(doc).toMatchObject({
      symmetry: "northSouth",
      metalSpots: [],
      startBoxes: [],
      features: [],
    });
  });

  it("shows the saved kind chosen and hands it to the stage", async () => {
    await setup({ width: 1024, height: 1024 }, "otherDiagonal");
    expect(kind(OTHER_DIAGONAL).getAttribute("aria-checked")).toBe("true");
    expect(lastAxis()).toBe("otherDiagonal");
    expect(m.axis.mock.lastCall?.[0].worldWidth).toBe(1024);
  });

  it("changes the stage's axis when another kind is chosen", async () => {
    await setup({ width: 1024, height: 1024 });
    expect(lastAxis()).toBe("none");
    fireEvent.click(kind("Quarter turn"));
    expect(lastAxis()).toBe("quarterTurn");
  });

  it("reads an unknown saved kind as none", async () => {
    await setup({ width: 1024, height: 1024 }, "hexagonal");
    expect(lastAxis()).toBe("none");
    expect(kind("None").getAttribute("aria-checked")).toBe("true");
  });
});

describe("Mirror at an angle", () => {
  const saved = () => JSON.parse(m.writes[m.writes.length - 1].text).symmetry;
  const angle = () =>
    screen.getByRole<HTMLInputElement>("textbox", { name: "Angle" });

  it("starts at 0 on a map of any shape, and takes an angle", async () => {
    await setup({ width: 2048, height: 1024 });
    fireEvent.click(kind("Mirror at an angle"));
    expect(lastAxis()).toBe("line0");
    expect(angle().value).toBe("0");
    expect(screen.queryByText("Terrain tiles get no copies.")).toBeNull();
    for (const [typed, line] of [
      ["22.5", "line22.5"],
      ["180", "line0"],
      ["-10", "line170"],
    ]) {
      fireEvent.change(angle(), { target: { value: typed } });
      fireEvent.blur(angle());
      expect(lastAxis()).toBe(line);
    }
    expect(angle().value).toBe("170");
    expect(screen.getByText("Terrain tiles get no copies.")).toBeTruthy();
    await waitFor(() => expect(saved()).toBe("line170"));
  });

  it("is turned by its end with the Select tool alone", async () => {
    await setup({ width: 1024, height: 1024 }, "line30");
    act(() => m.axis.mock.lastCall?.[0].onTurn?.("line77"));
    expect(lastAxis()).toBe("line77");
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(lastAxis()).toBe("line30");
    fireEvent.click(screen.getAllByRole("button", { name: "Metal" })[0]);
    expect(m.axis.mock.lastCall?.[0].onTurn).toBeUndefined();
  });

  it("says how many copies are outside the map", async () => {
    m.extra = { metalSpots: [{ x: 1900, z: 500, metal: 2 }] };
    await setup({ width: 2048, height: 1024 }, "line30");
    expect(
      screen.getByText("1 copy is outside the map and left out."),
    ).toBeTruthy();
    m.extra = {};
  });
});

describe("the note on the stage", () => {
  it.each([
    ["eastWest", "Mirror: left to right"],
    ["northSouth", "Mirror: top to bottom"],
    ["diagonal", "Mirror: top left to bottom right"],
    ["otherDiagonal", "Mirror: top right to bottom left"],
    ["centre", "Half turn"],
    ["quarterTurn", "Quarter turn"],
    ["line30", "Mirror: at 30°"],
  ])("names %s as %s", async (saved, note) => {
    await setup({ width: 1024, height: 1024 }, saved);
    const stage = screen
      .getAllByText(note)
      .find((el) => el.tagName === "P" && el.className.includes("absolute"));
    expect(stage).toBeTruthy();
  });

  it("is not shown for none", async () => {
    await setup({ width: 1024, height: 1024 });
    expect(document.querySelector("p.absolute")).toBeNull();
  });
});

describe("the Mirror what I place switch", () => {
  const mirror = () =>
    screen.getByRole("switch", { name: "Mirror what I place" });

  it("is on at first", async () => {
    await setup({ width: 1024, height: 1024 });
    expect(mirror().getAttribute("aria-checked")).toBe("true");
  });

  it("is saved when turned off, and read back", async () => {
    await setup({ width: 1024, height: 1024 });
    fireEvent.click(mirror());
    expect(mirror().getAttribute("aria-checked")).toBe("false");
    expect(m.settings["mapconv.compile.mirror"]).toBe(false);
    cleanup();

    await setup({ width: 1024, height: 1024 });
    expect(mirror().getAttribute("aria-checked")).toBe("false");
  });
});
