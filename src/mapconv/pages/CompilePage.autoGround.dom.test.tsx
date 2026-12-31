// @vitest-environment happy-dom
/** The Automatic ground section of the Compile page and the brush that keeps a rule off (issue
 *  #7359): what they do to the document, and what the 3D view, Compile and ground detail are
 *  given. How the view draws the rules is tested in the browser. */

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
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { toBase64 } from "@/lib/base64";
import { RULES_ON } from "../autoGround";
import { type PaintSquares, PLANE } from "../groundPaint";
import { box as roomBox } from "../layoutRooms";
import { emptyMapDoc, type MapDoc, type Material } from "../mapDoc";
import { builtInMaterial } from "../materialEdits";
import type { ShownMaterials } from "../materialLayers";
import type { MaterialsState } from "../useMaterials";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import { AutoGroundSection } from "./components/AutoGroundSection";
import type { PaintBrush } from "./components/usePaintBrush";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  file: null as null | object,
  add: vi.fn(),
  compile: vi.fn(),
  /** What the 3D view is given. */
  view: {} as {
    materials?: ShownMaterials | null;
    rulesOff?: PaintSquares;
    groundPaint?: PaintSquares;
    shoreNear?: Uint8Array | null;
    groundLift?: Float32Array | null;
  },
  /** The files whose stamps Compile looks at. */
  stamped: [] as string[],
  read: vi.fn(),
  readStrokes: vi.fn(),
  images: vi.fn(),
  write: vi.fn(),
  brush: null as null | PaintBrush,
  weights: vi.fn(async (_: object) => ({
    distribution: "",
    detailNormals: "",
  })),
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: m.file }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => {
    m.stamped.push(...paths);
    return { stamps: [] };
  },
  mcCompile: m.compile,
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({ text: m.doc && JSON.stringify(m.doc) }),
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  // The rooms raise all of the land to 50 elmos above the water.
  mcRoomHeights: async () => ({
    heights: toBase64(new Uint8Array(129 * 129 * 2).fill(255)),
    ...{ minHeight: -50, maxHeight: 50 },
  }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcPackageList: async () => ({ files: [], missing: [] }),
  mcListTileSets: async () => ({ sets: [] }),
  mcProjectTiles: async () => ({ sets: [] }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: m.weights,
  mcCleanStrokes: async () => ({ removed: [] }),
  mcReadStrokes: m.readStrokes,
  mcWriteStrokes: m.write,
  mcMirrorPreview: async () => ({
    ...{ picture: "p.png", heights: "mirror-hf.bin" },
    ...{ width: 129, height: 129 },
  }),
  mcMirrorImages: m.images,
  mcCleanPatches: async () => ({ removed: [] }),
  mcAddMaterial: m.add,
  mcCleanMaterials: async () => ({ removed: [] }),
  mcBuiltInMaterials: async () => ({
    pictures: new Proxy({}, { get: (_, kind) => `${String(kind)}.png` }),
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "", lastTaFolder: "" },
    () => {},
  ],
}));
vi.mock("../useCompileFeatures", () => {
  const none = {
    ...{ placed: [], errors: [], loading: false, games: [], gameName: "" },
    ...{ chooseGame: () => {}, set: null, unmodelled: [], fromFiles: [] },
    ...{ types: [], typesLoading: false, source: null, custom: [] },
    ...{ customErrors: [], gameNames: [] },
  };
  return { useCompileFeatures: () => none };
});
vi.mock("../drafts", () => ({ useCompileDraft: () => [m.draft, () => {}] }));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
// The west half is 50 elmos under water, and the east half as much above it.
vi.mock("../sourceHeights", async (original) => {
  const words = Uint16Array.from({ length: 129 * 129 }, (_, n) =>
    n % 129 < 64 ? 0 : 65535,
  );
  const grid = { ...{ width: 129, height: 129 }, words };
  const heights = { ...grid, minHeight: -50, maxHeight: 50 };
  const read = { heights, error: null, words };
  return { ...(await original<object>()), useSourceHeights: () => read };
});
vi.mock("../useReadPictures", async (original) => ({
  ...(await original<object>()),
  readPicture: m.read,
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: typeof m.view) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/usePaintBrush", () => ({
  usePaintBrush: (opts: PaintBrush) => {
    m.brush = opts;
  },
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
vi.mock("./components/PathField", async () => {
  const { useEffect } = await import("react");
  return {
    PathField: ({
      label,
      onInfo,
    }: {
      label: string;
      onInfo?: (info: { width: number; height: number }) => void;
    }) => {
      useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
      return <input aria-label={label} readOnly />;
    },
  };
});

const NAME = "a".repeat(64);
const [ROCK, SAND, SEABED] = (["rock", "sand", "seabed"] as const).map((kind) =>
  builtInMaterial(kind, `.materials/${kind}.png`),
);
const ruled = (more: object = {}) => ({
  ...{ materials: { list: [ROCK, SAND, SEABED] }, autoGround: RULES_ON },
  ...more,
});

configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

async function setup(advanced: object = {}) {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "autoGround", "output"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      ...{ heightmap: "/m/heightmap.png", minh: "-50", maxh: "50" },
      ...advanced,
    },
    mapinfo: { startRows: [] },
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  await waitFor(() => expect(box("Slopes")).toHaveProperty("disabled", false));
}
const section = () =>
  within(document.getElementById("compile-section-autoGround") as HTMLElement);
const box = (name: string) => section().getByRole("checkbox", { name });
const rule = (name: string) => within(section().getByRole("region", { name }));
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
const button = (name: string) => screen.getByRole("button", { name });
/** The document as it was last saved. */
const saved = (): MapDoc | undefined => {
  const text = m.saved.at(-1);
  return text ? JSON.parse(text) : undefined;
};
const compile = async () => {
  m.compile.mockReturnValue(new Promise(() => {}));
  await waitFor(() =>
    expect(button("Compile").getAttribute("aria-disabled")).not.toBe("true"),
  );
  fireEvent.click(button("Compile"));
  await waitFor(() => expect(m.compile).toHaveBeenCalled());
  return m.compile.mock.calls[0][0];
};

beforeEach(() => {
  m.read.mockImplementation(async (_: string, path: string) => ({
    ...{ image: { src: path }, width: 512, height: 512 },
  }));
  m.add.mockImplementation(async ({ builtIn }: { builtIn?: string }) => ({
    ...{ picture: `.materials/${builtIn}.png`, width: 9, height: 9 },
  }));
  m.write.mockResolvedValue({
    ...{ heights: {}, paint: {}, rulesOff: { "0,0": NAME } },
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, {
    doc: null,
    saved: [],
    stamped: [],
    brush: null,
    view: {},
  });
  for (const mock of [m.add, m.compile, m.read, m.write, m.readStrokes])
    mock.mockReset();
  m.images.mockReset();
  m.weights.mockClear();
  vi.unstubAllGlobals();
});

describe("a rule", () => {
  it("is off at first, and copies its material when it is turned on, as one step", async () => {
    await setup();
    for (const name of ["Slopes", "Shore", "Sea bed"])
      expect(box(name).getAttribute("aria-checked")).toBe("false");
    expect(m.view.materials).toBeNull();
    fireEvent.click(box("Slopes"));
    await waitFor(() => expect(saved()?.autoGround?.slopes.on).toBe(true));
    expect(m.add).toHaveBeenCalledExactlyOnceWith({
      ...{ folder: "/m", builtIn: "rock", width: 1024, height: 1024 },
    });
    expect(saved()?.materials).toEqual({ list: [ROCK] });
    await waitFor(() =>
      expect(m.view.materials?.rules).toEqual({
        ...{ materials: [0, -1, -1], slopes: [30, 40], shore: [16, 32] },
      }),
    );
    // Nothing works out the shore for the other rules.
    expect(m.view.shoreNear).toBeNull();
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.autoGround).toBeUndefined());
    await waitFor(() => expect(m.view.materials).toBeNull());
  });

  it("has numbers and a material that the view follows", async () => {
    m.doc = ruled();
    await setup();
    await waitFor(() => expect(m.view.materials?.rules).toBeTruthy());
    const field = rule("Slopes").getByLabelText("Starts at");
    fireEvent.change(field, { target: { value: "95" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(saved()?.autoGround?.slopes.from).toBe(90));
    await waitFor(() =>
      expect(m.view.materials?.rules?.slopes).toEqual([90, 40]),
    );
    fireEvent.click(rule("Slopes").getByRole("combobox", { name: "Material" }));
    fireEvent.click(screen.getByRole("option", { name: "Snow" }));
    await waitFor(() =>
      expect(saved()?.autoGround?.slopes.material).toBe("snow"),
    );
    expect(saved()?.materials?.list.map(({ id }) => id)).toEqual([
      ...["sand", "seabed", "snow"],
    ]);
  });

  it("has the waterline worked out where Shore is on", async () => {
    m.doc = ruled();
    await setup();
    await waitFor(() => expect(m.view.shoreNear).toHaveLength(256 * 256));
    // The two samples at the water are 63 and 64.
    expect(m.view.shoreNear?.[127]).toBe(255);
    expect(m.view.shoreNear?.[20]).toBe(0);
  });

  it("goes by the ground with the rooms on it, as Compile does", async () => {
    const shapes = [roomBox("a", [2, 2, 8, 8])];
    m.doc = { ...ruled(), rooms: { height: 50, shapes } };
    await setup();
    await waitFor(() => expect(m.view.groundLift).toHaveLength(129 * 129));
    expect(m.view.groundLift?.[10]).toBeCloseTo(100, 1);
    expect(m.view.groundLift?.[100]).toBe(0);
    await waitFor(() => expect(m.view.shoreNear).toHaveLength(256 * 256));
    expect(m.view.shoreNear?.some((near) => near > 0)).toBe(false);
  });

  it("cannot be worked out with no Min height, and the section says so", async () => {
    m.doc = ruled();
    await setup({ minh: "" });
    expect(section().getByText(/Needs a Min height/)).toBeTruthy();
    expect((await compile()).materials).toBeUndefined();
  });
});

it("Sea bed says why it does nothing, and only then", () => {
  const materials = { pictures: new Map(), whyNot: null, busy: false };
  const section = (props: { floorIsPainted?: boolean; isDry?: boolean }) => (
    <AutoGroundSection
      doc={{ ...emptyMapDoc(), ...ruled() }}
      materials={{ ...materials, error: null } as unknown as MaterialsState}
      {...{ floorIsPainted: false, isDry: false, needsHeights: false }}
      {...props}
    />
  );
  const { rerender, container } = render(section({}));
  const bed = () => screen.getByRole("checkbox", { name: "Sea bed" });
  expect(bed().getAttribute("aria-checked")).toBe("true");
  expect(container.textContent).not.toMatch(/no ground|sea floor/);
  rerender(section({ isDry: true }));
  expect(screen.getByText("The map has no ground under water.")).toBeTruthy();
  rerender(section({ floorIsPainted: true, isDry: true }));
  expect(screen.getByText(/Off while Paint the sea floor is on/)).toBeTruthy();
  expect(bed().getAttribute("aria-checked")).toBe("false");
  expect(bed()).toHaveProperty("disabled", true);
});

describe("what Compile and ground detail are given", () => {
  it("is the rules, their materials and where they are kept off", async () => {
    const rulesOff = { "0,0": NAME };
    m.doc = ruled({ strokes: { rulesOff } });
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [],
    });
    await setup();
    const asked = await compile();
    expect(asked.materials).toEqual({
      ...{ folder: "/m", rules: RULES_ON, rulesOff },
      list: [ROCK, SAND, SEABED].map(({ id, picture }, n) => ({
        ...{ id, name: ["Rock", "Sand", "Sea bed"][n] },
        ...{ picture, tileSize: 512, angle: 0 },
        ...[{ rough: true }, { tones: SAND.tones }, {}][n],
      })),
    });
    expect(asked.patches).toBeUndefined();
    expect(m.stamped).toContain("/m/.materials/rock.png");
  });
});

describe("Keep a rule off", () => {
  /** A stroke on the first value of the map, with what the brush has. */
  const stroke = async () => {
    await waitFor(() => expect(m.brush?.active).toBe(true));
    await act(async () => {
      const { material, alone } = m.brush as PaintBrush;
      const amounts = new Float32Array(PLANE);
      amounts[0] = 1;
      m.brush?.onStroke({
        ...{ material, alone, amounts: new Map([["0,0", amounts]]) },
      });
    });
  };
  /** How far each rule is kept off there on the view. */
  const shown = () => {
    const square = m.view.rulesOff?.get("0,0") ?? new Uint8Array();
    return Array.from(
      { length: square.length / PLANE },
      (_, n) => square[n * PLANE],
    );
  };

  it("is a stroke with a file of its own, and one step for undo", async () => {
    m.doc = ruled();
    await setup();
    fireEvent.click(button("Paint"));
    fireEvent.click(
      await panel().findByRole("radio", { name: "Keep a rule off" }),
    );
    fireEvent.click(panel().getByRole("radio", { name: "Shore" }));
    expect(m.brush).toMatchObject({ material: "shore", alone: "add" });
    expect(panel().queryByRole("list", { name: "Materials" })).toBeNull();
    await stroke();
    expect(shown()).toEqual([0, 255]);
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({ rulesOff: { "0,0": NAME } }),
    );
    expect(Object.keys(m.write.mock.calls[0][0])).toEqual([
      ...["folder", "rulesOff"],
    ]);
    fireEvent.click(panel().getByRole("radio", { name: "Let it back in" }));
    expect(m.brush?.alone).toBe("take");
    await stroke();
    await waitFor(() => expect(saved()?.strokes).toBeUndefined());
    expect(shown()).toEqual([]);
  });

  it("offers only the rules that are on, and nothing where none is", async () => {
    m.doc = ruled({
      autoGround: { ...RULES_ON, slopes: { ...RULES_ON.slopes, on: false } },
    });
    await setup();
    fireEvent.click(button("Paint"));
    const way = () => panel().getByRole("radio", { name: "Keep a rule off" });
    await waitFor(() => expect(way()).toHaveProperty("disabled", false));
    fireEvent.click(way());
    expect(m.brush?.material).toBe("shore");
    expect(panel().getByRole("radio", { name: "Slopes" })).toHaveProperty(
      ...(["disabled", true] as const),
    );
    fireEvent.click(box("Shore"));
    await waitFor(() => expect(m.brush?.material).toBe("seaBed"));
    fireEvent.click(box("Sea bed"));
    await waitFor(() => expect(way()).toHaveProperty("disabled", true));
    expect(m.brush?.material).toBe("sand");
    expect(m.brush?.alone).toBeUndefined();
  });

  it("is in the problems list where a square of it cannot be read", async () => {
    m.doc = ruled({ strokes: { rulesOff: { "0,0": NAME } } });
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "rulesOff", key: "0,0", why: "it is not there" }],
    });
    await setup();
    fireEvent.click(await screen.findByRole("button", { name: /^Problems/ }));
    expect(
      await screen.findByText(/Automatic ground is kept off cannot be read/),
    ).toBeTruthy();
  });
});

describe("Make symmetric", () => {
  const [PAINT, OFF, NEW_PAINT, NEW_OFF] = ["b", "c", "d", "e"].map((letter) =>
    letter.repeat(64),
  );
  const start = async () => {
    m.doc = ruled({
      symmetry: "eastWest",
      strokes: {
        ...{ order: ["sand"], paint: { "0,0": PAINT } },
        rulesOff: { "0,0": OFF },
        featuresOff: { "0,0": OFF },
      },
    });
    m.readStrokes.mockImplementation(async (asked: object) => ({
      ...{ file: "strokes.bin", damaged: [] },
      squares: ["paint", "rulesOff", "featuresOff"]
        .filter((of) => of in asked)
        .map((of) => ({ of, key: "0,0", bytes: PLANE })),
    }));
    const squares = new Uint8Array(3 * PLANE);
    squares[0] = 100;
    squares[PLANE] = 200;
    squares[2 * PLANE] = 50;
    // The kept side is all under water.
    const sea = new Uint16Array(129 * 129);
    vi.stubGlobal("fetch", async (url: string) => ({
      arrayBuffer: async () =>
        (url.includes("mirror-hf") ? sea : squares).buffer.slice(0),
    }));
    await setup();
    await waitFor(() => expect(shown("paint")).toEqual([100, 0]));
    fireEvent.click(button("Symmetry"));
    const make = await screen.findByRole("button", { name: "Make symmetric" });
    await waitFor(() => expect(make).toHaveProperty("disabled", false));
    await waitFor(() => expect(hasShore()).toBe(true));
    fireEvent.click(make);
    await screen.findByRole("button", { name: "Keep" });
  };
  const hasShore = () => m.view.shoreNear?.some((near) => near > 0);
  /** The first value of the map and the one that it is mirrored to. */
  const shown = (of: "paint" | "rulesOff") => {
    const squares = of === "paint" ? m.view.groundPaint : m.view.rulesOff;
    return [squares?.get("0,0")?.[0], squares?.get("1,0")?.[127] ?? 0];
  };

  it("shows the paint, the rules and the shore as Keep leaves them", async () => {
    await start();
    await waitFor(() => expect(shown("paint")).toEqual([100, 100]));
    expect(shown("rulesOff")).toEqual([200, 200]);
    await waitFor(() => expect(hasShore()).toBe(false));
    expect(m.write).not.toHaveBeenCalled();
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(shown("paint")).toEqual([100, 0]));
    await waitFor(() => expect(hasShore()).toBe(true));
  });

  it("writes both once, and names them in the same step", async () => {
    m.images.mockResolvedValue({ files: ["/m/t-sym.png", "/m/h-sym.png"] });
    await start();
    m.write.mockResolvedValue({
      ...{ heights: {}, paint: { "1,0": NEW_PAINT } },
      rulesOff: { "1,0": NEW_OFF },
      featuresOff: { "1,0": NEW_PAINT },
    });
    fireEvent.click(button("Keep"));
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({
        order: ["sand"],
        paint: { "0,0": PAINT, "1,0": NEW_PAINT },
        rulesOff: { "0,0": OFF, "1,0": NEW_OFF },
        featuresOff: { "0,0": OFF, "1,0": NEW_PAINT },
      }),
    );
    expect(m.write).toHaveBeenCalledTimes(1);
    const [asked] = m.write.mock.calls[0];
    expect(Object.keys(asked)).toEqual([
      ...["folder", "paint", "rulesOff", "featuresOff"],
    ]);
    const first = ({ "1,0": text, ...others }: Record<string, string>) => {
      expect(others).toEqual({});
      return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))[127];
    };
    expect([asked.paint, asked.rulesOff, asked.featuresOff].map(first)).toEqual(
      [100, 200, 50],
    );
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(saved()?.strokes).toEqual({
        ...{ order: ["sand"], paint: { "0,0": PAINT } },
        rulesOff: { "0,0": OFF },
        featuresOff: { "0,0": OFF },
      }),
    );
  });

  it("writes nothing where a square of paint cannot be read", async () => {
    await start();
    cleanup();
    m.readStrokes.mockResolvedValue({
      ...{ file: "", squares: [] },
      damaged: [{ of: "paint", key: "0,0", why: "it is not there" }],
    });
    await setup();
    fireEvent.click(button("Symmetry"));
    const make = await screen.findByRole("button", { name: "Make symmetric" });
    await waitFor(() => expect(make).toHaveProperty("disabled", false));
    fireEvent.click(make);
    fireEvent.click(await screen.findByRole("button", { name: "Keep" }));
    expect(
      (await screen.findAllByText(/painted ground cannot be read/)).length,
    ).toBeGreaterThan(0);
    expect(m.images).not.toHaveBeenCalled();
    expect(m.saved).toEqual([]);
  });
});
