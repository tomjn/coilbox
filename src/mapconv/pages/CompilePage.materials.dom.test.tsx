// @vitest-environment happy-dom
/**
 * The Materials section of the Compile page (issue #7358): covering the ground, the list,
 * what undo takes back, and what the 3D view, Compile and the problems list are given.
 *
 * The 3D view is not here, and reading a picture is replaced. How the view draws a cover is
 * tested in the browser.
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
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { MapAppearance } from "../bindings";
import type { MapDoc, Material } from "../mapDoc";
import { builtInMaterial } from "../materialEdits";
import type { ShownMaterials } from "../materialLayers";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  file: null as null | object,
  open: vi.fn(),
  add: vi.fn(),
  compile: vi.fn(),
  clean: vi.fn(async () => ({ removed: [] as string[] })),
  /** What the 3D view is given. */
  view: {} as {
    materials?: ShownMaterials | null;
    appearance?: MapAppearance | null;
  },
  /** The files whose stamps Compile looks at. */
  stamped: [] as string[],
  read: vi.fn(),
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
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcPackageList: async () => ({ files: [], missing: [] }),
  mcListTileSets: async () => ({ sets: [] }),
  mcProjectTiles: async () => ({ sets: [] }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({ dataUrl: null }),
  mcCleanPatches: async () => ({ removed: [] }),
  mcAddMaterial: m.add,
  mcCleanMaterials: m.clean,
  mcBuiltInMaterials: async () => ({
    pictures: new Proxy({}, { get: (_, kind) => `${String(kind)}.png` }),
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: m.open, save: vi.fn() }));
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
// Ground in the middle of its range.
vi.mock("../sourceHeights", async (original) => {
  const words = new Uint16Array(129 * 129).fill(32768);
  const read = { heights: null, error: null, words };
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

const CLAY: Material = {
  ...{ id: "clay", name: "Red clay", picture: ".materials/clay.png" },
  ...{ tileSize: 256, angle: 30, detail: "ground" },
};
const SAND = builtInMaterial("sand", ".materials/sand.png");
const docWith = (materials: object) => ({ version: 1, materials });

configure({ asyncUtilTimeout: 4000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

async function setup() {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "look", "texture", "materials", "output"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      minh: "0",
      maxh: "100",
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
  await waitFor(() => expect(row("Red clay")).toBeTruthy());
}

const section = () =>
  within(document.getElementById("compile-section-materials") as HTMLElement);
const row = (name: string) => section().getByRole("button", { name });
/** The materials in the document as it was last saved. */
const saved = () => {
  const text = m.saved.at(-1);
  return text ? (JSON.parse(text) as MapDoc).materials : undefined;
};
const choose = (label: string, option: string) => {
  fireEvent.click(section().getByRole("combobox", { name: label }));
  fireEvent.click(screen.getByRole("option", { name: option }));
};
const type = (label: string, text: string) => {
  const field = section().getByLabelText(label);
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
};

beforeEach(() => {
  m.doc = docWith({ list: [CLAY] });
  m.read.mockImplementation(async (_: string, path: string) => ({
    ...{ image: { src: path }, width: 512, height: 256 },
  }));
  m.add.mockImplementation(async ({ builtIn }: { builtIn?: string }) => ({
    ...{ picture: `.materials/${builtIn ?? "own"}.png`, width: 9, height: 9 },
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, { doc: null, saved: [], stamped: [] });
  for (const mock of [m.open, m.add, m.compile, m.read]) mock.mockReset();
  m.clean.mockClear();
  vi.unstubAllGlobals();
});

describe("Cover the whole map", () => {
  it("copies one of coilbox's own first, as one step", async () => {
    await setup();
    choose("Cover the whole map", "Sand");
    await waitFor(() => expect(saved()?.cover).toBe("sand"));
    expect(m.add).toHaveBeenCalledExactlyOnceWith({
      ...{ folder: "/m", builtIn: "sand", width: 1024, height: 1024 },
    });
    expect(saved()?.list).toEqual([CLAY, SAND]);
    await waitFor(() =>
      expect(m.view.materials).toMatchObject({
        pictures: [{ image: { src: SAND.picture }, width: 512, height: 256 }],
        list: [{ tileSize: 512, angle: 0 }],
        cover: 0,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(saved()).toEqual({ list: [CLAY] }));
    await waitFor(() => expect(m.view.materials).toBeNull());
  });

  it("takes one of the author's own as it is, and None", async () => {
    await setup();
    choose("Cover the whole map", "Red clay");
    await waitFor(() => expect(saved()?.cover).toBe("clay"));
    expect(m.add).not.toHaveBeenCalled();
    choose("Cover the whole map", "None");
    await waitFor(() => expect(saved()).toEqual({ list: [CLAY] }));
  });

  it("shows the last cover until the next one is read", async () => {
    m.doc = docWith({ list: [CLAY], cover: "clay" });
    await setup();
    await waitFor(() => expect(m.view.materials).toBeTruthy());
    const before = m.view.materials;
    let come = () => {};
    m.read.mockReturnValue(
      new Promise((done) => {
        come = () => done({ image: { src: "s" }, width: 1, height: 1 });
      }),
    );
    choose("Cover the whole map", "Sand");
    await waitFor(() => expect(saved()?.cover).toBe("sand"));
    expect(m.view.materials).toBe(before);
    await act(async () => come());
    expect(m.view.materials?.list).toEqual([
      { tileSize: 512, angle: 0, tones: SAND.tones },
    ]);
  });

  it("says why a copy cannot be made, and changes nothing", async () => {
    m.add.mockRejectedValue(new Error("The disk is full."));
    await setup();
    choose("Cover the whole map", "Rock");
    expect((await section().findByRole("alert")).textContent).toBe(
      "The disk is full.",
    );
    expect(m.saved).toEqual([]);
  });
});

describe("a Metal from before", () => {
  const FORMER: Material = {
    ...{ id: "metal", builtIn: "metal", picture: ".materials/old.png" },
    ...{ tileSize: 512, angle: 0, detail: "rock" },
  };
  const TODAY: Material = {
    ...{ ...FORMER, picture: ".materials/metal.png", detail: "none" },
    ...{ tileSize: 2048, cells: 16, shine: true },
  };
  const metals = () => saved()?.list.filter(({ id }) => id === "metal");
  const pickLook = async () => {
    const look = await screen.findByRole("radio", { name: "Metal" });
    await waitFor(() => expect(look).toHaveProperty("disabled", false));
    fireEvent.click(look);
  };
  beforeEach(() =>
    m.read.mockImplementation(async (_: string, path: string) => ({
      ...{ image: { src: path }, width: 2048, height: 2048 },
    })),
  );

  it("stays as it is until the look is picked, which one Undo takes back", async () => {
    m.doc = docWith({ list: [CLAY, FORMER], cover: "metal" });
    await setup();
    await waitFor(() =>
      expect(m.view.materials?.list).toEqual([{ tileSize: 512, angle: 0 }]),
    );
    expect(m.add).not.toHaveBeenCalled();
    expect(row("Metal").querySelector("img")?.getAttribute("src")).toBe(
      FORMER.picture,
    );
    await pickLook();
    await waitFor(() => expect(metals()).toEqual([TODAY]));
    expect(m.add.mock.calls.map(([{ builtIn }]) => builtIn)).toEqual([
      ...["metal", "metalRibs"],
    ]);
    await waitFor(() =>
      expect(m.view.materials?.list).toContainEqual({
        ...{ tileSize: 2048, angle: 0, cells: 16 },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(saved()).toEqual({ list: [CLAY, FORMER], cover: "metal" }),
    );
  });

  it("that leaves the map comes back as the one of today", async () => {
    m.doc = docWith({ list: [CLAY, FORMER], cover: "metal" });
    await setup();
    choose("Cover the whole map", "Red clay");
    await waitFor(() => expect(saved()?.cover).toBe("clay"));
    // Nothing uses it, so it left the list.
    expect(metals()).toEqual([]);
    choose("Cover the whole map", "Metal");
    await waitFor(() => expect(metals()).toEqual([TODAY]));
  });

  it("that the author turned comes back turned, with the picture of today", async () => {
    m.doc = docWith({ list: [CLAY, { ...FORMER, angle: 30 }] });
    await setup();
    fireEvent.click(row("Metal"));
    expect(section().getByLabelText<HTMLInputElement>("Tile size").value).toBe(
      "2048",
    );
    expect(section().getAllByRole("button", { name: "Metal" })).toHaveLength(1);
    choose("Cover the whole map", "Metal");
    await waitFor(() => expect(metals()).toEqual([{ ...TODAY, angle: 30 }]));
  });
});

describe("a Rock from before", () => {
  it("is shown in the list with the picture that the map has", async () => {
    const before: Material = {
      ...{ id: "rock", builtIn: "rock", picture: ".materials/old.png" },
      ...{ tileSize: 512, angle: 0, detail: "rock" },
    };
    m.read.mockImplementation(async (_: string, path: string) => ({
      ...{ image: { src: path }, width: 512, height: 512 },
    }));
    m.doc = docWith({ list: [CLAY, before], cover: "rock" });
    await setup();
    const shown = () => row("Rock").querySelector("img")?.getAttribute("src");
    await waitFor(() => expect(shown()).toBe(before.picture));
  });
});

describe("a material with cells", () => {
  const PLATES: Material = {
    ...{ ...CLAY, id: "plates", name: "Plates", cells: 16 },
    picture: ".materials/plates.png",
  };
  const other = { id: "other", name: "Other", picture: ".materials/o.png" };
  const OTHER: Material = { ...PLATES, ...other };
  /** The document covered with Plates, with Other on the slopes. */
  const open = async (plates: Material, side = 2048) => {
    m.read.mockImplementation(async (_: string, path: string) => {
      const own = path === PLATES.picture ? side : 2048;
      return { image: { src: path }, width: own, height: own };
    });
    const rule = { on: false, material: "sand" };
    m.doc = {
      ...docWith({ list: [CLAY, plates, OTHER], cover: "other" }),
      autoGround: {
        slopes: { on: true, material: "plates", from: 35, to: 45 },
        shore: { ...rule, land: 64, water: 16, height: 12, steepest: 20 },
        seaBed: rule,
      },
    };
    await setup();
    await waitFor(() => expect(m.view.materials?.list).toHaveLength(2));
    fireEvent.click(await screen.findByRole("button", { name: /problem/i }));
    return m.view.materials?.list.map(({ cells }) => cells);
  };

  it("is drawn from them, and one more only repeats and is a problem", async () => {
    // Plates comes first in the document, whatever each is used for.
    expect(await open(PLATES)).toEqual([undefined, 16]);
    expect(
      await screen.findByText(
        "The material Other has cells, and so does another one on the map. Only one can.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/The material Plates/)).toBeNull();
  });

  it("repeats where it has another number of cells, and the other is drawn", async () => {
    expect(await open({ ...PLATES, cells: 8 })).toEqual([16, undefined]);
    expect(
      await screen.findByText(/The material Plates .* has 8 cells along/),
    ).toBeTruthy();
    expect(screen.queryByText(/The material Other/)).toBeNull();
  });

  it("repeats where its picture cannot be cut", async () => {
    expect(await open(PLATES, 1000)).toEqual([16, undefined]);
    expect(
      await screen.findByText(/picture of the material Plates cannot be cut/),
    ).toBeTruthy();
    expect(screen.queryByText(/The material Other/)).toBeNull();
  });
});

describe("the list", () => {
  it("has the small picture of one of coilbox's own, used or not", async () => {
    m.doc = docWith({ list: [SAND, CLAY], cover: "sand" });
    await setup();
    await waitFor(() => expect(m.view.materials).toBeTruthy());
    const source = (name: string) =>
      row(name).querySelector("img")?.getAttribute("src");
    expect(source("Rock")).toContain("rock.png");
    expect(source("Sand")).toBe(source("Rock")?.replace("rock", "sand"));
    expect(source("Red clay")).toBe(CLAY.picture);
  });

  it("adds a picture, which is opened, once the unnamed ones are deleted", async () => {
    let end = () => {};
    m.clean.mockImplementationOnce(
      () =>
        new Promise((done) => {
          end = () => done({ removed: [] });
        }),
    );
    m.open.mockResolvedValue("/home/me/Old road.PNG");
    await setup();
    await waitFor(() => expect(m.clean).toHaveBeenCalledWith({ folder: "/m" }));
    fireEvent.click(row("Add material"));
    await waitFor(() => expect(m.open).toHaveBeenCalled());
    await act(async () => {});
    expect(m.add).not.toHaveBeenCalled();
    end();
    await waitFor(() => expect(saved()?.list).toHaveLength(2));
    expect(m.add).toHaveBeenCalledWith({
      ...{ folder: "/m", source: "/home/me/Old road.PNG" },
      ...{ width: 1024, height: 1024 },
    });
    expect(saved()?.list[1]).toMatchObject({
      ...{ name: "Old road", picture: ".materials/own.png" },
      ...{ tileSize: 512, angle: 0, detail: "ground" },
    });
    expect(row("Old road").getAttribute("aria-pressed")).toBe("true");
  });

  it("changes one, and reads no picture again for it", async () => {
    m.doc = docWith({ list: [CLAY], cover: "clay" });
    await setup();
    await waitFor(() => expect(m.view.materials).toBeTruthy());
    const pictures = m.view.materials?.pictures;
    fireEvent.click(row("Red clay"));
    type("Tile size", "0");
    type("Tile size", "100");
    type("Angle", "-10");
    choose("Ground detail", "Pebbles");
    await waitFor(() =>
      expect(saved()?.list).toEqual([
        { ...CLAY, tileSize: 100, angle: 350, detail: "pebbles" },
      ]),
    );
    expect(m.view.materials?.list).toEqual([{ tileSize: 100, angle: 350 }]);
    expect(m.view.materials?.pictures).toBe(pictures);
    expect(m.read).toHaveBeenCalledTimes(1);
  });

  it("removes one at once where the map does not use it, and never coilbox's own", async () => {
    await setup();
    fireEvent.click(row("Sand"));
    expect(section().queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.click(row("Red clay"));
    fireEvent.click(row("Remove"));
    await waitFor(() => expect(m.saved).toHaveLength(1));
    expect(saved()).toBeUndefined();
  });

  it("asks what goes in the place of one that the map uses", async () => {
    m.doc = docWith({ list: [CLAY], cover: "clay" });
    await setup();
    fireEvent.click(row("Red clay"));
    fireEvent.click(row("Remove"));
    expect(m.saved).toEqual([]);
    choose("Put in its place", "Sand");
    fireEvent.click(row("Remove"));
    await waitFor(() =>
      expect(saved()).toEqual({ list: [SAND], cover: "sand" }),
    );
  });
});

describe("Compile", () => {
  const compile = async () => {
    m.compile.mockReturnValue(new Promise(() => {}));
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: /^Compile/ })
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Compile/ }));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    return m.compile.mock.calls[0][0].materials;
  };

  it("is given the cover, and looks whether its picture has changed", async () => {
    m.doc = docWith({ list: [SAND, CLAY], cover: "clay" });
    await setup();
    const { id, name, picture, tileSize, angle } = CLAY;
    expect(await compile()).toEqual({
      folder: "/m",
      list: [{ id, name, picture, tileSize, angle }],
      cover: "clay",
    });
    expect(m.stamped).toContain("/m/.materials/clay.png");
    expect(m.stamped).not.toContain("/m/.materials/sand.png");
  });

  it("is given nothing for a map that none covers", async () => {
    await setup();
    expect(await compile()).toBeUndefined();
  });
});

it("names the cover in the problems list where its picture cannot be read", async () => {
  m.doc = docWith({ list: [CLAY], cover: "clay" });
  m.read.mockRejectedValue(new Error("It is not there."));
  await setup();
  fireEvent.click(await screen.findByRole("button", { name: /problem/i }));
  expect(
    await screen.findByText(
      "The picture of the material Red clay cannot be read: It is not there.",
    ),
  ).toBeTruthy();
  expect(m.view.materials).toBeNull();
});

describe("Look", () => {
  const picker = () =>
    within(document.getElementById("compile-section-look") as HTMLElement);
  const look = (name: string) => picker().getByRole("radio", { name });
  const pick = async (name: string) => {
    await waitFor(() => expect(look(name)).toHaveProperty("disabled", false));
    fireEvent.click(look(name));
  };
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const doc = () => JSON.parse(m.saved.at(-1) ?? "{}") as MapDoc;
  /** The sky as the 3D view has it. The preview's own is absent. */
  const sky = () => m.view.appearance?.skyColor;
  const DESERT = [0.435, 0.651, 0.812];

  it("is one step for its ground, its sky and its water", async () => {
    await setup();
    const before = m.view.appearance;
    await pick("Desert");
    await waitFor(() => expect(doc().groundLook).toBe("desert"));
    expect(doc()).toMatchObject({
      materials: { cover: "sand" },
      autoGround: {
        slopes: { on: true, material: "rock", from: 30 },
        shore: { on: true, material: "sand" },
        seaBed: { on: true, material: "seabed" },
      },
      tileLook: { settings: { planet: "coilbox desert", water: null } },
    });
    expect(saved()?.list).toContainEqual(CLAY);
    expect(sky()).toEqual(DESERT);
    expect(look("Desert").getAttribute("aria-checked")).toBe("true");
    press("Undo");
    await waitFor(() => expect(doc().groundLook).toBeUndefined());
    expect(doc()).toMatchObject({ materials: { list: [CLAY] } });
    expect(doc().tileLook).toBeUndefined();
    expect(doc().autoGround).toBeUndefined();
    expect(m.view.appearance).toEqual(before);
    press("Redo");
    await waitFor(() => expect(doc().groundLook).toBe("desert"));
    expect(sky()).toEqual(DESERT);
  });

  it("keeps the cover that the author chose since", async () => {
    await setup();
    await pick("Desert");
    await waitFor(() => expect(saved()?.cover).toBe("sand"));
    choose("Cover the whole map", "Red clay");
    await waitFor(() => expect(saved()?.cover).toBe("clay"));
    expect(look("Desert").getAttribute("aria-checked")).toBe("false");
    await pick("Snow");
    await waitFor(() => expect(doc().groundLook).toBe("snow"));
    expect(saved()?.cover).toBe("clay");
    expect(doc().autoGround?.shore.material).toBe("soil");
  });

  it("changes nothing where a material cannot be copied, and says why", async () => {
    m.add.mockImplementation(async ({ builtIn }: { builtIn?: string }) => {
      if (builtIn === "seabed") throw new Error("The disk is full.");
      return { picture: `.materials/${builtIn}.png`, width: 9, height: 9 };
    });
    await setup();
    const before = m.view.appearance;
    await pick("Desert");
    expect((await picker().findByRole("alert")).textContent).toBe(
      "The disk is full.",
    );
    expect(section().queryByRole("alert")).toBeNull();
    expect(m.saved).toEqual([]);
    expect(m.view.appearance).toEqual(before);
  });

  it("keeps what was changed while the materials were copied", async () => {
    let come = () => {};
    const wait = new Promise<void>((done) => {
      come = done;
    });
    m.add.mockImplementation(async ({ builtIn }: { builtIn?: string }) => {
      await wait;
      return { picture: `.materials/${builtIn}.png`, width: 9, height: 9 };
    });
    m.doc = { ...docWith({ list: [CLAY] }), symmetry: "none" };
    await setup();
    await pick("Desert");
    await waitFor(() => expect(m.add).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Symmetry" }));
    fireEvent.click(screen.getByRole("radio", { name: "Left to right" }));
    await waitFor(() => expect(doc().symmetry).toBe("eastWest"));
    await act(async () => come());
    await waitFor(() => expect(doc().groundLook).toBe("desert"));
    expect(doc().symmetry).toBe("eastWest");
    press("Undo");
    await waitFor(() => expect(doc().groundLook).toBeUndefined());
    expect(doc().symmetry).toBe("eastWest");
  });
});
