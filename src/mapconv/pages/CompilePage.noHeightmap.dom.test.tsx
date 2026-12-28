// @vitest-environment happy-dom
/**
 * A map with a ground picture and no heightmap yet, and the heights that one starts with
 * (issue #6700).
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
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

interface ViewProps {
  heightmapPath?: string;
  heightWords?: { words: Uint16Array; width: number; height: number } | null;
  minHeight: number;
  maxHeight: number;
  worldWidth: number;
}

const m = vi.hoisted(() => ({
  suggest: vi.fn(),
  mapinfo: vi.fn(),
  view: null as unknown,
  draft: {} as Record<string, unknown>,
}));

vi.mock("./components/PublishButton", () => ({
  PublishItem: () => null,
  PublishPopover: () => null,
  PublishStatus: () => null,
}));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcPackageList: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: m.mapinfo,
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: m.suggest,
  mcCancel: async () => {},
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
}));
vi.mock("../imageCache", () => ({
  getImageInfo: async (path: string) => {
    const side = path.endsWith("texture.png") ? 1024 : 129;
    return { width: side, height: side, thumb: "" };
  },
  getHeightWords: async () => ({
    words: new Uint16Array(129 * 129).map((_, n) => n),
    width: 129,
    height: 129,
  }),
  invalidateImage: () => {},
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../config", () => {
  const config = [{ defaultCompressionType: 1, lastTextureDir: "" }, () => {}];
  return { useMapconvConfig: () => config };
});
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
vi.mock("../metalGrid", () => {
  const metal = { grid: null, error: null, settled: true };
  return {
    useImageMetalGrid: () => metal,
    readMetalGrid: async () => null,
  };
});
vi.mock("../layers", () => ({
  useCompileLayers: () => [new Set<string>(), () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "" }),
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: () => null,
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: unknown) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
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

const view = () => m.view as ViewProps;
const panel = () => within(screen.getByRole("complementary"));
const typed = (label: string) =>
  (panel().getByLabelText(label) as HTMLInputElement).value;
const heights = () =>
  [/Min height/, /Max height/].map(
    (name) =>
      (panel().getByRole("spinbutton", { name }) as HTMLInputElement).value,
  );
const type = (label: string, value: string) =>
  fireEvent.change(panel().getByLabelText(label), { target: { value } });

async function open(texture = "/m/texture.png", advanced = {}) {
  m.draft = {
    maintexture: texture,
    outDir: "/m",
    outSuffix: "m",
    advanced: { ...defaultAdvanced, ...advanced },
    openSections: ["terrain", "texture", "symmetry"],
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  await act(async () => {});
}

// The library stops waiting after 1 s, which a busy computer can take for what is 20 ms of
// work on an idle one (#7172).
configure({ asyncUtilTimeout: 15_000 });

beforeEach(() => {
  m.view = null;
  m.suggest.mockResolvedValue({});
  m.mapinfo.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("a map with a ground picture and no heightmap", () => {
  it("shows flat ground at 0, where the compiler puts it", async () => {
    await open();
    await waitFor(() => expect(view().worldWidth).toBe(1024));
    expect(view().heightmapPath).toBeUndefined();
    expect(view().heightWords?.width).toBe(129);
    expect(view().heightWords?.words.every((word) => word === 0)).toBe(true);
    expect(view().minHeight).toBe(0);
  });

  it("asks for the picture first when there is none", async () => {
    await open("");
    expect(view()).toBeNull();
    expect(screen.getAllByLabelText("Main texture")).toHaveLength(2);
  });
});

describe("what needs a heightmap", () => {
  it("is said beside Make symmetric", async () => {
    await open();
    await waitFor(() => expect(view().worldWidth).toBe(1024));
    fireEvent.click(panel().getByRole("radio", { name: "Left to right" }));
    const start = await panel().findByRole<HTMLButtonElement>("button", {
      name: "Make symmetric",
    });
    expect(start.disabled).toBe(true);
    panel().getByText("Needs a heightmap, under Terrain.");
    type("Heightmap", "/m/hills.png");
    await waitFor(() => expect(start.disabled).toBe(false));
    expect(panel().queryByText("Needs a heightmap, under Terrain.")).toBeNull();
  });

  it("goes for the Sea level slider, which would set both heights", async () => {
    await open();
    await waitFor(() => expect(view().worldWidth).toBe(1024));
    const slider = () => screen.queryByRole("slider", { name: "Sea level" });
    expect(slider()).toBeNull();
    type("Heightmap", "/m/hills.png");
    await waitFor(() => expect(slider()).not.toBeNull());
  });
});

describe("the heights that a heightmap starts with", () => {
  it("are filled in, so that the ground has hills, and go with Undo", async () => {
    await open();
    type("Heightmap", "/m/hills.png");
    expect(heights()).toEqual(["0", "400"]);
    await waitFor(() => expect(view().maxHeight).toBe(400));
    await waitFor(() =>
      expect(view().heightWords?.words.some((word) => word > 0)).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Undo/ }));
    expect(typed("Heightmap")).toBe("");
    expect(heights()).toEqual(["", ""]);
  });

  it("do not take the place of the author's", async () => {
    await open("/m/texture.png", { minh: "-20", maxh: "90" });
    type("Heightmap", "/m/hills.png");
    expect(heights()).toEqual(["-20", "90"]);
  });

  it("are not given to a map that has a heightmap already", async () => {
    await open("/m/texture.png", { heightmap: "/m/old.png" });
    expect(heights()).toEqual(["", ""]);
  });

  it.each([
    [{}, ["0", "400"]],
    [{ minHeight: -53, maxHeight: 430 }, ["-53", "430"]],
  ])("give way to those of a map beside the picture: %o", async (info, are) => {
    await open("");
    m.suggest.mockResolvedValue({ heightmap: "/n/heightmap.png" });
    // Read after the pictures beside it were found.
    m.mapinfo.mockImplementation(
      () => new Promise((read) => setTimeout(() => read(info), 50)),
    );
    type("Main texture", "/n/texture.png");
    await waitFor(() => expect(typed("Heightmap")).not.toBe(""));
    await waitFor(() => expect(heights()).toEqual(are));
    await act(() => new Promise((done) => setTimeout(done, 80)));
    expect(heights()).toEqual(are);
  });
});
