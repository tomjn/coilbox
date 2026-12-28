// @vitest-environment happy-dom
/**
 * Recompile from the Decompile page fills the Compile page from the decompiled
 * folder alone (issue #5111), turns clamping off for the heightmap it
 * brought (issue #5110), and writes a mapinfo.lua that starts from the
 * decompiled map's own (issue #5119). The Compile page keeps its fields between visits, so
 * these start with another map's sources already in the draft.
 */

import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  suggest: vi.fn(),
  mapinfo: vi.fn(),
  mapinfoForm: vi.fn(),
  compile: vi.fn(),
  writeMapinfo: vi.fn(),
  draft: {} as Record<string, unknown>,
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcPackageList: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: m.mapinfo,
  mcReadMapinfoForm: m.mapinfoForm,
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: m.suggest,
  mcCancel: async () => {},
  mcCompile: m.compile,
  mcInstallMap: async () => {},
  mcOpenPath: async () => {},
  mcPackMap: async () => {},
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: m.writeMapinfo,
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
}));
// The compile streams its log over a channel, which needs the Tauri runtime.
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
  useWriteRoot: () => ({ path: "" }),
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
// The picker is a native file dialog, so a plain input stands in for it.
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <input
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

const OTHER_MAP = {
  ...defaultAdvanced,
  heightmap: "/other/heightmap.png",
  metalmap: "/other/metalmap.png",
  typemap: "/other/typemap.png",
  minimap: "/other/minimap.png",
  vegmap: "/other/vegmap.png",
  features: "/other/features.txt",
  minh: "200",
  maxh: "800",
};

function setup(dir: string, draftExtra: Record<string, unknown> = {}) {
  m.draft = {
    ...draftExtra,
    maintexture: "/other/texture.png",
    outDir: "/other",
    outSuffix: "other",
    advanced: OTHER_MAP,
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter
        initialEntries={[{ pathname: "/", state: { recompileDir: dir } }]}
      >
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  // A recompiled map has Map info open alone.
  for (const title of ["Ground texture", "Terrain", "Metal", "Source maps"])
    openSection(title);
}

/** The settings panel. Without a preview the map shows two of its fields too. */
const panel = () => within(screen.getByRole("complementary"));
const field = (label: string) =>
  panel().getByLabelText(label) as HTMLInputElement;
const number = (name: RegExp) =>
  screen.getByRole("spinbutton", { name }) as HTMLInputElement;
/** Opens one of the form's sections by its title, if it is shut. */
const openSection = (title: string) => {
  const heading = screen.getByRole("heading", {
    name: new RegExp(`^${title}$`),
  });
  if (heading.closest("button")?.getAttribute("aria-expanded") === "false")
    fireEvent.click(heading);
};
/** Presses Write mapinfo.lua in the bar's Write menu, once a compile is done. */
async function writeMapinfo() {
  const write = screen.getByRole("button", { name: /^Write$/ });
  await waitFor(() =>
    expect((write as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(write);
  fireEvent.click(
    await screen.findByRole("button", { name: /Write mapinfo.lua/ }),
  );
}
const noclampOn = () =>
  screen
    .getByRole("checkbox", { name: /Disable height clamping/ })
    .getAttribute("aria-checked") === "true";

beforeEach(() => {
  m.mapinfoForm.mockResolvedValue({ form: null });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("Recompile over a draft holding another map", () => {
  it("replaces every source and the height range, and turns clamping off", async () => {
    m.suggest.mockResolvedValue({
      heightmap: "/hbh/heightmap.png",
      metalmap: "/hbh/metalmap.png",
      typemap: "/hbh/typemap.png",
      minimap: "/hbh/minimap.png",
      features: "/hbh/features.txt",
    });
    m.mapinfo.mockResolvedValue({ minHeight: -53, maxHeight: 430 });
    setup("/hbh");
    await waitFor(() => {
      expect(field("Heightmap").value).toBe("/hbh/heightmap.png");
    });
    expect(field("Metal map").value).toBe("/hbh/metalmap.png");
    expect(field("Type map").value).toBe("/hbh/typemap.png");
    expect(field("Minimap").value).toBe("/hbh/minimap.png");
    expect(field("Features file").value).toBe("/hbh/features.txt");
    await waitFor(() => {
      expect(number(/Min height/).value).toBe("-53");
    });
    expect(number(/Max height/).value).toBe("430");
    expect(noclampOn()).toBe(true);
  });

  it("leaves a source the folder lacks empty and the range empty without a mapinfo", async () => {
    m.suggest.mockResolvedValue({ heightmap: "/hbh/heightmap.png" });
    m.mapinfo.mockResolvedValue({});
    setup("/hbh");
    await waitFor(() => {
      expect(field("Heightmap").value).toBe("/hbh/heightmap.png");
    });
    openSection("Metal");
    openSection("Source maps");
    expect(field("Metal map").value).toBe("");
    expect(field("Type map").value).toBe("");
    expect(field("Minimap").value).toBe("");
    expect(field("Vegetation map").value).toBe("");
    expect(field("Features file").value).toBe("");
    expect(number(/Min height/).value).toBe("");
    expect(number(/Max height/).value).toBe("");
  });

  it("keeps clamping on when the folder has no heightmap", async () => {
    m.suggest.mockResolvedValue({});
    m.mapinfo.mockResolvedValue({});
    setup("/hbh");
    openSection("Terrain");
    await waitFor(() => {
      expect(field("Heightmap").value).toBe("");
    });
    expect(noclampOn()).toBe(false);
  });

  it("ignores a Recompile lookup that settles after another texture is picked", async () => {
    let settle: (s: Record<string, string>) => void = () => {};
    m.suggest.mockImplementationOnce(
      () => new Promise((resolve) => (settle = resolve)),
    );
    m.suggest.mockResolvedValue({});
    m.mapinfo.mockResolvedValue({ minHeight: -53, maxHeight: 430 });
    setup("/hbh");
    openSection("Terrain");
    fireEvent.change(field("Main texture"), {
      target: { value: "/next/texture.png" },
    });
    await waitFor(() => {
      expect(m.suggest).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      settle({ heightmap: "/hbh/heightmap.png" });
    });
    expect(field("Heightmap").value).toBe("");
    expect(noclampOn()).toBe(false);
  });

  it("turns clamping back on when the mapper picks another heightmap by hand", async () => {
    m.suggest.mockResolvedValue({ heightmap: "/hbh/heightmap.png" });
    m.mapinfo.mockResolvedValue({});
    setup("/hbh");
    openSection("Terrain");
    await waitFor(() => {
      expect(noclampOn()).toBe(true);
    });
    fireEvent.change(field("Heightmap"), {
      target: { value: "/drawn/mine.png" },
    });
    expect(field("Heightmap").value).toBe("/drawn/mine.png");
    expect(noclampOn()).toBe(false);
  });

  it("writes mapinfo.lua starting from the decompiled map's own", async () => {
    m.suggest.mockResolvedValue({ heightmap: "/hbh/heightmap.png" });
    m.mapinfo.mockResolvedValue({});
    m.compile.mockResolvedValue({
      smfPath: "/hbh/hbh.smf",
      outSuffix: "hbh",
    });
    m.writeMapinfo.mockResolvedValue({
      path: "/hbh/mapinfo.lua",
      created: true,
      changed: true,
    });
    setup("/hbh");
    await waitFor(() => {
      expect(field("Heightmap").value).toBe("/hbh/heightmap.png");
    });
    // Compile waits for the map document to be read.
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: /^Compile$/ }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));
    await writeMapinfo();
    await waitFor(() => {
      expect(m.writeMapinfo).toHaveBeenCalledTimes(1);
    });
    expect(m.writeMapinfo.mock.calls[0][0].opts.seedFrom).toBe("/hbh");
  });

  it("starts from no map's mapinfo.lua once another texture is picked", async () => {
    m.suggest.mockResolvedValue({});
    m.mapinfo.mockResolvedValue({});
    m.compile.mockResolvedValue({
      smfPath: "/next/hbh.smf",
      outSuffix: "hbh",
    });
    m.writeMapinfo.mockResolvedValue({
      path: "/hbh/mapinfo.lua",
      created: true,
      changed: true,
    });
    setup("/hbh");
    fireEvent.change(field("Main texture"), {
      target: { value: "/next/texture.png" },
    });
    // Compile waits for the map document to be read.
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: /^Compile$/ }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));
    await writeMapinfo();
    await waitFor(() => {
      expect(m.writeMapinfo).toHaveBeenCalledTimes(1);
    });
    expect(m.writeMapinfo.mock.calls[0][0].opts.seedFrom).toBeUndefined();
  });
});

describe("Recompile and the map's own settings", () => {
  const value = (label: string | RegExp) =>
    (screen.getByLabelText(label) as HTMLInputElement).value;
  /** Another map's fields, left in the saved draft. */
  const LEFTOVER = { mapinfo: { author: "Somebody else", gravity: "55" } };

  it("fills every map info section from the decompiled mapinfo.lua", async () => {
    m.suggest.mockResolvedValue({ heightmap: "/hbh/heightmap.png" });
    m.mapinfo.mockResolvedValue({});
    m.mapinfoForm.mockResolvedValue({
      form: {
        author: "Tester",
        description: null,
        skyColor: [0.5, 0.5, 0.45],
        fogStart: 0.2,
        waterSurfaceAlpha: 0.55,
        waterDamage: 4,
        gravity: 100,
        voidWater: false,
        terrainHardness: 1.5,
        terrainTypes: [{ index: 7, name: "Mud", hardness: null, tank: 0.5 }],
        startPositions: [{ x: 100, z: 200 }, null],
      },
    });
    setup("/hbh", LEFTOVER);
    openSection("Map info");
    await waitFor(() => {
      expect(value("Author")).toBe("Tester");
    });
    expect(m.mapinfoForm).toHaveBeenCalledWith({ dir: "/hbh" });
    expect(value("Description")).toBe("");
    openSection("Sky and light");
    expect(value("Sky colour")).toBe("#808073");
    expect(value("Fog start")).toBe("0.2");
    openSection("Water");
    expect(value("Water opacity")).toBe("0.55");
    openSection("Gameplay");
    expect(value("Gravity")).toBe("100");
    expect(value("Terrain hardness")).toBe("1.5");
    openSection("Terrain types");
    expect(value("Type index")).toBe("7");
    expect(value("Tank speed")).toBe("0.5");
    expect(value("Hardness")).toBe("");
    openSection("Start positions");
    expect(value("Team 1 X")).toBe("100");
    expect(value("Team 1 Z")).toBe("200");
    expect(value("Team 2 X")).toBe("");
  });

  it("leaves the fields empty and says why when the file cannot be read", async () => {
    m.suggest.mockResolvedValue({});
    m.mapinfo.mockResolvedValue({});
    m.mapinfoForm.mockRejectedValue(
      new Error("/hbh/mapinfo.lua: could not evaluate it"),
    );
    setup("/hbh", LEFTOVER);
    expect(
      await screen.findByText(/\/hbh\/mapinfo\.lua: could not evaluate it/),
    ).toBeTruthy();
    openSection("Map info");
    expect(value("Author")).toBe("");
    openSection("Gameplay");
    expect(value("Gravity")).toBe("");
  });

  it("ignores a read that settles after another texture is picked", async () => {
    m.suggest.mockResolvedValue({});
    m.mapinfo.mockResolvedValue({});
    let settle: (r: unknown) => void = () => {};
    m.mapinfoForm.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    setup("/hbh");
    fireEvent.change(field("Main texture"), {
      target: { value: "/next/texture.png" },
    });
    await act(async () => {
      settle({ form: { author: "Tester" } });
    });
    openSection("Map info");
    expect(value("Author")).toBe("");
  });
});

describe("A texture restored from the saved draft", () => {
  it("reads its map's look for the preview without overwriting the heights", async () => {
    m.mapinfo.mockResolvedValue({ minHeight: -53, maxHeight: 430 });
    m.draft = {
      maintexture: "/other/texture.png",
      // The field says how large the texture is.
      openSections: ["mapinfo", "texture", "output", "playability"],
      outDir: "/other",
      outSuffix: "other",
      advanced: OTHER_MAP,
    };
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MemoryRouter>
          <CompilePage />
        </MemoryRouter>
      </PersistentStoreProvider>,
    );
    await waitFor(() => {
      expect(m.mapinfo).toHaveBeenCalledWith({ path: "/other/texture.png" });
    });
    openSection("Terrain");
    expect(number(/Min height/).value).toBe("200");
    expect(number(/Max height/).value).toBe("800");
  });
});
