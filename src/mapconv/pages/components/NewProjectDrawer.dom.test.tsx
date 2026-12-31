// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RULES_ON } from "../../autoGround";
import type { TaScenery } from "../../bindings";
import { LOOK_SKIES, PLAIN_SKY } from "../../lookSkies";
import { shownLook } from "../../looks";
import { defaultMapinfoDraft } from "../../mapinfoForm";
import type { MapProject } from "../../projects";
import { NewProjectDrawer } from "./NewProjectDrawer";

const create = vi.fn(
  async (_args: {
    parent: string;
    name: string;
    width: number;
    height: number;
    colour: [number, number, number];
  }) => ({
    folder: "/maps/Flat",
    texture: "/maps/Flat/texture.png",
    heightmap: "/maps/Flat/heightmap.png",
  }),
);

const added = vi.fn(async ({ builtIn }: { builtIn?: string }) => ({
  picture: `.materials/${builtIn}.png`,
}));

const fromImages = vi.fn(async (args: unknown) => ({
  folder: "/maps/Painted",
  texture: "/maps/Painted/texture.png",
  heightmap: (args as { heightmap?: string }).heightmap
    ? "/maps/Painted/heightmap.png"
    : null,
}));

const m = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  setConfig: vi.fn(),
  /** The folders that projects write their maps to elsewhere. */
  written: [] as string[],
  picker: "",
  gameFolder: "",
  pickGameFolder: (_folder: string) => {},
  pickTexture: (_path: string) => {},
  pickHeightmap: (_path: string) => {},
  readTexture: (_size: { width: number; height: number }) => {},
  oaProgram: null as { path: string; version: string } | null,
  oaFolder: null as string | null,
  maps: {} as Record<string, unknown[]>,
  /** The folders that hold only maps, and the one that holds the game. */
  loose: [] as string[],
  installed: "",
  pickTaGame: null as ((folder: string) => void) | null,
  games: [] as { name: string }[],
  scanError: null as string | null,
  features: [] as Record<string, unknown>[],
  scenery: {
    kinds: [] as TaScenery["kinds"],
    places: [] as {
      kind: number;
      x: number;
      z: number;
      own: string | null;
    }[],
    dropped: 0,
  },
}));

const chooseGame = vi.fn();
vi.mock("../../useCompileFeatures", () => ({
  useFeatureGame: () => ({
    error: m.scanError,
    games: m.games,
    gameName: m.games[0]?.name ?? "",
    chooseGame,
    scanning: false,
    answered: true,
  }),
}));
// The real `useGameUnits` over no units read, so that a list made anew each
// render would be caught.
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: null }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: null, loading: false }),
  useUnitsyncUnitDataset: () => ({ dataset: null, status: "error" }),
}));
vi.mock("@/lib/mapFeatures/useGameFeatures", () => ({
  useGameFeatures: () => ({ features: m.features, loading: false }),
}));
vi.mock("@/scenario/pages/components/FeaturePicker", () => ({
  FeaturePickerButton: (p: {
    features: { name: string }[];
    onValueChange: (name: string) => void;
  }) =>
    p.features.map((f) => (
      <button
        key={f.name}
        type="button"
        onClick={() => p.onValueChange(f.name)}
      >
        Pick {f.name}
      </button>
    )),
}));
const grassed = vi.fn(async (_args: unknown) => ({
  path: "/maps/Coast/coilbox-grass.png",
}));

const generated = vi.fn(async (_args: unknown) => ({
  folder: "/maps/Land",
  texture: "/maps/Land/texture.png",
  heightmap: "/maps/Land/heightmap.png",
}));

vi.mock("./MapPreview3D", () => ({
  MapPreview3D: (p: { heightWords: { words: Uint16Array } }) => (
    <div data-testid="preview">
      {p.heightWords.words.reduce((sum, w) => sum + w, 0)}
    </div>
  ),
}));

/** Every piece of land asked for, in order. */
const builds: Promise<unknown>[] = [];
vi.mock("../../generatedLandJobs", async (original) => {
  const real = await original<typeof import("../../generatedLandJobs")>();
  return {
    buildLandOffThread: (
      job: Parameters<typeof real.buildLandOffThread>[0],
    ) => {
      const land = real.buildLandOffThread(job);
      builds.push(land);
      return land;
    },
  };
});
/** Waits until no land is being built, however long the building takes. One
 *  build can start another, so this reads the list as it grows. */
async function landBuilt() {
  for (const land of builds) await act(async () => void (await land));
}

const imported = vi.fn(async (_args: unknown) => ({
  kingdoms: false,
  folder: "/maps/Coast",
  texture: "/maps/Coast/texture.png",
  heightmap: "/maps/Coast/heightmap.png",
  minHeight: -85,
  maxHeight: 170,
  width: 8,
  height: 8,
  description: "Weak tides.",
  starts: [] as { x: number; z: number }[],
  spots: [] as { x: number; z: number; metal: number; marks: object[] }[],
  vents: [] as { x: number; z: number; marks: object[] }[],
  groundMarks: [],
  markPictures: {},
  unreadMarks: 0,
  painted: {},
  moved: [],
  unreadModels: [] as string[],
  noFlames: false,
  gravity: null as number | null,
  tidalStrength: null,
  minWind: null,
  maxWind: null,
  metalmap: null,
  typemap: null as string | null,
  void: false,
  water: null,
  dropped: 0,
}));
const written = vi.fn(async (_args: { folder: string; text: string }) => ({
  path: "",
}));
const notified = vi.fn();
vi.mock("@/notify/notify", () => ({
  notify: (args: unknown) => notified(args),
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@/multiplayer/openAnnihilation", () => ({
  useOpenAnnihilation: () => [m.oaProgram, () => {}],
}));
vi.mock("@/play/bindings", () => ({
  playOaGameFolder: async () => ({ folder: m.oaFolder }),
}));
vi.mock("@/lib/assetUrl", () => ({
  mapconvThumbUrl: (file: string) => `thumb:${file}`,
}));
vi.mock("../../bindings", () => ({
  mcListTaMaps: async (from: { folder: string; games: string[] }) => {
    const loose = m.loose.includes(from.folder);
    const found = loose && from.games.includes(m.installed);
    return {
      maps: m.maps[from.folder] ?? [],
      game: found ? m.installed : null,
      needsGame: loose && !found,
      unread: 0,
      reason: null,
    };
  },
  mcImportTaMap: (args: unknown) => imported(args),
  mcTaScenery: async () => m.scenery,
  mcWriteGrassCells: (args: unknown) => grassed(args),
  mcCreateProject: (args: unknown) => fromImages(args),
  mcProjectsFolder: async () => ({ path: "/home/Documents/Coilbox maps" }),
  mcReadMapDoc: async () => ({ text: null }),
  mcCanMakeProject: async () => ({ can: true }),
  mcWriteMapDoc: (args: Parameters<typeof written>[0]) => written(args),
  mcCreateGeneratedProject: (args: unknown) => generated(args),
  mcAddMaterial: (args: Parameters<typeof added>[0]) => added(args),
  mcCreateBlankProject: (args: Parameters<typeof create>[0]) => create(args),
}));
vi.mock("../../config", async () => {
  const { useState } = await import("react");
  return {
    useMapconvConfig: () => {
      const [, drawAgain] = useState({});
      const set = (next: typeof m.config) => {
        m.setConfig(next);
        m.config = next;
        drawAgain({});
      };
      return [m.config, set];
    },
  };
});
vi.mock("../../projectMapinfo", () => ({
  useWrittenFolders: () => m.written,
}));
vi.mock("./PathField", () => ({
  PathField: ({
    label,
    value,
    onChange,
    onInfo,
  }: {
    label: string;
    value: string;
    onChange: (path: string) => void;
    onInfo?: (size: { width: number; height: number }) => void;
  }) => {
    if (label === "Texture") {
      m.pickTexture = onChange;
      if (onInfo) m.readTexture = onInfo;
    }
    if (label === "Heightmap") m.pickHeightmap = onChange;
    if (label === "Location") m.picker = value;
    if (label === "Folder of the installed game") {
      m.gameFolder = value;
      m.pickGameFolder = onChange;
    }
    if (label === "Total Annihilation or TA: Kingdoms folder")
      m.pickTaGame = onChange;
    return null;
  },
}));

window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.hasPointerCapture = () => false;

beforeEach(() => {
  // Generated land would build a preview in each test.
  const startFrom = "images";
  m.config = { lastOutDir: "/maps", rememberDirs: true, startFrom };
  m.written = [];
  m.setConfig.mockClear();
  for (const mock of [added, written, notified]) mock.mockClear();
  builds.length = 0;
});
afterEach(cleanup);

function openBlank(onCreated = vi.fn(), projects: MapProject[] = []) {
  render(
    <NewProjectDrawer
      open
      projects={projects}
      onOpenChange={vi.fn()}
      onCreated={onCreated}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Blank map" }));
  return onCreated;
}

const mapName = () =>
  screen.getByRole<HTMLInputElement>("textbox", { name: /Map name/ });
const createButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Create project" });

function size(label: "Width" | "Height", value: string) {
  fireEvent.change(
    screen.getByRole("spinbutton", { name: new RegExp(label) }),
    { target: { value } },
  );
}

describe("NewProjectDrawer blank map", () => {
  it("takes any even size, and nothing else", async () => {
    openBlank();
    fireEvent.change(mapName(), { target: { value: "Big" } });
    for (const [value, disabled] of [
      ["34", false],
      ["510", false],
      ["512", true],
      ["3", true],
      ["0", true],
      ["", true],
    ] as const) {
      size("Width", value);
      await vi.waitFor(() =>
        expect(createButton().disabled, value).toBe(disabled),
      );
    }
  });

  it("makes a sample map from its document on level ground", async () => {
    const onCreated = vi.fn();
    openBlank(onCreated);
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.click(screen.getByRole("radio", { name: "Sample map" }));
    expect(mapName()).toHaveProperty("value", "Canyon Base");
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Canyon Base", width: 14, height: 10 }),
    );
    const { text } = written.mock.lastCall?.[0] ?? { text: "" };
    const doc = JSON.parse(text);
    expect(doc.rooms.style).toBe("military");
    // Each material has the copy that was just made for this project.
    for (const { id, picture } of doc.materials.list)
      expect(picture).toBe(`.materials/${id}.png`);
    expect(onCreated.mock.lastCall?.[0]).toMatchObject({
      ...{ minHeight: 0, maxHeight: 800 },
      mapinfo: {
        name: "Canyon Base",
        startRows: [
          { x: "768", z: "2560" },
          { x: "6400", z: "2560" },
        ],
      },
    });
  });

  it("names the map after the sample until the author types a name", () => {
    openBlank();
    fireEvent.click(screen.getByRole("radio", { name: "Sample map" }));
    fireEvent.click(screen.getByRole("radio", { name: "Flagship in space" }));
    expect(mapName()).toHaveProperty("value", "Flagship");
    fireEvent.click(screen.getByRole("radio", { name: "Blank map" }));
    expect(mapName()).toHaveProperty("value", "");
    fireEvent.change(mapName(), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("radio", { name: "Sample map" }));
    expect(mapName()).toHaveProperty("value", "Mine");
  });

  it("says why when the document of a sample cannot be written", async () => {
    written.mockRejectedValueOnce(new Error("The disk is full."));
    const onCreated = vi.fn();
    openBlank(onCreated);
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.click(screen.getByRole("radio", { name: "Sample map" }));
    fireEvent.click(createButton());
    await screen.findByText("The disk is full.");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("refuses a name with two dots in a row, and says why", async () => {
    openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(mapName(), { target: { value: "Wait..what" } });
    expect(createButton().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe(
      "The engine cannot load a map with two dots in a row in its name.",
    );
    fireEvent.change(mapName(), { target: { value: "Wait.what" } });
    expect(createButton().disabled).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["36", "38", false, null],
    ["40", "40", false, "20,480 by 20,480 pixels, which takes 1.7 GB"],
    ["64", "62", false, "32,768 by 31,744 pixels, which takes 4.2 GB"],
    ["66", "62", true, "33,792 by 31,744 pixels, which takes 4.3 GB"],
    ["62", "66", true, "31,744 by 33,792 pixels, which takes 4.3 GB"],
  ])(
    "warns of a large map with its memory: %s by %s",
    async (width, height, over, says) => {
      openBlank();
      fireEvent.change(mapName(), { target: { value: "Big" } });
      size("Width", width);
      size("Height", height);
      expect(screen.queryByText(/may run out of memory/) !== null).toBe(over);
      const memory = screen.queryByText(/GB of memory/);
      if (says) expect(memory?.textContent).toContain(says);
      else expect(memory).toBeNull();
      await vi.waitFor(() => expect(createButton().disabled).toBe(false));
    },
  );

  it.each([
    ["64", "64", true],
    ["128", "32", true],
    ["64", "62", false],
    ["80", "50", false],
  ])(
    "refuses a map the compiler cannot hold: %s by %s",
    async (width, height, refused) => {
      openBlank();
      fireEvent.change(mapName(), { target: { value: "Big" } });
      size("Width", width);
      size("Height", height);
      const why = screen.queryByText(/too large to compile/);
      if (refused) expect(why?.textContent).toContain("less than 4,096.");
      else expect(why).toBeNull();
      await vi.waitFor(() => expect(m.picker).toBe("/maps"));
      expect(createButton().disabled).toBe(refused);
    },
  );

  it.each([
    [32768, 32768, true],
    [32768, 31744, false],
  ])(
    "refuses a ground picture the compiler cannot hold: %s by %s",
    async (width, height, refused) => {
      openBlank();
      fireEvent.click(screen.getByRole("radio", { name: "Image files" }));
      fireEvent.change(mapName(), { target: { value: "Big" } });
      await vi.waitFor(() => expect(m.picker).toBe("/maps"));
      act(() => m.pickTexture("/art/big.png"));
      expect(createButton().disabled).toBe(false);
      act(() => m.readTexture({ width, height }));
      expect(!!screen.queryByText(/too large to compile/)).toBe(refused);
      expect(createButton().disabled).toBe(refused);
      act(() => m.pickTexture("/art/small.png"));
      expect(screen.queryByText(/too large to compile/)).toBeNull();
      expect(createButton().disabled).toBe(false);
    },
  );

  it.each([
    ["36", "38", false],
    ["38", "38", true],
    ["64", "22", false],
    ["64", "24", true],
  ])(
    "says when Metal Factions cannot load the map: %s by %s",
    async (width, height, says) => {
      openBlank();
      fireEvent.change(mapName(), { target: { value: "Big" } });
      size("Width", width);
      size("Height", height);
      expect(!!screen.queryByText(/too large for Metal Factions/)).toBe(says);
      await vi.waitFor(() => expect(createButton().disabled).toBe(false));
    },
  );

  it("makes the map and hands back its heightmap and ground height", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Flat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith({
      parent: "/maps",
      name: "Flat",
      width: 8,
      height: 8,
      colour: [111, 106, 79],
    });
    expect(onCreated).toHaveBeenCalledWith({
      name: "Flat",
      folder: "/maps/Flat",
      texture: "/maps/Flat/texture.png",
      heightmap: "/maps/Flat/heightmap.png",
      minHeight: -300,
      maxHeight: 500,
      mapinfo: { name: "Flat", version: "1.0", ...PLAIN_SKY },
    });
  });

  it("has Automatic ground on, with its materials in the project", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(mapName(), { target: { value: "Flat" } });
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(added.mock.calls.map(([asked]) => asked)).toEqual(
      ["rock", "sand", "seabed"].map((builtIn) => ({
        ...{ folder: "/maps/Flat", builtIn, width: 4096, height: 4096 },
      })),
    );
    const { folder, text } = written.mock.calls[0][0];
    expect(folder).toBe("/maps/Flat");
    const { autoGround, materials } = JSON.parse(text);
    expect(autoGround).toEqual(RULES_ON);
    expect(materials.list.map(({ id }: { id: string }) => id)).toEqual([
      ...["rock", "sand", "seabed"],
    ]);
  });

  it("still opens where that cannot be written, and says so", async () => {
    added.mockRejectedValueOnce(new Error("The disk is full."));
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(mapName(), { target: { value: "Flat" } });
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(written).not.toHaveBeenCalled();
    expect(notified).toHaveBeenCalledWith(
      expect.objectContaining({ body: "The disk is full.", level: "error" }),
    );
  });

  it("is as plain as it was without a Look", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    expect(
      screen.getByRole("radio", { name: "Plain" }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.change(mapName(), { target: { value: "Flat" } });
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    const { text } = written.mock.calls[0][0];
    expect(text).not.toMatch(/groundLook|tileLook|cover/);
  });

  it("has the ground and the sky of the Look that was picked", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(mapName(), { target: { value: "Flat" } });
    fireEvent.click(screen.getByRole("radio", { name: "Desert" }));
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(added.mock.calls.map(([asked]) => asked.builtIn)).toEqual([
      ...["sand", "rock", "seabed"],
    ]);
    const doc = JSON.parse(written.mock.calls[0][0].text);
    expect(doc).toMatchObject({
      ...{ groundLook: "desert", autoGround: RULES_ON },
      materials: { cover: "sand" },
      tileLook: { set: "", ownGround: true },
    });
    const { mapinfo } = onCreated.mock.calls[0][0];
    expect(mapinfo).toMatchObject({
      ...{ name: "Flat", version: "1.0" },
      ...LOOK_SKIES["coilbox desert"],
    });
    const draft = { ...defaultMapinfoDraft, ...mapinfo };
    const page = {
      draft,
      ground: undefined,
      file: { form: null, settings: [] },
    };
    expect(shownLook(doc, page)?.id).toBe("desert");
  });

  it("is a plain one, with nothing of the Look, where its ground cannot be written", async () => {
    added.mockRejectedValueOnce(new Error("The disk is full."));
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(mapName(), { target: { value: "Flat" } });
    fireEvent.click(screen.getByRole("radio", { name: "Snow" }));
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onCreated.mock.calls[0][0].mapinfo).toEqual({
      ...{ name: "Flat", version: "1.0", ...PLAIN_SKY },
    });
    expect(notified).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't give the map its look." }),
    );
  });

  it("remembers the folder the project was made in", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Flat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(m.setConfig).toHaveBeenCalledWith({
      lastOutDir: "/maps",
      rememberDirs: true,
      startFrom: "blank",
      lastProjectParent: "/maps",
    });
  });

  it("suggests that folder over the last compile output", async () => {
    m.config = {
      ...m.config,
      lastOutDir: "/maps/Flat/maps",
      lastProjectParent: "/mine",
    };
    openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/mine"));
  });

  it("suggests nothing inside a project when none is remembered", async () => {
    m.config = { ...m.config, lastOutDir: "/maps/Flat/maps" };
    openBlank(vi.fn(), [
      { folderPath: "/maps/Flat", kind: "compile", outDir: "/maps/Flat/maps" },
    ] as MapProject[]);
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
  });

  it("suggests nothing inside a folder that a project writes its map to", async () => {
    m.config = { ...m.config, lastOutDir: "/built/here" };
    m.written = ["/built/here"];
    openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/built"));
  });

  it("needs a ground height above the sea", async () => {
    openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Flat" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Ground height/ }),
      {
        target: { value: "0" },
      },
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Create project" })
        .disabled,
    ).toBe(true);
  });
});

describe("NewProjectDrawer generated land", () => {
  function openGenerated(onCreated = vi.fn()) {
    render(
      <NewProjectDrawer
        open
        projects={[]}
        onOpenChange={vi.fn()}
        onCreated={onCreated}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Generated land" }));
    return onCreated;
  }
  const seed = (value: string) =>
    fireEvent.change(screen.getByRole("spinbutton", { name: /Seed/ }), {
      target: { value },
    });
  const preview = () => screen.getByTestId("preview").textContent;

  it("updates the preview when the seed changes", async () => {
    openGenerated();
    seed("1");
    await landBuilt();
    expect(screen.queryByRole("status")).toBeNull();
    const first = preview();
    seed("2");
    await landBuilt();
    expect(preview()).not.toBe(first);
  });

  it("makes the map between the deepest sea and the highest ground", async () => {
    const onCreated = openGenerated();
    await landBuilt();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Land" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await landBuilt();
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(generated).toHaveBeenCalledWith(
      expect.objectContaining({ width: 8, height: 8, side: 512 }),
    );
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        minHeight: -100,
        maxHeight: 400,
        groundDetail: true,
        mapinfo: { name: "Land", version: "1.0" },
      }),
    );
  });
});

describe("NewProjectDrawer Total Annihilation map", () => {
  const map = (name: string, more: Record<string, unknown> = {}) => ({
    path: `maps/${name}.tnt`,
    archive: null as string | null,
    name,
    players: "2, 3",
    width: 8,
    height: 8,
    thumb: null,
    needsFit: false,
    crop: [8, 8],
    pad: [8, 8],
    ...more,
  });

  beforeEach(() => {
    m.config = {
      lastOutDir: "/maps",
      lastTaFolder: "/ta",
      rememberDirs: true,
      startFrom: "ta",
    };
    m.gameFolder = "";
    m.oaProgram = null;
    m.oaFolder = null;
    m.loose = ["/loose"];
    m.installed = "/ta";
    m.pickTaGame = null;
    m.games = [{ name: "Game" }];
    m.scanError = null;
    m.features = [];
    m.scenery = { kinds: [], places: [], dropped: 0 };
    grassed.mockClear();
    m.maps = {
      "/ta": [
        map("Coast to Coast", { needsFit: true, crop: [6, 2], pad: [8, 4] }),
        map("Lava: Highground"),
        map("Seven Islands", { crop: [40, 40], pad: [40, 40] }),
        map("Vast", { needsFit: true, crop: [64, 62], pad: [64, 64] }),
      ],
      "/loose": [map("Archi")],
    };
    imported.mockClear();
    written.mockClear();
    notified.mockClear();
  });

  function openTa(onCreated = vi.fn()) {
    render(
      <NewProjectDrawer
        open
        projects={[]}
        onOpenChange={vi.fn()}
        onCreated={onCreated}
      />,
    );
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Total Annihilation or TA: Kingdoms map",
      }),
    );
    return onCreated;
  }
  const tile = (name: string) =>
    screen.findByRole("button", { name: new RegExp(name) });

  it("lists the folder's maps and search narrows them", async () => {
    openTa();
    await tile("Coast to Coast");
    await tile("Seven Islands");
    fireEvent.change(screen.getByRole("textbox", { name: "Search maps" }), {
      target: { value: "coast" },
    });
    expect(screen.queryByRole("button", { name: /Seven Islands/ })).toBeNull();
    await tile("Coast to Coast");
  });

  it("names a folder with no maps", async () => {
    openTa();
    act(() => m.pickGameFolder("/empty"));
    expect(
      await screen.findByText(
        "There are no Total Annihilation or TA: Kingdoms maps in /empty.",
      ),
    ).toBeTruthy();
  });

  it("shows Fit only for a map that needs it", async () => {
    openTa();
    fireEvent.click(await tile("Lava"));
    expect(screen.queryByRole("radiogroup", { name: "Fit" })).toBeNull();
    fireEvent.click(await tile("Coast to Coast"));
    expect(
      screen
        .getByRole("radio", { name: "Pad, 8 by 4" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    screen.getByRole("radio", { name: "Crop, 6 by 2" });
  });

  it("explains Fit behind a help button", async () => {
    openTa();
    fireEvent.click(await tile("Coast to Coast"));
    expect(screen.queryByText(/multiple of 1024 pixels/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "About fitting the map" }),
    );
    await screen.findByText(/multiple of 1024 pixels/);
    screen.getByText(/^Crop makes the map smaller/);
    screen.getByText(/^Pad makes the map larger/);
  });

  it("refuses the fit that is too large to compile", async () => {
    openTa();
    fireEvent.click(await screen.findByRole("button", { name: /Vast/ }));
    screen.getByText(/too large to compile/);
    await act(async () => {});
    expect(createButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Crop/ }));
    expect(screen.queryByText(/too large to compile/)).toBeNull();
    await vi.waitFor(() => expect(createButton().disabled).toBe(false));
  });

  it("accepts a 40 by 40 map, and says Metal Factions cannot load it", async () => {
    openTa();
    fireEvent.click(await tile("Seven Islands"));
    fireEvent.change(mapName(), { target: { value: "Seven" } });
    expect(screen.queryByText(/may run out of memory/)).toBeNull();
    screen.getByText(/too large for Metal Factions/);
    await vi.waitFor(() => expect(createButton().disabled).toBe(false));
  });

  it.each([
    ["1: The Commander Reactivated...", "1 The Commander Reactivated"],
    ["Aegus...Empyrrean's Guardian", "Aegus.Empyrrean's Guardian"],
  ])("fills in a name the engine can load for %s", async (title, filled) => {
    m.maps["/ta"] = [map("odd", { name: title })];
    openTa();
    fireEvent.click(
      await screen.findByRole("button", { name: /Commander|Aegus/ }),
    );
    expect(mapName().value).toBe(filled);
  });

  it("takes the name from the map unless one was typed", async () => {
    openTa();
    fireEvent.click(await tile("Lava"));
    expect(mapName().value).toBe("Lava Highground");
    fireEvent.change(mapName(), { target: { value: "Mine" } });
    fireEvent.click(await tile("Coast to Coast"));
    expect(mapName().value).toBe("Mine");
  });

  it("imports the map, with its info and no ground detail", async () => {
    const onCreated = openTa();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.click(await tile("Coast to Coast"));
    fireEvent.click(screen.getByRole("radio", { name: "Crop, 6 by 2" }));
    await vi.waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(imported).toHaveBeenCalledWith(
      expect.objectContaining({
        parent: "/maps",
        name: "Coast to Coast",
        folder: "/ta",
        map: "maps/Coast to Coast.tnt",
        fit: "crop",
      }),
    );
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        minHeight: -85,
        maxHeight: 170,
        exactTiles: true,
        mapinfo: {
          name: "Coast to Coast",
          version: "1.0",
          description: "Weak tides. Based on a Total Annihilation map.",
          sunDir: ["-0.4", "1", "0.3"],
          groundAmbientColor: "#bababa",
          groundDiffuseColor: "#8a8a8a",
          groundShadowDensity: "1",
          groundSpecularColor: "#000000",
          fogStart: "10",
          fogEnd: "11",
          skyColor: "#2c6cc0",
          fogColor: "#aec4d2",
          cloudColor: "#d8dcde",
          cloudDensity: "0.45",
        },
      }),
    );
    expect(onCreated.mock.calls[0][0]).not.toHaveProperty("groundDetail");
    expect(m.setConfig).toHaveBeenCalledWith(
      expect.objectContaining({ lastTaFolder: "/ta" }),
    );
  });

  it("picks each of two maps with one path in different archives", async () => {
    m.maps["/ta"] = ["one", "two"].map((name) =>
      map(name, { path: "maps/same.tnt", archive: `${name}.kmp` }),
    );
    imported.mockResolvedValueOnce({
      ...(await imported(null)),
      kingdoms: true,
    });
    imported.mockClear();
    const onCreated = openTa();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.click(await tile("one"));
    fireEvent.click(await tile("two"));
    expect((await tile("one")).getAttribute("aria-pressed")).toBe("false");
    expect((await tile("two")).getAttribute("aria-pressed")).toBe("true");
    await vi.waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(imported).toHaveBeenCalledWith(
      expect.objectContaining({ map: "maps/same.tnt", archive: "two.kmp" }),
    );
    expect(onCreated.mock.calls[0][0].mapinfo.description).toBe(
      "Weak tides. Based on a TA: Kingdoms map.",
    );
  });

  const places = {
    kingdoms: false,
    folder: "/maps/Coast",
    texture: "/maps/Coast/texture.png",
    heightmap: "/maps/Coast/heightmap.png",
    minHeight: -85,
    maxHeight: 170,
    width: 8,
    height: 8,
    description: "",
    starts: [{ x: 100, z: 20 }],
    spots: [{ x: 184, z: 344, metal: 2.007, marks: [] }],
    vents: [],
    groundMarks: [],
    markPictures: {},
    unreadMarks: 0,
    painted: {},
    moved: [],
    unreadModels: [],
    noFlames: false,
    gravity: 112,
    tidalStrength: null,
    minWind: null,
    maxWind: null,
    metalmap: null,
    typemap: "/maps/Coast/typemap.png",
    water: null,
    void: false,
    dropped: 2,
  };
  async function make(choose?: () => Promise<void>) {
    const onCreated = openTa();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.click(await tile("Lava"));
    await choose?.();
    await vi.waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    return onCreated;
  }

  it("writes the spots before opening, and says what was left out", async () => {
    imported.mockResolvedValueOnce(places);
    const onCreated = await make();
    expect(written.mock.calls[0][0].folder).toBe("/maps/Coast");
    expect(JSON.parse(written.mock.calls[0][0].text).metalSpots).toEqual([
      { x: 184, z: 344, metal: 2.007 },
    ]);
    expect(written.mock.invocationCallOrder[0]).toBeLessThan(
      onCreated.mock.invocationCallOrder[0],
    );
    expect(onCreated.mock.calls[0][0]).toMatchObject({
      typemap: "/maps/Coast/typemap.png",
      mapinfo: { gravity: "112", startRows: [{ x: "100", z: "20" }] },
    });
    expect(notified).toHaveBeenCalledTimes(1);
    expect(notified.mock.calls[0][0].title).toMatch(/^2 /);
  });

  it("says how many pictures of spots and vents could not be read", async () => {
    imported.mockResolvedValueOnce({ ...places, dropped: 0, unreadMarks: 3 });
    await make();
    expect(notified).toHaveBeenCalledTimes(1);
    expect(notified.mock.calls[0][0].title).toMatch(/^3 pictures/);
  });

  it("says nothing when nothing was left out", async () => {
    await make();
    expect(notified).not.toHaveBeenCalled();
    expect(written).not.toHaveBeenCalled();
  });

  it("opens the project when its spots can't be saved", async () => {
    imported.mockResolvedValueOnce({ ...places, dropped: 0 });
    written.mockRejectedValueOnce(new Error("disk full"));
    await make();
    expect(notified).toHaveBeenCalledWith(
      expect.objectContaining({ body: "disk full", level: "error" }),
    );
  });

  const tree = {
    name: "oak",
    object: "oak.s3o",
    footprintX: 1,
    footprintZ: 1,
  };
  function woods() {
    m.features = [tree];
    m.scenery = {
      kinds: [
        { name: "trees", count: 2, footprint: [1, 1], picture: null },
        { name: "foliage", count: 1, footprint: [1, 1], picture: null },
        { name: "rocks", count: 1, footprint: [1, 1], picture: null },
      ],
      places: [
        { kind: 0, x: 8, z: 8, own: null },
        { kind: 0, x: 24, z: 8, own: null },
        { kind: 1, x: 40, z: 40, own: null },
        { kind: 2, x: 72, z: 8, own: null },
      ],
      dropped: 0,
    };
  }

  function replace(kind: string, to: string) {
    fireEvent.keyDown(
      screen.getByRole("combobox", { name: `What replaces ${kind}` }),
      { key: "ArrowDown" },
    );
    fireEvent.click(screen.getByRole("option", { name: to }));
  }
  /** Replaces the trees of `woods` with the game's oak. */
  async function pickOak() {
    await screen.findByText("0 features, 1 grass cell");
    replace("Trees", "Features");
    fireEvent.click(screen.getByRole("button", { name: "Pick oak" }));
    await screen.findByText("2 features, 1 grass cell");
  }

  it("counts each kind, and chooses no feature of a game by itself", async () => {
    woods();
    m.features = [tree, { ...tree, name: "rock", object: "rock.s3o" }];
    openTa();
    fireEvent.click(await tile("Lava"));
    await screen.findByText("0 features, 1 grass cell");
    expect(screen.getByRole("group", { name: "Trees" }).textContent).toContain(
      "(2)",
    );
    for (const kind of ["Trees", "Rocks"]) {
      expect(
        screen.getByRole("combobox", { name: `What replaces ${kind}` })
          .textContent,
      ).toBe("None");
    }
    expect(screen.queryByText(/The map will need/)).toBeNull();
  });

  it("says the map will need the game whose feature was chosen", async () => {
    woods();
    openTa();
    fireEvent.click(await tile("Lava"));
    await pickOak();
    screen.getByText("The map will need Game to show these features.");
    replace("Trees", "None");
    await screen.findByText("0 features, 1 grass cell");
    expect(screen.queryByText(/The map will need/)).toBeNull();
  });

  it("changes the total with a share and with None", async () => {
    woods();
    openTa();
    fireEvent.click(await tile("Lava"));
    await pickOak();
    const share = screen.getAllByRole("textbox", { name: "Share (%)" })[0];
    fireEvent.change(share, { target: { value: "0" } });
    fireEvent.blur(share);
    await screen.findByText("0 features, 1 grass cell");
    fireEvent.keyDown(
      screen.getByRole("combobox", { name: "What replaces Foliage" }),
      { key: "ArrowDown" },
    );
    fireEvent.click(screen.getByRole("option", { name: "None" }));
    await screen.findByText("0 features, 0 grass cells");
  });

  it("keeps each archive's scenery choices apart", async () => {
    woods();
    m.maps["/ta"] = ["one", "two"].map((name) =>
      map(name, { path: "maps/same.tnt", archive: `${name}.kmp` }),
    );
    openTa();
    fireEvent.click(await tile("one"));
    await pickOak();
    const share = screen.getAllByRole("textbox", { name: "Share (%)" })[0];
    fireEvent.change(share, { target: { value: "0" } });
    fireEvent.blur(share);
    await screen.findByText("0 features, 1 grass cell");
    fireEvent.click(await tile("two"));
    await screen.findByText("0 features, 1 grass cell");
    expect(screen.queryByRole("button", { name: "Pick oak" })).toBeNull();
  });

  it("writes the vents, the features and the grass", async () => {
    woods();
    imported.mockResolvedValueOnce({
      ...places,
      vents: [{ x: 100, z: 100, marks: [] }],
      dropped: 0,
    });
    const onCreated = await make(pickOak);
    expect(
      JSON.parse(written.mock.calls[0][0].text).features.map(
        (f: { name: string }) => f.name,
      ),
    ).toEqual(["GeoVent", "oak", "oak"]);
    expect(grassed).toHaveBeenCalledWith({
      folder: "/maps/Coast",
      width: 128,
      height: 128,
      cells: [[1, 1]],
    });
    expect(onCreated.mock.calls[0][0].vegmap).toBe(
      "/maps/Coast/coilbox-grass.png",
    );
  });

  /** `woods` with a wreck and a dragon's tooth that TA has models of. */
  function ruins() {
    woods();
    m.scenery.kinds.push(
      { name: "arm_corpses", count: 1, footprint: [3, 3], picture: null },
      { name: "dragonteeth", count: 1, footprint: [2, 2], picture: null },
    );
    m.scenery.places.push(
      { kind: 3, x: 104, z: 8, own: "ta_armrl_dead" },
      { kind: 4, x: 136, z: 8, own: "ta_dragonsteeth" },
    );
  }
  /** Lists the kinds that the map keeps too. */
  const openList = () =>
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
  const names = () =>
    JSON.parse(written.mock.calls[0][0].text).features.map(
      (f: { name: string }) => f.name,
    );

  it("starts TA's own models as themselves, which need no game", async () => {
    ruins();
    await make(async () => {
      await screen.findByText("2 features, 1 grass cell");
      openList();
      expect(
        screen.getByRole("combobox", { name: "What replaces Arm wrecks" })
          .textContent,
      ).toBe("TA's own");
      expect(screen.queryByText(/The map will need/)).toBeNull();
      replace("Dragon's teeth", "None");
      await screen.findByText("1 feature, 1 grass cell");
    });
    expect(imported).toHaveBeenCalledWith(
      expect.objectContaining({ models: ["ta_armrl_dead"] }),
    );
    expect(names()).toEqual(["ta_armrl_dead"]);
  });

  it("offers TA's own only for the kinds that have models", async () => {
    ruins();
    openTa();
    fireEvent.click(await tile("Lava"));
    await screen.findByText("2 features, 1 grass cell");
    fireEvent.keyDown(
      screen.getByRole("combobox", { name: "What replaces Trees" }),
      { key: "ArrowDown" },
    );
    expect(screen.queryByRole("option", { name: "TA's own" })).toBeNull();
  });

  it("places no model that could not be made, and says so", async () => {
    ruins();
    imported.mockResolvedValueOnce({
      ...places,
      dropped: 0,
      unreadModels: ["ta_dragonsteeth"],
    });
    await make();
    expect(names()).toEqual(["ta_armrl_dead"]);
    expect(notified.mock.calls[0][0].title).toMatch(/^1 of Total/);
  });

  it("says that trees will burn without flames", async () => {
    ruins();
    imported.mockResolvedValueOnce({ ...places, dropped: 0, noFlames: true });
    await make();
    expect(notified.mock.calls[0][0].title).toMatch(/burn without flames/);
  });

  it("keeps TA's own models with no game installed", async () => {
    ruins();
    m.games = [];
    await make(async () => {
      await screen.findByText("2 features, 0 grass cells");
      screen.getByText(/No game is installed/);
      openList();
      expect(screen.getAllByRole("combobox")).toHaveLength(2);
    });
    expect(names()).toEqual(["ta_armrl_dead", "ta_dragonsteeth"]);
  });

  it("loses nothing with no game when TA has all of the scenery", async () => {
    woods();
    for (const place of m.scenery.places) place.own = "ta_tree2";
    m.games = [];
    openTa();
    fireEvent.click(await tile("Lava"));
    await screen.findByText("4 features, 0 grass cells");
    expect(screen.queryByText(/No game is installed/)).toBeNull();
  });

  it("asks nothing when TA has all of the scenery", async () => {
    woods();
    m.scenery.kinds[0].picture = "data:image/png;base64,oak";
    for (const place of m.scenery.places) place.own = "ta_tree2";
    openTa();
    fireEvent.click(await tile("Lava"));
    await screen.findByText("4 features, 0 grass cells");
    screen.getByText("The map keeps its own trees and rocks.");
    expect(screen.queryByRole("combobox")).toBeNull();
    openList();
    screen.getByRole("combobox", { name: "Features from" });
    expect(
      screen
        .getByRole("group", { name: "Trees" })
        .querySelector("img")
        ?.getAttribute("src"),
    ).toBe("data:image/png;base64,oak");
    // What was changed stays in the list when the rest is put away.
    replace("Rocks", "None");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    screen.getByText("The map keeps the other kinds as they are.");
    screen.getByRole("group", { name: "Rocks" });
    expect(screen.queryByRole("group", { name: "Trees" })).toBeNull();
    await screen.findByText("3 features, 0 grass cells");
  });

  it("asks only for the kinds that TA's own cannot fill", async () => {
    ruins();
    // One tree of two can be made, which leaves a gap for the other.
    m.scenery.places[0].own = "ta_tree2";
    openTa();
    fireEvent.click(await tile("Lava"));
    await screen.findByText("3 features, 1 grass cell");
    screen.getByRole("combobox", { name: "Features from" });
    for (const kind of ["Trees", "Foliage", "Rocks"])
      screen.getByRole("group", { name: kind });
    expect(screen.queryByRole("group", { name: "Arm wrecks" })).toBeNull();
  });

  it("makes the project with no game installed", async () => {
    woods();
    m.games = [];
    await make();
    expect(written).not.toHaveBeenCalled();
    expect(grassed).not.toHaveBeenCalled();
  });

  it("shows why the games could not be read, and still makes it", async () => {
    woods();
    m.games = [];
    m.scanError = "unitsync stopped";
    await make();
    expect(screen.getByRole("alert").textContent).toContain("unitsync stopped");
    expect(screen.queryByText(/No game is installed/)).toBeNull();
    expect(written).not.toHaveBeenCalled();
  });

  it("starts at Open Annihilation's folder when none is remembered", async () => {
    m.config = { startFrom: "ta", lastOutDir: "/maps" };
    m.oaProgram = { path: "/oa", version: "1" };
    m.oaFolder = "/oa-ta";
    openTa();
    await vi.waitFor(() => expect(m.gameFolder).toBe("/oa-ta"));
  });

  it("keeps the remembered folder over Open Annihilation's", async () => {
    m.oaProgram = { path: "/oa", version: "1" };
    m.oaFolder = "/oa-ta";
    openTa();
    await tile("Lava");
    expect(m.gameFolder).toBe("/ta");
  });

  async function importLoose(game: string) {
    const onCreated = openTa();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    act(() => m.pickGameFolder("/loose"));
    fireEvent.click(await tile("Archi"));
    return async () => {
      await vi.waitFor(() => expect(createButton().disabled).toBe(false));
      fireEvent.click(createButton());
      await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
      expect(imported).toHaveBeenCalledWith(
        expect.objectContaining({ folder: "/loose", game }),
      );
      expect(m.setConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({ lastTaFolder: game }),
      );
    };
  }

  it("reads a folder of maps over the game folder used last", async () => {
    const create = await importLoose("/ta");
    await create();
    expect(m.pickTaGame).toBeNull();
  });

  it("reads a folder of maps over Open Annihilation's game", async () => {
    m.config = { startFrom: "ta", lastOutDir: "/maps", rememberDirs: true };
    m.oaProgram = { path: "/oa", version: "1" };
    m.oaFolder = "/oa-ta";
    m.installed = "/oa-ta";
    const create = await importLoose("/oa-ta");
    await create();
    expect(m.pickTaGame).toBeNull();
  });

  it("asks for the game of a folder of maps when none is known", async () => {
    m.config = { startFrom: "ta", lastOutDir: "/maps", rememberDirs: true };
    const create = await importLoose("/ta");
    await vi.waitFor(() => expect(m.pickTaGame).not.toBeNull());
    expect(createButton().disabled).toBe(true);
    act(() => m.pickTaGame?.("/empty"));
    await screen.findByText("The game this map is for is not in /empty.");
    expect(createButton().disabled).toBe(true);
    act(() => m.pickTaGame?.("/ta"));
    await create();
  });
});

describe("what New project starts with", () => {
  const show = (onCreated = vi.fn()) =>
    render(
      <NewProjectDrawer
        open
        projects={[]}
        onOpenChange={vi.fn()}
        onCreated={onCreated}
      />,
    );
  const chosen = () =>
    screen
      .getAllByRole("radio")
      .find((radio) => radio.getAttribute("aria-checked") === "true")
      ?.parentElement?.textContent;

  it("is generated land the first time, in a folder of coilbox's own", async () => {
    m.config = {};
    const onCreated = vi.fn();
    show(onCreated);
    expect(chosen()).toBe("Generated land");
    await landBuilt();
    await vi.waitFor(() =>
      expect(m.picker).toBe("/home/Documents/Coilbox maps"),
    );
    expect(screen.getByText("Type a map name.")).toBeTruthy();
    fireEvent.change(mapName(), { target: { value: "First" } });
    expect(screen.queryByText("Type a map name.")).toBeNull();
    expect(createButton().disabled).toBe(false);
  });

  it("is what was chosen last after that", () => {
    show();
    fireEvent.click(screen.getByRole("radio", { name: "Blank map" }));
    cleanup();
    show();
    expect(chosen()).toBe("Blank map");
  });
});

describe("NewProjectDrawer image files", () => {
  async function openImages() {
    const onCreated = openBlank();
    fireEvent.click(screen.getByRole("radio", { name: "Image files" }));
    fireEvent.change(mapName(), { target: { value: "Painted" } });
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    return onCreated;
  }
  function pickPicture(width: number, height: number) {
    act(() => m.pickTexture("/art/ground.png"));
    act(() => m.readTexture({ width, height }));
  }

  it.each([
    [1000, 1000, "1024 × 1024px"],
    [2048, 1500, "2048 × 1024px"],
    [100, 3000, "1024 × 3072px"],
  ])(
    "refuses a picture of %s by %s, and says what fits",
    async (width, height, fits) => {
      await openImages();
      pickPicture(width, height);
      expect(screen.getByRole("alert").textContent).toBe(
        `This picture is ${width} × ${height}px. Each side must be a multiple of 1024px, such as ${fits}.`,
      );
      expect(createButton().disabled).toBe(true);
      pickPicture(2048, 1024);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(createButton().disabled).toBe(false);
    },
  );

  it("needs no heightmap", async () => {
    const onCreated = await openImages();
    screen.getByText("Pick a texture.");
    pickPicture(1024, 1024);
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(fromImages).toHaveBeenLastCalledWith({
      ...{ parent: "/maps", name: "Painted", texture: "/art/ground.png" },
    });
    expect(onCreated.mock.calls[0][0]).toEqual({
      name: "Painted",
      folder: "/maps/Painted",
      texture: "/maps/Painted/texture.png",
      mapinfo: { name: "Painted", version: "1.0" },
    });
  });

  it("gives a heightmap hills", async () => {
    const onCreated = await openImages();
    pickPicture(1024, 1024);
    act(() => m.pickHeightmap("/art/hills.png"));
    fireEvent.click(createButton());
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(fromImages).toHaveBeenLastCalledWith(
      expect.objectContaining({ heightmap: "/art/hills.png" }),
    );
    expect(onCreated.mock.calls[0][0]).toMatchObject({
      heightmap: "/maps/Painted/heightmap.png",
      ownHeightmap: true,
      minHeight: 0,
      maxHeight: 400,
    });
  });
});

describe("the Create project bar", () => {
  // No layout here, so this holds the two classes that have to agree (#6536).
  it("sticks past the form's bottom padding, to the drawer's edge", () => {
    render(
      <NewProjectDrawer
        open
        projects={[]}
        onOpenChange={() => {}}
        onCreated={() => {}}
      />,
    );
    const button = screen.getByRole("button", { name: "Create project" });
    expect(button.closest("form")?.classList).toContain("py-5");
    expect(button.parentElement?.classList).toContain("-bottom-5");
  });
});
