// @vitest-environment happy-dom
/**
 * What is under the rooms of a map (issue #7506): the choice in the Rooms tool, the light that a
 * style brings, and the stars that Compile writes.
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
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { PLAIN_SKY } from "../lookSkies";
import type { MapDoc, Rooms } from "../mapDoc";
import { type Heights, heightsOf } from "../playability";
import type { PlacedRooms } from "../roomGround";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

interface Written {
  info: Record<string, unknown>;
  other: { path: string[]; value: unknown }[];
}
/** What stands for the picture of the stars. */
const STARS = 7;

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  written: null as string | null,
  handle: null as unknown,
  starry: false,
  water: undefined as boolean | undefined,
  compiles: 0,
  /** The land without the rooms, and what the figures were given last. */
  land: null as Heights | null,
  measured: undefined as Heights | null | undefined,
  /** The rooms that the last compile was given. */
  rooms: undefined as PlacedRooms | undefined,
  /** Those that the 3D view asked the ground of. */
  grounds: [] as (PlacedRooms | undefined)[],
  /** What `mapinfo.lua` has. */
  info: {} as Record<string, unknown>,
  skyBox: undefined as string | undefined,
  /** Which picture was written last. */
  sky: null as string | null,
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
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({ skyBox: m.skyBox }),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: async ({ rooms }: { rooms?: PlacedRooms }) => {
    m.compiles += 1;
    m.rooms = rooms;
    return { smfPath: "/m/m.smf", outSuffix: "m" };
  },
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcFileStamps: async () => ({ stamps: [] }),
  mcWriteFeatures: async () => ({ path: "/m/f.lua" }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({}),
  mcWriteSplats: async () => ({ files: [], mapinfoChanged: true }),
  mcWriteMapinfo: async ({ opts }: { opts: Written }) => {
    m.info = opts.info;
    const sky = opts.other.find(({ path }) => path.at(-1) === "skyBox");
    if (sky) m.skyBox = (sky.value as string | null) ?? undefined;
    return {};
  },
  mcWriteSkybox: async ({ jpeg }: { jpeg: number[] }) => {
    m.sky = jpeg[0] === STARS ? "stars" : "colours";
    m.skyBox = "generated_sky.dds";
    return { path: "/m/maps/generated_sky.dds" };
  },
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcRoomGround: async ({ rooms }: { rooms?: PlacedRooms }) => {
    m.grounds.push(rooms);
    return { ground: null };
  },
  mcRoomHeights: async ({ heights }: { heights: string }) => {
    return { heights, minHeight: -48, maxHeight: 448 };
  },
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.written = text;
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadStartBoxes: async () => ({ boxes: null }),
}));
vi.mock("../spaceSky", async (original) => ({
  ...(await original<object>()),
  spaceJpeg: async () => new Uint8Array([STARS]),
}));
vi.mock("../skyPanorama", async (original) => ({
  ...(await original<object>()),
  panoramaJpeg: async () => new Uint8Array([0]),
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
    inFeaturesFile: [],
    authorsOwn: 0,
    inFileCount: 0,
    pieceModels: new Map(),
    readTypes: async () => new Map(),
    types: [],
    typesLoading: false,
    source: null,
  };
  return { useCompileFeatures: () => none };
});
vi.mock("../drafts", async () => {
  const { useState } = await import("react");
  return { useCompileDraft: () => useState(m.draft) };
});
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: m.land, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: ({
    onScene,
    starry,
    initialWater,
  }: {
    onScene: (h: unknown) => void;
    starry: boolean;
    initialWater?: boolean;
  }) => {
    m.starry = starry;
    m.water = initialWater;
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onScene(m.handle), []);
    return null;
  },
}));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => null }));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: ({ heights }: { heights: Heights | null }) => {
    m.measured = heights;
    return null;
  },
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
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return <input aria-label={label} value={value} readOnly />;
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const WORLD = 1024;
const SCALE = 0.01;
const SIZE = 1000;
const HEIGHT = 15;

/** The pixel where a map position lies, from the camera `scene` sets up. */
const pixel = (elmos: number) =>
  SIZE / 2 +
  ((elmos - WORLD / 2) * SCALE * (SIZE / 2)) / (HEIGHT * Math.tan(Math.PI / 8));

function scene() {
  const dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, HEIGHT, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const handle = {
    scene: new THREE.Scene(),
    renderer: {
      domElement: dom,
      getSize: (v: THREE.Vector2) => v.set(SIZE, SIZE),
    },
    camera,
    controls: {
      ...{ enabled: true, minDistance: 0, maxDistance: 100 },
      ...{ target: new THREE.Vector3(), update: () => {} },
    },
    scale: SCALE,
    planeWidth: WORLD * SCALE,
    planeDepth: WORLD * SCALE,
    render: () => {},
  } as unknown as MapScene3D;
  return { dom, handle };
}

const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
};

const panel = () => within(screen.getByRole("complementary"));
const button = (name: string | RegExp) =>
  panel().queryByRole("button", { name });
const undo = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Undo$/ }));
const menu = (name: string) => panel().queryByRole("combobox", { name });
const set = (name: string, to: string) => {
  fireEvent.click(menu(name) as HTMLElement);
  fireEvent.click(screen.getByRole("option", { name: to }));
};

const shape = (id: string, is: string, from: number, to: number) => ({
  ...{ id, kind: "room", is },
  corners: [
    { id: "c1", x: from, z: from },
    { id: "c2", x: to, z: from },
    { id: "c3", x: to, z: to },
    { id: "c4", x: from, z: to },
  ],
});
const DECK = shape("deck", "floor", 256, 640);
const OVER_A_DROP = [shape("drop", "drop", 0, WORLD), DECK];

async function setup(
  rooms: Partial<Rooms>,
  mapinfo: object = PLAIN_SKY,
  doc: object = {},
) {
  m.handle = scene().handle;
  m.draft = { ...READY, mapinfo };
  m.docText = JSON.stringify({
    ...{ outputs: { features: "off" }, ...doc },
    rooms: { height: 400, shapes: OVER_A_DROP, ...rooms },
  });
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  const tool = screen
    .getAllByRole("button", { name: "Rooms" })
    .find((b) => b.getAttribute("aria-pressed") !== null) as HTMLElement;
  await act(async () => {});
  fireEvent.click(tool);
  await act(async () => {});
}

/** The document as it was saved last, once it passes `check`. */
const saved = (check: (doc: MapDoc) => void) =>
  waitFor(
    () => {
      expect(m.written).not.toBeNull();
      check(JSON.parse(m.written as string));
    },
    { timeout: 3000 },
  );

async function compile() {
  const before = m.compiles;
  const press = () => screen.getByRole("button", { name: "Compile" });
  const isFree = () =>
    waitFor(() => expect(press().getAttribute("aria-disabled")).toBeNull(), {
      timeout: 6_000,
    });
  await isFree();
  fireEvent.click(press());
  await waitFor(() => expect(m.compiles).toBe(before + 1), { timeout: 6_000 });
  await isFree();
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  Object.assign(m, { settings: {}, written: null, info: {}, sky: null });
  m.skyBox = undefined;
  m.grounds = [];
});

describe("what is under the rooms", () => {
  it("opens space round rooms with no drop, and then has a choice", async () => {
    await setup({ shapes: [DECK] } as Partial<Rooms>);
    expect(menu("Below")).toBeNull();
    fireEvent.click(button("Open space round the rooms") as HTMLElement);
    await saved(({ rooms }) => {
      expect(rooms?.shapes).toHaveLength(2);
      expect(rooms?.shapes[0]).toMatchObject({ is: "drop" });
    });
    expect(button("Open space round the rooms")).toBeNull();
    set("Below", "Haze");
    await saved(({ rooms }) => expect(rooms?.below).toBe("haze"));
    set("Below", "For this style");
    await saved(({ rooms }) => expect(rooms).not.toHaveProperty("below"));
    for (let n = 0; n < 3; n++) undo();
    expect(button("Open space round the rooms")).toBeTruthy();
  });

  it("is that of the style, and the 3D view has stars for a flagship", async () => {
    await setup({});
    expect([m.starry, m.water]).toEqual([false, undefined]);
    set("Style", "Flagship");
    // No sea lies over the stars. Elsewhere the view goes by the heights.
    expect([m.starry, m.water]).toEqual([true, false]);
    set("Below", "The land");
    expect([m.starry, m.water]).toEqual([false, undefined]);
  });
});

describe("the figures under Playability", () => {
  it("go by the ground with the rooms on it", async () => {
    const words = new Uint16Array(129 * 129);
    m.land = heightsOf({ words, width: 129, height: 129 }, 0, 400);
    await setup({});
    const range = { minHeight: -48, maxHeight: 448 };
    await waitFor(() => expect(m.measured).toMatchObject(range));
  });
});

describe("the ground of the rooms on the 3D view", () => {
  it("is asked for with all that Compile gets, for each change", async () => {
    await setup({ shapes: OVER_A_DROP.map((one) => ({ ...one, use: "lab" })) });
    await waitFor(() => expect(m.grounds).toHaveLength(1), { timeout: 3000 });
    set("Style", "Flagship");
    await waitFor(() => expect(m.grounds).toHaveLength(2), { timeout: 3000 });
    await compile();
    expect(m.grounds[1]).toEqual(m.rooms);
    expect(m.rooms).toMatchObject({
      ...{ style: "flagship", below: "space" },
      ...{ zones: expect.any(Array), paint: expect.any(Array) },
    });
    expect(m.grounds).toHaveLength(2);
  });
});

describe("the light of a style", () => {
  it("comes with the style, and one undo takes both back", async () => {
    await setup({});
    set("Style", "Flagship");
    expect(button("Use the light of this style")).toBeNull();
    await saved(({ rooms, tileLook }) => {
      expect(rooms?.style).toBe("flagship");
      expect(tileLook?.settings).toMatchObject({ planet: "coilbox flagship" });
    });
    await compile();
    expect(m.info.sunDir).toEqual([-0.55, 1, 0.35]);
    undo();
    await saved((doc) => {
      expect(doc.rooms).not.toHaveProperty("style");
      expect(doc).not.toHaveProperty("tileLook");
    });
    await compile();
    expect(m.info.sunDir).not.toEqual([-0.55, 1, 0.35]);
    expect(m.info.skyColor).toEqual([0.373, 0.471, 0.58]);
  });

  it("stays away from a sky that the author chose, until it is asked for", async () => {
    await setup({}, { ...PLAIN_SKY, skyColor: "#ff0000", sunColor: "#00ff00" });
    set("Style", "Flagship");
    await saved((doc) => {
      expect(doc.rooms?.style).toBe("flagship");
      expect(doc).not.toHaveProperty("tileLook");
    });
    // The style alone brings no stars over that sky either. Space does.
    expect(m.starry).toBe(false);
    set("Below", "Space");
    expect(m.starry).toBe(true);
    set("Below", "For this style");
    await compile();
    expect(m.info.skyColor).toEqual([1, 0, 0]);
    expect(m.sky).toBeNull();
    // It is off until the project's file has been read again, which Compile does not wait for.
    const take = button("Use the light of this style") as HTMLElement;
    await waitFor(() => expect(take.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button("Use the light of this style") as HTMLElement);
    expect(button("Use the light of this style")).toBeNull();
    expect(m.starry).toBe(true);
    undo();
    await compile();
    expect(m.info.skyColor).toEqual([1, 0, 0]);
    expect(m.info.sunColor).toEqual([0, 1, 0]);
  });

  it("stays away from a Look", async () => {
    const tileLook = {
      ...{ set: "", ownGround: true },
      settings: { planet: "coilbox desert", water: null },
    };
    await setup({}, PLAIN_SKY, { tileLook });
    set("Style", "Dim base");
    await saved((doc) => {
      expect(doc.rooms?.style).toBe("dim");
      expect(doc.tileLook).toEqual(tileLook);
    });
  });
});

describe("the weather in the rooms", () => {
  it("is off until the author wants it, and the fog starts out of sight", async () => {
    await setup({});
    await compile();
    expect(m.rooms).not.toHaveProperty("weather");
    // That of a new Blank map is nobody's choice.
    expect(m.info).toMatchObject({ fogStart: 0.995, fogEnd: 1 });
    fireEvent.click(button("Sky and light") as HTMLElement);
    const box = () =>
      panel().getByRole("checkbox", { name: "Weather in the rooms" });
    fireEvent.click(box());
    await saved(({ rooms }) => expect(rooms?.weather).toBe(true));
    await compile();
    expect(m.rooms?.weather).toBe(true);
    fireEvent.click(box());
    await saved(({ rooms }) => expect(rooms).not.toHaveProperty("weather"));
  });

  it("is no choice on a map without rooms", async () => {
    await setup({ shapes: [] });
    fireEvent.click(button("Sky and light") as HTMLElement);
    expect(
      panel().queryByRole("checkbox", { name: "Weather in the rooms" }),
    ).toBeNull();
  });
});

describe("the stars that Compile writes", () => {
  it("come with Space and go with it, also after an undo", async () => {
    await setup({ style: "flagship" });
    await compile();
    expect([m.sky, m.skyBox]).toEqual(["stars", "generated_sky.dds"]);
    set("Below", "Haze");
    expect(m.starry).toBe(false);
    await compile();
    expect(m.skyBox).toBeUndefined();
    await saved(({ outputs }) =>
      expect(outputs).not.toHaveProperty("starrySky"),
    );
    set("Below", "Space");
    await compile();
    expect(m.skyBox).toBe("generated_sky.dds");
    undo();
    await compile();
    expect(m.skyBox).toBeUndefined();
  });

  it("give back the sky that the author had coilbox write before", async () => {
    m.skyBox = "generated_sky.dds";
    await setup({ below: "haze" });
    await compile();
    expect(m.sky).toBeNull();
    set("Below", "Space");
    await compile();
    expect(m.sky).toBe("stars");
    set("Below", "Haze");
    await compile();
    expect([m.sky, m.skyBox]).toEqual(["colours", "generated_sky.dds"]);
  });

  it("never take the place of the author's own picture", async () => {
    m.skyBox = "my_sky.dds";
    await setup({ below: "space" });
    expect(m.starry).toBe(false);
    await compile();
    expect([m.sky, m.skyBox]).toEqual([null, "my_sky.dds"]);
  });
});

it("sends what lies on the floors", async () => {
  await setup({ style: "military" });
  await compile();
  expect(m.rooms?.zones?.length).toBeGreaterThan(0);
  expect(m.rooms?.paint?.length).toBeGreaterThan(0);
});

describe("the light of the rooms", () => {
  it("goes to Compile from the lamps that are on the map", async () => {
    await setup({ style: "dim" }, PLAIN_SKY, { outputs: { features: "lua" } });
    await compile();
    const lights = m.rooms?.lights ?? [];
    expect(lights.length).toBeGreaterThan(0);
    // A deck alone has the lamps of its edge.
    expect(new Set(lights.map(({ colour }) => colour))).toEqual(
      new Set(["edge"]),
    );
  });

  it("is none where the project does not write its features", async () => {
    await setup({ style: "dim" });
    await compile();
    expect(m.rooms?.state).toBeTruthy();
    expect(m.rooms?.lights).toBeUndefined();
  });
});
