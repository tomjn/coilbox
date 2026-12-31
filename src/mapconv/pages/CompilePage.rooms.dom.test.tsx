// @vitest-environment happy-dom
/**
 * The Rooms tool on the Compile page (issue #7502): rooms by a drag and by clicks, a hall that
 * joins them, a door, the selection and its changes, copies of a symmetry, undo and the keys.
 *
 * The tool is the real one, gestures and layer included. The 3D view is a stand-in that hands the
 * page a camera looking straight down at a 1024 by 1024 map, as in the test of the Start boxes.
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
import type { FloorZone, Hall, Room, RoomShape, Rooms } from "../mapDoc";
import type { PlacedRooms } from "../roomGround";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  written: null as string | null,
  mapBoxes: null as unknown[] | null,
  writeBoxes: vi.fn(),
  removeBoxes: vi.fn(),
  handle: null as unknown,
  /** The rooms that the 3D view asked the ground of. */
  grounds: [] as (PlacedRooms | undefined)[],
  groundFails: false,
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
  mcCompile: async () => ({ smfPath: "/m/m.smf", outSuffix: "m" }),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcRoomGround: async (args: { rooms?: PlacedRooms }) => {
    m.grounds.push(args.rooms);
    if (m.groundFails) throw new Error("no memory is left");
    return { ground: null };
  },
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.written = text;
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadStartBoxes: async () => ({ boxes: m.mapBoxes }),
  mcWriteStartBoxes: async (args: unknown) => {
    m.writeBoxes(args);
    return { written: [], removed: [], kept: null };
  },
  mcRemoveStartBoxes: async (args: unknown) => {
    m.removeBoxes(args);
    return { written: [], removed: [], kept: null };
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
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: ({ onScene }: { onScene: (h: unknown) => void }) => {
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
  mapinfo: { startRows: [{ x: "1", z: "2" }] },
};

const panel = () => within(screen.getByRole("complementary"));
const button = (name: string | RegExp) =>
  panel().getByRole("button", { name }) as HTMLButtonElement;
const undo = () => screen.getByRole("button", { name: /^Undo$/ });
const names = () =>
  panel()
    .queryAllByRole("list", { name: "Rooms, the top one first" })
    .flatMap((list) => within(list).getAllByRole("listitem"))
    .map((li) => li.textContent);
const choose = (name: string) =>
  fireEvent.click(panel().getByRole("radio", { name }));
const isOn = (name: string) =>
  panel().getByRole("radio", { name }).getAttribute("aria-checked") === "true";

let dom: HTMLCanvasElement;

async function setup(doc?: object) {
  const s = scene();
  dom = s.dom;
  m.handle = s.handle;
  m.draft = READY;
  m.docText = doc ? JSON.stringify(doc) : null;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  const tool = screen
    .getAllByRole("button", { name: "Rooms" })
    .find((b) => b.getAttribute("aria-pressed") !== null) as HTMLElement;
  // The document is read before the tool can change anything.
  await act(async () => {});
  fireEvent.click(tool);
  await act(async () => {});
}

function pointer(type: string, x: number, z: number) {
  act(() => {
    dom.dispatchEvent(
      new PointerEvent(type, {
        clientX: pixel(x),
        clientY: pixel(z),
        button: 0,
        pointerId: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

function click(x: number, z: number) {
  pointer("pointerdown", x, z);
  pointer("pointerup", x, z);
}

function drag(from: [number, number], to: [number, number]) {
  pointer("pointerdown", ...from);
  pointer("pointermove", ...to);
  pointer("pointerup", ...to);
}

const key = (name: string) => fireEvent.keyDown(window, { key: name });

/** The rooms as last saved to `coilbox-map.json`, once they pass `check`. */
async function saved(check: (rooms: Rooms) => void) {
  await waitFor(
    () =>
      check(JSON.parse(m.written ?? "{}").rooms ?? { height: 0, shapes: [] }),
    { timeout: 3000 },
  );
}
const cornersOf = (shape: RoomShape) =>
  ("corners" in shape ? (shape as Room).corners : (shape as Hall).points).map(
    ({ x, z }) => [x, z],
  );

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  m.settings = {};
  m.written = null;
  Object.assign(m, { grounds: [], groundFails: false });
});

const room = (id: string, [x, z, x1, z1]: number[], over = {}): Room => ({
  ...{ id, kind: "room", is: "floor", border: 64 },
  corners: [
    { id: "c1", x, z },
    { id: "c2", x: x1, z },
    { id: "c3", x: x1, z: z1 },
    { id: "c4", x, z: z1 },
  ],
  ...over,
});
const TWO = {
  rooms: {
    height: 64,
    shapes: [room("a", [64, 128, 320, 384]), room("b", [640, 128, 896, 384])],
  },
};

it("draws two rooms, a hall that joins them and a door, with nothing chosen first", async () => {
  await setup();
  expect(isOn("Room")).toBe(true);
  drag([70, 120], [330, 390]);
  drag([650, 130], [890, 380]);
  expect(names()).toEqual(["Room 2", "Room 1"]);
  choose("Hall");
  // It stops in front of the floor of the second one.
  drag([200, 250], [590, 260]);
  choose("Door");
  click(480, 256);
  expect(names()).toEqual(["Hall 1", "Room 2", "Room 1"]);
  await saved(({ shapes }) => {
    expect(shapes.map(cornersOf)).toEqual([
      [
        [64, 128],
        [320, 128],
        [320, 384],
        [64, 384],
      ],
      [
        [640, 128],
        [896, 128],
        [896, 384],
        [640, 384],
      ],
      [
        [192, 256],
        [640, 256],
      ],
    ]);
    expect((shapes[2] as Hall).doors).toMatchObject([
      { from: "c1", at: 9, width: 96, state: "open" },
    ]);
  });
  for (const left of [3, 2, 1, 0]) {
    fireEvent.click(undo());
    expect(names()).toHaveLength(left);
  }
});

describe("clicks", () => {
  it("put down corners, and Enter closes the room", async () => {
    await setup();
    click(128, 128);
    click(384, 128);
    expect(panel().getByText("2 corners")).toBeTruthy();
    const finish = () =>
      panel().getByRole("button", {
        name: "Finish (Enter)",
      }) as HTMLButtonElement;
    expect(finish().disabled).toBe(true);
    click(512, 256);
    click(512, 512);
    key("Backspace");
    click(512, 570);
    expect(finish().disabled).toBe(false);
    key("Enter");
    // One more corner goes where no side fits between the last and the first.
    await saved(({ shapes }) => {
      expect(cornersOf(shapes[0]).slice(0, 4)).toEqual([
        [128, 128],
        [384, 128],
        [512, 256],
        [512, 576],
      ]);
      expect(cornersOf(shapes[0])).toHaveLength(5);
    });
    fireEvent.click(undo());
    expect(names()).toEqual([]);
  });

  it("end a hall with a click on its last point", async () => {
    await setup(TWO);
    choose("Hall");
    click(192, 256);
    click(192, 576);
    click(448, 576);
    click(448, 576);
    expect(names()).toEqual(["Hall 1", "Room 2", "Room 1"]);
  });

  it("are put down by Escape, which then goes to Select and then leaves the tool", async () => {
    await setup();
    drag([64, 128], [320, 384]);
    click(512, 512);
    key("Escape");
    expect(panel().queryByText("1 corner")).toBeNull();
    expect(isOn("Room")).toBe(true);
    key("Escape");
    expect(isOn("Select")).toBe(true);
    // The one that was drawn last is selected.
    expect(panel().getByRole("region", { name: "Room 1" })).toBeTruthy();
    key("Escape");
    expect(panel().queryByRole("radio", { name: "Select" })).toBeNull();
  });
});

describe("a selected room", () => {
  it("starts in Select on a map that has rooms, and moves with a drag", async () => {
    await setup(TWO);
    expect(isOn("Select")).toBe(true);
    drag([200, 250], [260, 380]);
    await saved(({ shapes }) =>
      expect(cornersOf(shapes[0])[0]).toEqual([128, 256]),
    );
    key("ArrowLeft");
    await saved(({ shapes }) =>
      expect(cornersOf(shapes[0])[0]).toEqual([64, 256]),
    );
  });

  it("makes no step for undo of a drag within a square", async () => {
    await setup(TWO);
    drag([200, 250], [222, 262]);
    expect(panel().getByRole("region", { name: "Room 1" })).toBeTruthy();
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("gets another size by a side and by a corner", async () => {
    await setup(TWO);
    click(200, 250);
    drag([320, 300], [385, 300]);
    await saved(({ shapes }) =>
      expect(cornersOf(shapes[0])[1]).toEqual([384, 128]),
    );
    drag([384, 384], [448, 512]);
    await saved(({ shapes }) =>
      expect(cornersOf(shapes[0])[2]).toEqual([448, 512]),
    );
  });

  it("gets a corner by a click on its side, which Delete takes away", async () => {
    await setup(TWO);
    click(200, 250);
    click(192, 128);
    expect(
      panel().getByRole("region", { name: "Room 1, corner 2" }),
    ).toBeTruthy();
    key("Delete");
    expect(panel().getByRole("region", { name: "Room 1" })).toBeTruthy();
    key("Delete");
    expect(names()).toEqual(["Room 1"]);
  });

  it("gets no corner from the click that selects it", async () => {
    await setup(TWO);
    click(200, 132);
    expect(panel().getByRole("region", { name: "Room 1" })).toBeTruthy();
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("changes what it is, its corners and its name, each as one step", async () => {
    await setup(TWO);
    click(200, 250);
    const nameField = () =>
      within(panel().getByRole("region", { name: /1$|Core/ })).getByRole(
        "textbox",
        { name: "Name" },
      );
    choose("Cut 64");
    choose("Solid");
    fireEvent.change(nameField(), {
      target: { value: "Core" },
    });
    fireEvent.blur(nameField());
    expect(names()).toEqual(["Room 1", "Core"]);
    await saved(({ shapes }) => {
      expect(shapes[0]).toMatchObject({ is: "solid", name: "Core" });
      expect(shapes[0]).not.toHaveProperty("border");
      expect((shapes[0] as Room).corners.map(({ cut }) => cut)).toEqual([
        ...[64, 64, 64, 64],
      ]);
    });
    fireEvent.click(undo());
    fireEvent.click(undo());
    fireEvent.click(undo());
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("is copied by the button", async () => {
    await setup(TWO);
    click(200, 250);
    fireEvent.click(button("Copy"));
    expect(names()).toEqual(["Room 3", "Room 2", "Room 1"]);
    expect(panel().getByRole("region", { name: "Room 3" })).toBeTruthy();
  });
});

it("moves a door along its wall and changes it", async () => {
  const doors = [{ id: "d", from: "c1", at: 4, width: 96, state: "open" }];
  await setup({
    rooms: { height: 64, shapes: [room("a", [64, 128, 512, 384], { doors })] },
  });
  drag([192, 128], [320, 140]);
  choose("Shut");
  choose("192");
  await saved(({ shapes }) =>
    expect((shapes[0] as Room).doors).toEqual([
      { id: "d", from: "c1", at: 8, width: 192, state: "shut" },
    ]),
  );
  key("Delete");
  await saved(({ shapes }) => expect(shapes[0]).not.toHaveProperty("doors"));
});

it("gives every side of a symmetric map the same rooms", async () => {
  await setup({ symmetry: "eastWest" });
  drag([64, 128], [320, 384]);
  expect(names()).toEqual(["Room 2", "Room 1"]);
  fireEvent.click(undo());
  expect(names()).toEqual([]);
});

it("offers to raise the floors of a deck, and does so as one step", async () => {
  await setup();
  choose("Drop");
  drag([0, 0], [1024, 1024]);
  expect(panel().queryByRole("button", { name: /Raise/ })).toBeNull();
  choose("Deck");
  drag([128, 128], [512, 512]);
  fireEvent.click(button("Raise the floors to 400"));
  await saved(({ height }) => expect(height).toBe(400));
  expect(panel().queryByRole("button", { name: /Raise/ })).toBeNull();
  fireEvent.click(undo());
  expect(button("Raise the floors to 400")).toBeTruthy();
});

it("raises low floors with the space that it opens round them, as one step", async () => {
  await setup();
  choose("Deck");
  drag([128, 128], [512, 512]);
  let height = 0;
  await saved((rooms) => {
    height = rooms.height;
    expect(rooms.shapes).toHaveLength(1);
  });
  expect(height).toBeLessThan(400);
  fireEvent.click(button("Open space round the rooms"));
  await saved((rooms) => {
    expect(rooms.shapes).toHaveLength(2);
    expect(rooms.height).toBe(400);
  });
  fireEvent.click(undo());
  await saved((rooms) => {
    expect(rooms.shapes).toHaveLength(1);
    expect(rooms.height).toBe(height);
  });
});

it("shows a problem with its room selected", async () => {
  await setup({
    rooms: { height: 64, shapes: [room("a", [768, 128, 1152, 384])] },
  });
  key("Escape");
  key("Escape");
  const list = await screen.findByRole("button", { name: /Problems/ });
  fireEvent.click(list);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Show 1 room or hall is partly outside the map.",
    }),
  );
  expect(await panel().findByRole("region", { name: "Room 1" })).toBeTruthy();
});

describe("the walls", () => {
  const part = () =>
    panel().queryByRole("region", { name: /^(Wall|Deck edge)/ });
  const pieces = () => within(part() as HTMLElement);
  const pickPiece = (name: string) =>
    fireEvent.click(pieces().getByRole("radio", { name }));
  const bays = async (check: unknown) =>
    saved(({ shapes }) => expect((shapes[0] as Room).bays).toEqual(check));
  const layer = () =>
    (m.handle as MapScene3D).scene.getObjectByName("map-room-pieces");

  it("change by a click on one and on another piece, each as one step", async () => {
    await setup(TWO);
    choose("Walls");
    expect(part()).toBeNull();
    click(240, 130);
    expect(pieces().getAllByRole("radio").length).toBeGreaterThan(5);
    expect(
      pieces().getByRole("radio", { name: "Automatic" }).ariaChecked ??
        pieces().getByRole("radio", { name: "Automatic" }).dataset.state,
    ).toMatch(/true|on/);
    pickPiece("Vent");
    await bays([expect.objectContaining({ piece: "vent", from: "c1" })]);
    expect(panel().getByRole("region", { name: "Wall: Vent" })).toBeTruthy();
    pickPiece("Automatic");
    await bays(undefined);
    fireEvent.click(undo());
    fireEvent.click(undo());
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("are taken away by None and by Delete, and a click finds the gap", async () => {
    await setup(TWO);
    choose("Walls");
    click(240, 130);
    pickPiece("None");
    await bays([expect.objectContaining({ piece: "none" })]);
    key("Escape");
    expect(part()).toBeNull();
    expect(isOn("Walls")).toBe(true);
    click(240, 130);
    pickPiece("Automatic");
    await bays(undefined);
    key("Delete");
    await bays([expect.objectContaining({ piece: "none" })]);
    expect(names()).toEqual(["Room 2", "Room 1"]);
  });

  it("of a deck have a rail, and no None", async () => {
    const drop = room("d", [0, 0, 1024, 1024], {
      is: "drop",
      border: undefined,
    });
    const deck = room("a", [128, 128, 512, 512], { border: undefined });
    await setup({ rooms: { height: 400, shapes: [drop, deck] } });
    choose("Walls");
    click(300, 130);
    expect(part()?.getAttribute("aria-label") ?? part()?.textContent).toMatch(
      /Deck edge/,
    );
    expect(pieces().queryByRole("radio", { name: "None" })).toBeNull();
    key("Delete");
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("are put down by a click beside them, and by another way of the tool", async () => {
    await setup(TWO);
    choose("Walls");
    click(240, 130);
    click(500, 700);
    expect(part()).toBeNull();
    click(240, 130);
    choose("Select");
    expect(part()).toBeNull();
    choose("Walls");
    expect(part()).toBeNull();
  });

  it("change on both sides of a symmetric map", async () => {
    await setup({ symmetry: "eastWest" });
    drag([64, 128], [320, 384]);
    choose("Walls");
    click(240, 130);
    pickPiece("Vent");
    await saved(({ shapes }) => {
      expect(shapes).toHaveLength(2);
      for (const shape of shapes) expect((shape as Room).bays).toHaveLength(1);
    });
  });

  it("get another pick, another style, and each room a use", async () => {
    await setup(TWO);
    expect(panel().getByText(/^\d+ pieces$/)).toBeTruthy();
    fireEvent.click(button("Other pieces"));
    await saved((rooms) => expect(rooms.seed).toBe(2));
    fireEvent.click(undo());
    await saved((rooms) => expect(rooms.seed).toBeUndefined());
    const set = (menu: string, name: string) => {
      fireEvent.click(panel().getByRole("combobox", { name: menu }));
      fireEvent.click(screen.getByRole("option", { name }));
    };
    set("Style", "Flagship");
    await saved((rooms) => expect(rooms.style).toBe("flagship"));
    click(200, 250);
    set("Use", "Lab");
    await saved(({ shapes }) =>
      expect(shapes[0]).toMatchObject({ use: "lab" }),
    );
    set("Use", "None");
    await saved(({ shapes }) => expect(shapes[0]).not.toHaveProperty("use"));
  });

  it("come with props once a room with a use is furnished, in one step", async () => {
    await setup({
      rooms: { height: 64, shapes: [room("a", [64, 128, 832, 832])] },
    });
    const features = async (check: (list: { name: string }[]) => void) =>
      await waitFor(() => check(JSON.parse(m.written ?? "{}").features), {
        timeout: 3000,
      });
    click(400, 400);
    expect(panel().queryByRole("button", { name: "Furnish" })).toBeNull();
    fireEvent.click(panel().getByRole("combobox", { name: "Use" }));
    fireEvent.click(screen.getByRole("option", { name: "Storage" }));
    fireEvent.click(button("Furnish"));
    await features((list) => {
      expect(list.length).toBeGreaterThan(3);
      for (const { name } of list) expect(name).toMatch(/^cbi_/);
    });
    // Every place for a prop has one.
    expect((button("Furnish") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(undo());
    await features((list) => expect(list).toEqual([]));
    expect((button("Furnish") as HTMLButtonElement).disabled).toBe(false);
  });

  it("of a room are off the view while it is dragged", async () => {
    await setup(TWO);
    /** The corners of the flat ground. How many sides there are goes by where the room is. */
    const floors = () => {
      const mesh = layer()?.getObjectByName("map-room-floors");
      const { normal } = (mesh as THREE.Mesh).geometry.attributes;
      const all = Array.from({ length: normal.count }, (_, n) => n);
      return all.filter((n) => normal.getY(n) === 1).length;
    };
    const both = floors();
    expect(both).toBeGreaterThan(0);
    pointer("pointerdown", 200, 250);
    pointer("pointermove", 260, 380);
    expect(floors()).toBeGreaterThan(0);
    expect(floors()).toBeLessThan(both);
    pointer("pointerup", 260, 380);
    await waitFor(() => expect(floors()).toBe(both));
  });
});

describe("the floor of a room", () => {
  const HANGAR = {
    rooms: {
      height: 0,
      shapes: [room("a", [64, 64, 960, 960], { use: "hangar" })],
    },
  };
  const set = (menu: string, name: string) => {
    fireEvent.click(panel().getByRole("combobox", { name: menu }));
    fireEvent.click(screen.getByRole("option", { name }));
  };
  const list = () =>
    panel().getByRole("list", { name: "On the floor" }) as HTMLElement;
  const row = (name: string | RegExp) =>
    within(list()).getByRole("button", { name });
  const type = (label: string, text: string) => {
    const field = panel().getByLabelText(label);
    fireEvent.change(field, { target: { value: text } });
    fireEvent.keyDown(field, { key: "Enter" });
  };
  const own = async (check: (shape: Room) => void) =>
    await saved(({ shapes }) => check(shapes[0] as Room));
  const bays = ({ marks }: Room) => {
    const found = marks?.find(({ is }) => is === "bays");
    if (!found) throw new Error("no bays");
    return found;
  };

  it("has rows only for what there is to choose", async () => {
    await setup({
      rooms: {
        height: 0,
        shapes: [
          room("a", [64, 64, 192, 192]),
          { ...room("b", [320, 64, 960, 960]), is: "solid" },
        ],
      },
    });
    const has = (name: string) =>
      panel().queryByRole("combobox", { name }) !== null;
    click(130, 130);
    expect(["Floor", "Zones", "Markings"].map(has)).toEqual([
      ...[true, false, false],
    ]);
    fireEvent.click(button("Solid 1"));
    expect(has("Floor")).toBe(false);
  });

  it("is turned off and given back, each as one step", async () => {
    await setup(HANGAR);
    click(200, 200);
    set("Zones", "None");
    await own((one) => expect(one.zones).toEqual([]));
    set("Markings", "None");
    await own((one) => expect(one.marks).toEqual([]));
    set("Lighting", "Off");
    await own((one) => expect(one.lamps).toBe(false));
    set("Floor", "Dark");
    await own((one) => expect(one.floor).toBe("dark"));
    fireEvent.click(undo());
    fireEvent.click(undo());
    fireEvent.click(undo());
    await own((one) => {
      expect(one).not.toHaveProperty("marks");
      expect(one.zones).toEqual([]);
    });
    set("Zones", "Automatic");
    await own((one) => expect(one).not.toHaveProperty("zones"));
  });

  it("has markings that a second click takes, and a drag moves", async () => {
    await setup(HANGAR);
    click(200, 200);
    fireEvent.click(row(/^Parking bays/));
    type("First number", "7");
    let at = { x: 0, z: 0 };
    await own((one) => {
      at = bays(one);
      expect(bays(one).text).toBe("7");
    });
    key("Escape");
    const part = () => panel().queryByRole("region", { name: "Room 1" });
    expect(part()).toBeTruthy();
    const on: [number, number] = [at.x, at.z];
    click(...on);
    expect(part()).toBeNull();
    expect(row(/^Parking bays 07/).getAttribute("aria-pressed")).toBe("true");
    drag(on, [at.x + 33, at.z - 25]);
    await own((one) =>
      expect(bays(one)).toMatchObject({ x: at.x + 32, z: at.z - 24 }),
    );
    key("ArrowLeft");
    await own((one) => expect(bays(one).x).toBe(at.x + 24));
    const { turn } = bays(JSON.parse(m.written ?? "").rooms.shapes[0]);
    key("]");
    await own((one) => expect(bays(one).turn).not.toBe(turn));
    fireEvent.click(undo());
    fireEvent.click(undo());
    fireEvent.click(undo());
    await own((one) => expect(bays(one)).toMatchObject(at));
    key("Delete");
    await own((one) =>
      expect(one.marks?.some(({ is }) => is === "bays")).toBe(false),
    );
    // The room is still there and is what is selected now.
    expect(part()).toBeTruthy();
  });

  it("refuses a text that cannot be painted", async () => {
    await setup(HANGAR);
    click(200, 200);
    fireEvent.click(row(/^Parking bays/));
    type("First number", "B7");
    expect(
      (panel().getByLabelText("First number") as HTMLInputElement).value,
    ).toBe("01");
  });

  it("gets another kind of zone", async () => {
    await setup(HANGAR);
    click(200, 200);
    fireEvent.click(row(/^Second metal: Parking bays/));
    choose("Hexagons");
    await own((one) => {
      const plates = one.zones?.filter((zone) => zone.with === "bays") ?? [];
      expect(plates.length).toBeGreaterThan(0);
      for (const { is } of plates) expect(is).toBe("hexagons");
    });
  });

  describe("gets a zone in the way Zone", () => {
    const BARE = {
      rooms: { height: 0, shapes: [room("a", [64, 64, 960, 960])] },
    };
    const zones = async (check: (all: FloorZone[]) => void) =>
      await own((one) =>
        check((one.zones ?? []).filter(({ id }) => !id.startsWith("field"))),
      );

    it("as a box, which goes to the walls and is one step", async () => {
      await setup(BARE);
      choose("Zone");
      choose("Grate");
      drag([72, 300], [330, 410]);
      await zones((all) =>
        expect(all).toMatchObject([
          {
            ...{ is: "grate", kind: "outline" },
            corners: [
              { x: 64, z: 288 },
              { x: 320, z: 288 },
              { x: 320, z: 416 },
              { x: 64, z: 416 },
            ],
          },
        ]),
      );
      fireEvent.click(undo());
      await own((one) => expect(one).not.toHaveProperty("zones"));
    });

    it("from its corners, in any direction", async () => {
      await setup(BARE);
      choose("Zone");
      click(300, 300);
      click(500, 340);
      click(420, 600);
      key("Enter");
      await zones((all) =>
        expect(all[0].corners).toEqual([
          { x: 288, z: 288 },
          { x: 512, z: 352 },
          { x: 416, z: 608 },
        ]),
      );
      // It is what Select has, and its corners can be dragged.
      key("Escape");
      drag([512, 352], [610, 290]);
      await zones((all) =>
        expect(all[0].corners?.[1]).toEqual({ x: 608, z: 288 }),
      );
    });

    it("as a circle about the middle of the room", async () => {
      await setup(BARE);
      choose("Zone");
      choose("Circle");
      drag([500, 520], [650, 512]);
      await zones((all) =>
        expect(all).toMatchObject([
          { kind: "ring", x: 512, z: 512, outer: 136 },
        ]),
      );
      key("Escape");
      type("Hole", "100");
      await zones((all) => expect(all[0].inner).toBe(100));
    });

    it("along a side, by a click on it", async () => {
      await setup(BARE);
      choose("Zone");
      choose("Along a side");
      choose("128");
      click(500, 80);
      await zones((all) =>
        expect(all).toMatchObject([{ kind: "side", from: "c1", width: 128 }]),
      );
    });

    it("but not where there is no floor", async () => {
      await setup({
        rooms: { height: 0, shapes: [room("a", [64, 64, 320, 320])] },
      });
      choose("Zone");
      drag([600, 600], [800, 800]);
      expect((undo() as HTMLButtonElement).disabled).toBe(true);
    });
  });

  it("gets a new marking and a light from the menu", async () => {
    await setup(HANGAR);
    click(200, 200);
    const add = async (name: string) => {
      fireEvent.pointerDown(button("Add to the floor"), { button: 0 });
      fireEvent.click(await screen.findByRole("menuitem", { name }));
    };
    await add("Code");
    type("Code", "b4");
    await own((one) => expect(one.marks?.at(-1)?.text).toBe("B4"));
    await add("Light");
    choose("Alarm");
    await own((one) => expect(one.lights).toMatchObject([{ colour: "alarm" }]));
  });

  it("moves the light taken in the list, though another lies on it", async () => {
    await setup({
      rooms: { height: 0, shapes: [room("a", [64, 64, 960, 960])] },
    });
    click(200, 200);
    for (const _ of [1, 2]) {
      fireEvent.pointerDown(button("Add to the floor"), { button: 0 });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Light" }));
    }
    fireEvent.click(await screen.findByRole("button", { name: "Light (1)" }));
    drag([512, 512], [640, 384]);
    await own((one) =>
      expect(one.lights).toMatchObject([
        { x: 640, z: 384 },
        { x: 512, z: 512 },
      ]),
    );
  });
});

describe("the ground of the rooms on the 3D view", () => {
  const asked = (times: number) =>
    waitFor(() => expect(m.grounds).toHaveLength(times), { timeout: 3000 });

  it("is asked for at the end of a drag and not for each move", async () => {
    await setup(TWO);
    await asked(1);
    pointer("pointerdown", 200, 250);
    for (let step = 1; step < 6; step++) {
      pointer("pointermove", 200 + step * 20, 250 + step * 30);
      await act(() => new Promise((done) => setTimeout(done, 100)));
    }
    expect(m.grounds).toHaveLength(1);
    pointer("pointerup", 300, 400);
    await asked(2);
    expect(m.grounds[1]?.state).not.toEqual(m.grounds[0]?.state);
  });

  it("says once in the output that it could not be drawn", async () => {
    m.groundFails = true;
    await setup(TWO);
    await asked(1);
    const said = () => screen.queryAllByText(/no memory is left/);
    drag([200, 250], [260, 380]);
    await asked(2);
    await act(async () => {});
    fireEvent.click(
      document.querySelector("[aria-controls=compile-output]") as HTMLElement,
    );
    await waitFor(() => expect(said()).toHaveLength(1));
  });
});

it("says that rooms get no walls while the project writes no features", async () => {
  await setup({ ...TWO, outputs: { features: "none" } });
  key("Escape");
  key("Escape");
  fireEvent.click(await screen.findByRole("button", { name: /Problems/ }));
  expect(
    await screen.findByText(
      "The rooms get no walls and doors, because the project does not write its features.",
    ),
  ).toBeTruthy();
});

it("says that walls and features together are more than a map can have", async () => {
  const features = Array.from({ length: 31_990 }, (_, n) => ({
    ...{ id: `f${n}`, name: "fir", x: 512, z: 900, rot: 0 },
  }));
  await setup({ ...TWO, features });
  key("Escape");
  key("Escape");
  fireEvent.click(await screen.findByRole("button", { name: /Problems/ }));
  expect(
    await screen.findByText(
      /^The map has 32,\d+ features, and the engine has room for 32,000\. The rooms have \d+ of them\. Make some rooms smaller/,
    ),
  ).toBeTruthy();
});
