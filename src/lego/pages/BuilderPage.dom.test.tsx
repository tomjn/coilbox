// @vitest-environment happy-dom

/**
 * The builder's bottom strip: which tabs an imported unit gets.
 *
 * The inventory has nothing for a unit imported whole (issue #712), so it is
 * hidden for it, but the strip itself used to disappear too, which
 * took Script with it. An imported unit is usually the one carrying its
 * game's own script, so Script is the one tab that has to survive.
 *
 * Everything else `BuilderPage` touches (the document store, the parts
 * library, the raw geometry loader, the 3D viewport) is mocked: this test is
 * about which tabs the strip offers, not about any of that machinery.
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
import { gzipSync } from "fflate";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BIPED, projectFromPlan } from "../bodyPlans";
import { serializeClipboardPiece } from "../clipboard";
import { resolveConnections } from "../connectors";
import type { NewMesh } from "../meshGroups";
import { type LegoProject, newProject } from "../model";
import { moduleStamp } from "../moduleUpdates";
import type { FaceTarget } from "../placePart";
import { encodeRawGeometry, type RawGeometry } from "../rawGeometry";
import { rerollPart } from "../rerollPart";
import { type ShapeKind, type ShapeSwatch, setShapeSwatches } from "../shapes";
import {
  boxesMesh,
  geometryOf,
  meshPiece,
  NO_PARTS,
  unitOf,
} from "../splitFixtures";
import { holdTextures } from "../textureStore";
import type { LegoDocumentSession } from "../useLegoDocument";
import type { DragView } from "./components/placeByFace";
import type { GridItem, TileDrag } from "./components/TileGrid";
import type { SplitTool } from "./components/useSplitTool";

const doc: { current: LegoDocumentSession } = { current: null as never };

// The sidebar-hiding registry is the app shell's, which nothing here renders.
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useHideSidebar: () => {},
  // The recent and favourite lists are app settings, which need the frame's
  // store. This test is not about them.
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
  // The module share drawer is the frame's, which needs its provider.
  useDrawer: () => ({ open: () => {}, close: () => {} }),
}));

const texturePrune = vi.fn(async (_args: { keep: string[] }) => ({
  removed: 0,
}));
vi.mock("../bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../bindings")>()),
  legoTexturePrune: (args: { keep: string[] }) => texturePrune(args),
}));
/** The units on disk, which is what a prune of the texture store reads. */
let savedUnits: LegoProject[] = [];

// Reads both textures off disk. One control stands for a finished pick, and
// one for the button that shows the texture.
vi.mock("./components/TextureBuilderPanel", () => ({
  TextureBuilderPanel: ({
    onChange,
    onView,
  }: {
    onChange: (change: { texture: { key: string; name: string } }) => void;
    onView: () => void;
  }) => (
    <>
      <button
        type="button"
        onClick={() =>
          onChange({ texture: { key: "c.dds", name: "skin.dds" } })
        }
      >
        Pick c
      </button>
      <button type="button" onClick={onView}>
        Show the texture
      </button>
    </>
  ),
}));
// Draws with WebGL.
vi.mock("./components/TextureView", () => ({
  TextureView: () => <p>The texture, flat</p>,
}));

vi.mock("../useLegoDocument", () => ({
  useLegoDocument: () => doc.current,
}));

vi.mock("../projects", () => ({
  useModules: () => modules,
  documentsBeingSaved: () => pendingSaves,
  useLegoCompounds: () => ({ compounds: [], loading: false }),
  useLegoProjects: () => ({ projects: [] }),
  savedUnitsAndModules: async () => savedUnits,
  deleteCompound: vi.fn(),
  saveCompound: vi.fn(),
}));

vi.mock("../pack", async () => {
  const actual = await vi.importActual<typeof import("../pack")>("../pack");
  return {
    ...actual,
    loadPackFor: (document: unknown) => {
      packAsked(document);
      return packLoad;
    },
    projectPackProblems: () => [],
  };
});

/** The compound parts there are, and the saves of the unit still to finish. */
let modules: LegoProject[] = [];
let pendingSaves: LegoProject[] = [];

/** What the parts library read answers with, swapped per test: the wait, the
 *  failure and the success all take different paths through the guard. */
let packLoad: Promise<unknown>;
const packAsked = vi.fn();
const SWATCHES = [
  { id: "grey", uv: { min: [0, 0], max: [0.1, 0.1] }, tile: 1.56 },
];
const loadedPack = (parts: unknown[] = [], swatches: unknown[] = SWATCHES) =>
  Promise.resolve({
    manifest: { categories: [], swatches } as never,
    library: {
      packs: [],
      atlases: [
        {
          tex1: "atlas.png",
          packId: "lego",
          file: { name: "atlas.png", folder: null },
        },
      ],
      dir: "",
      problems: [],
    },
    parts,
    byId: new Map(),
    vertices: new Float32Array(0),
    indices: new Uint16Array(0),
  });

/** What the unit's geometry file holds, swapped per test. */
let loadedRaw: RawGeometry | null = null;

vi.mock("../useRawGeometry", () => ({
  useRawGeometry: () => ({
    raw: loadedRaw,
    loading: false,
    error: null,
    missingTextures: [],
    readSince,
    held: () => loadedRaw,
    adopt,
  }),
}));
/** What the hook says of a finished read of the shapes, swapped per test. */
let readSince: number | null = null;
const adopt = vi.fn();
const addMeshes = vi.fn();
const clearUnusedMeshes = vi.fn(async (..._args: unknown[]) => {});
vi.mock("../liftIntoUnit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../liftIntoUnit")>()),
  addMeshes: (...args: unknown[]) => addMeshes(...args),
  clearUnusedMeshes: (...args: unknown[]) => clearUnusedMeshes(...args),
}));

/** What the view was last told of the split tool. */
let viewSplit: SplitTool | null | undefined;
/** What it was last given to place a part or a module by. */
let placement: ViewPlacement | undefined;
interface ViewPlacement {
  onPlace: (target: FaceTarget | null) => void;
  dragView: { current: unknown };
}

// Draws its `chrome`, which is the toolbar over the view, in one view or in
// four as a test sets.
const layout = { banded: false };
vi.mock("./components/ModelViewport", () => ({
  ModelViewport: ({
    chrome,
    splitTool,
    partPlacement,
  }: {
    chrome?: (banded: boolean, corner: React.ReactNode) => React.ReactNode;
    splitTool?: SplitTool | null;
    partPlacement?: ViewPlacement;
  }) => {
    viewSplit = splitTool;
    placement = partPlacement;
    return chrome?.(layout.banded, null);
  },
}));

// Reads the app's own settings store for its target engine, which nothing
// here provides, and is not what this test is about. The script tab reads the
// same store, for the button that takes a game's compiled script again.
vi.mock("./components/TestDrawer", () => ({
  TestDrawer: () => null,
}));
// Reads a display setting from the app frame, which nothing here provides.
// Draws one button for each shape and part, which is how a test chooses one,
// and says which tile is drawn as chosen.
vi.mock("./components/TileGrid", () => ({
  TileGrid: ({
    sections,
    onPick,
    selectedKey,
    drag,
  }: {
    drag?: TileDrag;
    sections: {
      items: {
        kind: string;
        shape?: ShapeKind;
        part?: { id: string };
        module?: LegoProject;
      }[];
    }[];
    onPick?: (
      item: { kind: string; shape?: ShapeKind; part?: { id: string } },
      alt: boolean,
    ) => void;
    selectedKey?: string;
  }) => (
    <section aria-label="tiles" data-selected={selectedKey ?? ""}>
      {sections
        .flatMap((section) => section.items)
        .flatMap((item) =>
          item.kind === "shape" && item.shape
            ? [
                <button
                  key={item.shape.id}
                  type="button"
                  onClick={() => onPick?.(item, false)}
                >
                  {`Add the ${item.shape.label} shape`}
                </button>,
              ]
            : item.kind === "part" && item.part
              ? [
                  <button
                    key={item.part.id}
                    type="button"
                    onClick={() => onPick?.(item, false)}
                  >
                    {`Pick the ${item.part.id} part`}
                  </button>,
                ]
              : item.kind === "module" && item.module
                ? [
                    <button
                      key={item.module.id}
                      type="button"
                      onClick={() => onPick?.(item, false)}
                      onDoubleClick={() => {
                        drag?.start(item as GridItem);
                        drag?.end(0, 0);
                      }}
                    >
                      {`Pick the ${item.module.name} module`}
                    </button>,
                  ]
                : [],
        )}
    </section>
  ),
}));
// Opens beside the grid on a pick, with a preview this DOM cannot draw. Its
// one control is the Colourway control's tan choice for a grey part.
vi.mock("./components/DetailPanel", () => ({
  DetailPanel: ({
    selected,
    onSelect,
  }: {
    selected: { kind: string; id: string };
    onSelect: (ref: { kind: string; id: string }) => void;
  }) =>
    selected.kind === "part" ? (
      <button
        type="button"
        onClick={() =>
          onSelect({ kind: "part", id: selected.id.replace(/-grey$/, "-tan") })
        }
      >
        Tan
      </button>
    ) : null,
}));
// Reads the unit's file in its game through unitsync, for a factory's yardmap.
vi.mock("./components/useBuiltUnitDef", () => ({
  useBuiltUnitDef: () => ({ game: undefined, key: null, def: undefined }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
// The export drawer reads the workshop's projects for library weapons, out of
// the app's settings store, which nothing here provides.
vi.mock("@/workshop/project", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/workshop/project")>()),
  useModProjects: () => ({ projects: [] }),
}));

// The saved styles are app settings, which need the frame's store.
const copyStyle = vi.fn();
vi.mock("../generatorStyles", () => ({
  useGeneratorStyles: () => ({ copy: copyStyle }),
}));
const notice = vi.fn();
// The import drawer goes straight to the file picker when it opens.
const pickFile = vi.fn(async () => new Promise<string | null>(() => {}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) =>
    (pickFile as (...a: unknown[]) => unknown)(...args),
}));

vi.mock("@/notify/notify", () => ({ notify: (n: unknown) => notice(n) }));

import BuilderPage from "./BuilderPage";

function unit(over: Partial<LegoProject> = {}): LegoProject {
  const base = newProject({
    id: "p",
    rootPieceId: "base",
    name: "walker",
    packId: "lego",
    packVersion: "1",
    now: "2026-09-22T00:00:00Z",
  });
  return { ...base, ...over };
}

function session(
  project: LegoProject,
  selectedId?: string,
): LegoDocumentSession {
  return {
    loading: false,
    project,
    dirty: false,
    saving: false,
    canUndo: false,
    canRedo: false,
    selectedIds: selectedId ? [selectedId] : [],
    selectedId: selectedId ?? null,
    select: vi.fn(),
    toggleSelect: vi.fn(),
    edit: vi.fn(),
    fill: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    save: vi.fn(),
    lift: () => null,
    selectMany: vi.fn(),
    insert: () => ({ rootPieceIds: [], held: [] }),
    duplicate: () => [],
    onCapture: vi.fn(),
    capture: vi.fn(() => null),
    documents: () => [project],
  };
}

function show(project: LegoProject, selectedId?: string) {
  doc.current = session(project, selectedId);
  return render(
    <MemoryRouter initialEntries={["/lego/p"]}>
      <Routes>
        <Route path="/lego/:id" element={<BuilderPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  layout.banded = false;
  localStorage.clear();
  packLoad = loadedPack();
  loadedRaw = null;
  readSince = null;
  modules = [];
  pendingSaves = [];
});

afterEach(() => {
  cleanup();
  setShapeSwatches([]);
});

describe("a unit built out of parts", () => {
  it("offers the Inventory and Script", async () => {
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    expect(screen.getByRole("button", { name: "Inventory" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compounds" })).toBeNull();
  });
});

describe("the unit info card (#5403)", () => {
  it("keeps a width of its own and truncates its info line rather than wrapping words", async () => {
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    fireEvent.click(screen.getByRole("button", { name: "walker" }));
    const card = screen.getByTestId("unit-card");
    expect(card.className).toContain("min-w-56");
    const line = screen.getByLabelText("Export name").parentElement;
    const text = line?.firstElementChild as HTMLElement;
    expect(text.textContent).toContain("exports as");
    expect(text.className).toContain("truncate");
    expect(text.className).toContain("min-w-0");
    // The row lets the toolbar drop below the card rather than squeeze it.
    expect(card.parentElement?.parentElement?.className).toContain("flex-wrap");
    // Open, it hangs out of a slot the closed card's height, so the row
    // under it, and the tool rail, do not move.
    expect(card.parentElement?.className).toContain("h-[38px]");
  });
});

describe("the unit info card over one view", () => {
  it("starts closed on the unit's name, opens in place and closes again", async () => {
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    expect(screen.queryByLabelText("Export name")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "walker" }));
    expect(screen.getByLabelText("Export name")).toBeTruthy();
    expect((screen.getByLabelText("Unit name") as HTMLInputElement).value).toBe(
      "walker",
    );

    fireEvent.click(screen.getByRole("button", { name: "Hide unit details" }));
    expect(screen.queryByLabelText("Export name")).toBeNull();
  });
});

describe("the unit info card in bands (#5414)", () => {
  it("is one line with the unit's name, and opens the rest of the card from it", async () => {
    layout.banded = true;
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    const card = screen.getByTestId("unit-card");
    expect(card.textContent).toBe("walker");
    expect(screen.queryByLabelText("Export name")).toBeNull();
    expect(screen.queryByLabelText("Unit name")).toBeNull();

    fireEvent.click(card);
    expect(await screen.findByLabelText("Export name")).toBeTruthy();
    expect((screen.getByLabelText("Unit name") as HTMLInputElement).value).toBe(
      "walker",
    );
  });
});

describe("proposing a skeleton (#5185)", () => {
  it("opens the fit drawer proposed for a unit that arrives with roles", async () => {
    doc.current = session(unit({ gameUnitDef: { canmove: false } }));
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/lego/p",
            state: {
              proposeSkeleton: {
                proposals: [],
                legs: [],
                notes: [],
                error: null,
              },
            },
          },
        ]}
      >
        <Routes>
          <Route path="/lego/:id" element={<BuilderPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole("heading", { name: "Fit Building" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Body/ }).textContent).toContain(
      "The unit's root piece",
    );
  });

  it("offers the button only for a unit with a script to read", async () => {
    show(unit());
    await screen.findByRole("button", { name: "Fit a body plan" });
    expect(
      screen.queryByRole("button", { name: "Propose a skeleton" }),
    ).toBeNull();
    cleanup();

    show(unit({ script: "return {}" }));
    expect(
      await screen.findByRole("button", { name: "Propose a skeleton" }),
    ).toBeTruthy();
  });
});

describe("a shape chosen in the strip (#3337)", () => {
  it("is added in one edit under the unit's root, at its default size", async () => {
    show(unit());
    fireEvent.click(
      await screen.findByRole("button", { name: "Add the Cylinder shape" }),
    );
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    const next = edit.mock.calls[0][0](unit());
    const added = next.pieces.find((p: { shape?: unknown }) => p.shape);
    expect(added).toMatchObject({
      name: "cylinder",
      parentId: "base",
      partId: null,
      shape: { kind: "cylinder", size: [1, 1, 1], swatch: "grey" },
    });
  });

  it("is not offered when the pack lists no swatches", async () => {
    packLoad = loadedPack([], []);
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    expect(
      screen.queryByRole("button", { name: "Add the Cylinder shape" }),
    ).toBeNull();
  });

  it("changes colourway from the piece panel in one edit (#4423)", async () => {
    // The mocked pack read does not register the swatches the real one does.
    const swatches = ["grey", "green"].map((id) => ({
      id,
      uv: { min: [0, 0], max: [0.1, 0.1] },
      tile: 1.56,
    }));
    packLoad = loadedPack([], swatches);
    setShapeSwatches(swatches as ShapeSwatch[]);
    const base = unit();
    const withShape = {
      ...base,
      pieces: [
        ...base.pieces,
        {
          id: "s",
          name: "cylinder",
          parentId: "base",
          partId: null,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          shape: { kind: "cylinder", size: [1, 1, 1], swatch: "green" },
        },
      ],
    } as LegoProject;
    show(withShape, "s");
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    fireEvent.click(await screen.findByRole("button", { name: "grey" }));
    expect(edit).toHaveBeenCalledTimes(1);
    const next = edit.mock.calls[0][0](withShape);
    expect(next.pieces.find((p: { id: string }) => p.id === "s").shape).toEqual(
      { kind: "cylinder", size: [1, 1, 1], swatch: "grey" },
    );
  });

  it("is not offered for a unit imported whole", async () => {
    show(unit({ imported: { source: "/tmp/unit.s3o" } }));
    await screen.findByRole("button", { name: "Script" });
    expect(
      screen.queryByRole("button", { name: "Add the Cylinder shape" }),
    ).toBeNull();
  });
});

/** The panel's Colourway control switches the part being placed (#4540). */
describe("a part chosen in the strip", () => {
  const part = (id: string, colourway: string) => ({
    id,
    name: id,
    shape: "beam",
    shapeId: "beam",
    category: colourway,
    colourway,
    material: "",
    tags: [],
    sourceNames: [],
    packId: "lego",
    bbox: { min: [0, 0, 0], max: [1, 1, 1] },
  });

  it("is placed in the colourway the panel switches it to", async () => {
    const parts = [part("beam-grey", "grey"), part("beam-tan", "tan")];
    packLoad = loadedPack(parts).then((pack) => ({
      ...pack,
      byId: new Map(parts.map((p) => [p.id, p])),
    }));
    show(unit());
    fireEvent.click(
      await screen.findByRole("button", { name: "Pick the beam-grey part" }),
    );
    const tiles = screen.getByLabelText("tiles");
    expect(tiles.getAttribute("data-selected")).toBe("part:beam-grey");
    fireEvent.click(screen.getByRole("button", { name: "Tan" }));
    expect(tiles.getAttribute("data-selected")).toBe("part:beam-tan");
    expect(doc.current.edit).not.toHaveBeenCalled();
  });
});

describe("a lifted piece saved before its box was recorded (#4354)", () => {
  it("is given the box of its mesh when the geometry has loaded, as a fill and not an edit", async () => {
    loadedRaw = {
      byId: new Map([
        [
          "m0",
          {
            id: "m0",
            vFirst: 0,
            vCount: 0,
            iFirst: 0,
            iCount: 0,
            bbox: { min: [-1, 0, -1], max: [1, 4, 1] },
          },
        ],
      ]),
      vertices: new Float32Array(),
      indices: new Uint32Array(),
    };
    const old = unit();
    const withMesh: LegoProject = {
      ...old,
      pieces: [
        ...old.pieces,
        {
          id: "lifted",
          name: "lifted",
          parentId: "base",
          partId: null,
          meshId: "m0",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    };
    show(withMesh);
    await screen.findByRole("button", { name: "Script" });

    const fill = vi.mocked(doc.current.fill);
    expect(fill).toHaveBeenCalled();
    const filled = fill.mock.calls[0][0](withMesh);
    expect(filled.pieces.find((p) => p.id === "lifted")?.meshBox).toEqual({
      min: [-1, 0, -1],
      max: [1, 4, 1],
    });
    expect(doc.current.edit).not.toHaveBeenCalled();
  });
});

describe("the build arm button", () => {
  const part = (id: string, shape: string, long: number) => ({
    id,
    name: id,
    shape,
    shapeId: id,
    category: "grey",
    colourway: "grey",
    material: "",
    tags: [],
    packId: "lego",
    bbox: { min: [-0.25, -long / 2, -0.25], max: [0.25, long / 2, 0.25] },
  });

  it("adds the arm and its presets in one edit", async () => {
    packLoad = loadedPack([part("blk", "block", 0.5), part("bm", "beam", 2)]);
    show(unit());
    fireEvent.click(
      await screen.findByRole("button", { name: "Add a build arm" }),
    );

    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    const next = edit.mock.calls[0][0](unit());
    expect(next.pieces.map((p: { role?: string }) => p.role).sort()).toEqual([
      "buildarm.arm",
      "buildarm.base",
      "buildarm.nano",
      "buildarm.nozzle",
      undefined,
    ]);
    expect(
      next.animations.map((a: { presetId: string }) => a.presetId),
    ).toEqual(["build.aim", "build.nano"]);
  });

  it("is not offered for a unit imported whole", async () => {
    show(unit({ imported: { source: "/tmp/unit.s3o" } }));
    await screen.findByRole("button", { name: "Script" });
    expect(
      screen.queryByRole("button", { name: "Add a build arm" }),
    ).toBeNull();
  });

  // The weapon module, beside it (issue #3274).
  it("adds a turret, barrel and flare with the aim and recoil presets", async () => {
    packLoad = loadedPack([part("blk", "block", 0.5), part("bm", "beam", 2)]);
    show(unit());
    fireEvent.click(
      await screen.findByRole("button", { name: "Add a weapon" }),
    );

    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    const next = edit.mock.calls[0][0](unit());
    expect(next.pieces.map((p: { role?: string }) => p.role).sort()).toEqual([
      "barrel",
      "flare",
      "turret",
      undefined,
    ]);
    expect(
      next.animations.map((a: { presetId: string }) => a.presetId),
    ).toEqual(["turret.track", "recoil"]);
  });
});

describe("the create a style button (#3238)", () => {
  const grey = {
    id: "blk",
    name: "blk",
    shape: "block",
    shapeId: "blk",
    category: "grey",
    colourway: "grey",
    material: "",
    tags: [],
    packId: "lego",
    bbox: { min: [-0.25, -0.25, -0.25], max: [0.25, 0.25, 0.25] },
  };
  const click = async () =>
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Create a style from this unit",
      }),
    );

  beforeEach(() => {
    copyStyle.mockClear();
    notice.mockClear();
  });

  it("keeps a style from a unit built of parts, under the unit's name", async () => {
    packLoad = loadedPack().then((pack) => ({
      ...(pack as object),
      manifest: { categories: [{ id: "grey", label: "Grey" }], swatches: [] },
      parts: [grey],
      byId: new Map([[grey.id, grey]]),
    }));
    const base = unit();
    show({
      ...base,
      pieces: [
        ...base.pieces,
        {
          id: "a",
          name: "a",
          parentId: base.rootPieceId,
          partId: "blk",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    });
    await click();
    expect(copyStyle).toHaveBeenCalledTimes(1);
    expect(copyStyle.mock.calls[0][0]).toMatchObject({
      name: "walker style",
      colourway: "grey",
      shapes: ["block"],
    });
    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({ level: "success" }),
    );
  });

  // Disabled rather than pressed into an error, with the reason as its
  // tooltip (`refusalMessage`, covered in styleFromUnit.test.ts).
  it("is off for a unit with no parts", async () => {
    show(unit());
    const button = await screen.findByRole("button", {
      name: "Create a style from this unit",
    });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(copyStyle).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });

  it("is off for a unit imported from a game model", async () => {
    show(unit({ imported: { source: "/tmp/unit.s3o" } }));
    const button = await screen.findByRole("button", {
      name: "Create a style from this unit",
    });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(copyStyle).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });
});

describe("the Timeline tab", () => {
  it("is off for a unit that runs its own script", async () => {
    show(unit({ script: "function Create() end" }));
    const timeline = await screen.findByRole("button", { name: "Timeline" });
    expect(timeline.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(timeline);
    expect(timeline.getAttribute("aria-pressed")).toBe("false");
  });

  it("is on for a unit whose script coilbox writes", async () => {
    show(unit());
    const timeline = await screen.findByRole("button", { name: "Timeline" });
    expect(timeline.getAttribute("aria-disabled")).toBeNull();
  });
});

describe("a unit imported whole", () => {
  it("offers only Script, not the Inventory", async () => {
    show(unit({ imported: { source: "/tmp/unit.s3o" } }));
    await screen.findByRole("button", { name: "Script" });
    expect(screen.queryByRole("button", { name: "Inventory" })).toBeNull();
  });

  it("names the script in the collapse button's label", async () => {
    show(unit({ imported: { source: "/tmp/unit.s3o" } }));
    const collapse = await screen.findByRole("button", {
      name: "Hide the script",
    });
    fireEvent.click(collapse);
    expect(
      screen.getByRole("button", { name: "Show the script" }),
    ).toBeTruthy();
  });
});

describe("changing the texture of a unit imported whole (#6749)", () => {
  it("keeps the chosen texture, the saved ones and those undo can bring back", async () => {
    const wearing = (key: string) =>
      unit({
        imported: {
          source: "/tmp/unit.s3o",
          texture: { key, name: "skin.dds" },
        },
      });
    savedUnits = [wearing("b.dds")];
    const letGo = holdTextures(() => [wearing("b.dds"), wearing("a.dds")]);
    try {
      show(wearing("b.dds"));
      fireEvent.click(await screen.findByRole("button", { name: "Texture" }));
      fireEvent.click(await screen.findByRole("button", { name: "Pick c" }));
      await waitFor(() => expect(texturePrune).toHaveBeenCalled());
    } finally {
      letGo();
      savedUnits = [];
    }

    expect(texturePrune.mock.lastCall?.[0].keep.sort()).toEqual([
      "a.dds",
      "b.dds",
      "c.dds",
    ]);
  });
});

describe("while the unit is still opening", () => {
  it("says it is opening rather than that it failed", async () => {
    // Never settles, which is the window the failure used to show in: the
    // document has loaded and the parts library has not.
    packLoad = new Promise(() => {});
    show(unit());

    expect(await screen.findByText("Opening the unit.")).toBeTruthy();
    expect(screen.queryByText(/could not be opened/)).toBeNull();
  });

  it("says it failed once the parts library will not read", async () => {
    packLoad = Promise.reject(new Error("no library"));
    show(unit());

    expect(
      await screen.findByText("This unit could not be opened."),
    ).toBeTruthy();
  });
});

describe("the fit a body plan action (#3261)", () => {
  it("is in the toolbar of a unit from a game, and fits in one edit", async () => {
    show(unit({ imported: { source: "/tmp/unit.s3o" } }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Fit a body plan" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Fit a body plan" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Building/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use suggestions" }));
    fireEvent.click(screen.getByRole("button", { name: "Fit" }));

    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    const next = edit.mock.calls[0][0](unit());
    expect(next.skeleton).toEqual({
      plan: "building",
      proportions: {},
      fitted: true,
    });
    expect(next.pieces[0]).toMatchObject({ bone: "base", role: "base" });
  });
});

describe("removing a skeleton (#4401)", () => {
  it("is one edit that keeps pieces, roles and presets", async () => {
    let n = 0;
    const walker = projectFromPlan(BIPED, {
      id: "p",
      rootPieceId: "base",
      name: "walker",
      packId: "lego",
      packVersion: "1",
      now: "2026-09-22T00:00:00Z",
      newId: () => `piece-${++n}`,
    });
    show(walker);
    fireEvent.click(await screen.findByRole("button", { name: "Skeleton" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove skeleton" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    const next: LegoProject = edit.mock.calls[0][0](walker);
    expect(next.skeleton).toBeUndefined();
    expect(next.pieces.every((p) => p.bone === undefined)).toBe(true);
    expect(next.pieces.map((p) => p.id)).toEqual(
      walker.pieces.map((p) => p.id),
    );
    expect(next.pieces.map((p) => p.role)).toEqual(
      walker.pieces.map((p) => p.role),
    );
    expect(next.animations).toEqual(walker.animations);
  });
});

describe("the build picture action", () => {
  it("is in the toolbar and opens the build picture drawer", async () => {
    show(unit());
    fireEvent.click(
      await screen.findByRole("button", { name: "Build picture" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Build picture" }),
    ).toBeTruthy();
  });

  it("marks the toolbar button when the unit has changed since the picture", async () => {
    show(
      unit({
        picture: {
          size: 320,
          background: null,
          view: "right",
          takenAt: "2026-10-16T00:00:00Z",
          fingerprint: "an older unit",
        },
      }),
    );
    await screen.findByRole("button", { name: "Build picture" });
    expect(
      document.querySelector("button[aria-label='Build picture'] span"),
    ).toBeTruthy();
  });
});

describe("the import a model file action (#5375)", () => {
  it("is in the toolbar and opens the file picker of the import drawer", async () => {
    pickFile.mockClear();
    show(unit());
    expect(pickFile).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Import a model file" }),
    );
    expect(pickFile).toHaveBeenCalledTimes(1);
  });
});

/** Reroll one part of the unit (#3236). */
describe("the reroll action for a selected piece", () => {
  const beam = (id: string) => ({
    id,
    name: id,
    shape: "beam",
    shapeId: id,
    category: "grey",
    colourway: "grey",
    material: "",
    tags: ["beam", "small"],
    sourceNames: [],
    packId: "lego",
    bbox: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
    pivot: [0, 0, 0],
  });
  const parts = ["a", "b", "c"].map(beam);

  function withParts() {
    packLoad = loadedPack(parts).then((pack) => ({
      ...(pack as object),
      byId: new Map(parts.map((part) => [part.id, part])),
    }));
    const base = unit();
    return {
      ...base,
      pieces: [
        ...base.pieces,
        {
          id: "s",
          name: "strut",
          parentId: "base",
          partId: "a",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          role: "leg",
        },
      ],
    } as LegoProject;
  }

  it("puts in another part of the same kind as one undo step", async () => {
    const start = withParts();
    show(start, "s");
    fireEvent.click(await screen.findByRole("button", { name: "Reroll part" }));
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0][1]).toEqual({ alone: true });
    const next = edit.mock.calls[0][0](start) as LegoProject;
    const piece = next.pieces.find((p) => p.id === "s");
    expect(["b", "c"]).toContain(piece?.partId);
    expect(piece?.role).toBe("leg");
    expect(piece?.rerolled?.seed).toBeDefined();
  });

  it("uses a seed typed in the box, to remake a result", async () => {
    const start = withParts();
    show(start, "s");
    const box = await screen.findByRole("spinbutton", { name: "Seed" });
    fireEvent.change(box, { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "Reroll part" }));
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    const next = edit.mock.calls[0][0](start) as LegoProject;
    const piece = next.pieces.find((p) => p.id === "s");
    expect(piece?.rerolled).toEqual({ seed: 7 });
    // The part the seed draws, worked out without the page.
    const expected = rerollPart(
      start,
      {
        parts,
        byId: new Map(parts.map((part) => [part.id, part])),
        library: {},
      } as never,
      "s",
      { modules: [], seed: 7 },
    );
    if (expected.status !== "ok") throw new Error(expected.message);
    expect(piece?.partId).toBe(
      expected.project.pieces.find((p) => p.id === "s")?.partId,
    );
  });

  it("shows the seed the piece was last rerolled with", async () => {
    const start = withParts();
    const seeded = {
      ...start,
      pieces: start.pieces.map((p) =>
        p.id === "s" ? { ...p, rerolled: { seed: 42 } } : p,
      ),
    };
    show(seeded, "s");
    const box = (await screen.findByRole("spinbutton", {
      name: "Seed",
    })) as HTMLInputElement;
    expect(box.value).toBe("42");
  });

  it("is not offered for a piece with no part or module", async () => {
    show(withParts(), "base");
    await screen.findByRole("button", { name: "Script" });
    expect(screen.queryByRole("button", { name: "Reroll part" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reroll module" })).toBeNull();
  });
});

describe("the Turns about menu (#7276)", () => {
  it("says Custom for a point of its own, and can pick Middle from there", async () => {
    const base = unit({ imported: { source: "/tmp/unit.s3o" } });
    const project = {
      ...base,
      pieces: [
        ...base.pieces,
        {
          id: "leg",
          name: "leg",
          parentId: "base",
          partId: null,
          meshId: "leg",
          meshBox: { min: [-1, -4, -1], max: [1, 0, 1] },
          pivot: [0, -1, 0],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    } as LegoProject;
    show(project, "leg");

    const menu = await screen.findByRole("combobox", { name: "Pivot point" });
    expect(menu.textContent).toBe("Custom");

    fireEvent.keyDown(menu, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "Middle" }), {
      key: "Enter",
    });

    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    const next = edit.mock.lastCall?.[0](project) as LegoProject;
    expect(next.pieces.find((p) => p.id === "leg")?.pivot).toEqual([0, -2, 0]);
  });
});

describe("the turning point fields (#7278)", () => {
  const LEG = {
    id: "leg",
    name: "leg",
    parentId: "base",
    partId: null,
    meshId: "leg",
    meshBox: { min: [-1, -4, -1], max: [1, 0, 1] },
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };

  it("makes one edit of a typed number", async () => {
    const base = unit({ imported: { source: "/tmp/unit.s3o" } });
    const project = {
      ...base,
      pieces: [...base.pieces, LEG],
    } as LegoProject;
    show(project, "leg");

    const field = await screen.findByLabelText("Turning point Y");
    fireEvent.change(field, { target: { value: "-3" } });
    fireEvent.blur(field);

    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0][1]).toEqual({ alone: true });
    const next = edit.mock.calls[0][0](project) as LegoProject;
    expect(next.pieces.find((p) => p.id === "leg")?.pivot).toEqual([0, -3, 0]);
  });

  it("offers no button for an empty piece", async () => {
    const base = unit();
    const empty = {
      ...LEG,
      id: "flare",
      meshId: undefined,
      meshBox: undefined,
    };
    show({ ...base, pieces: [...base.pieces, empty] } as LegoProject, "flare");

    await screen.findByRole("button", { name: "Script" });
    expect(
      screen.queryByRole("button", { name: "Move the turning point" }),
    ).toBeNull();
  });
});

describe("the split tool (#7280)", () => {
  const MESH = boxesMesh("m", [
    { at: [5, 0, 0], half: 1 },
    { at: [0, 0, 0], half: 1 },
    { at: [2, 2, 2], half: 1 },
  ]);

  async function open(mesh = MESH) {
    addMeshes.mockReset();
    adopt.mockReset();
    notice.mockReset();
    loadedRaw = geometryOf([mesh]);
    const project = unitOf([meshPiece(loadedRaw, "hull", "m")]);
    show(project, "hull");
    fireEvent.click(await screen.findByRole("button", { name: "Split piece" }));
    return project;
  }
  const row = (name: RegExp) => screen.getByRole("button", { name });
  const make = () => screen.getByRole("button", { name: "Make a new piece" });

  it("picks the same group from the list and from the view", async () => {
    await open();
    expect(viewSplit?.groups.triangles).toEqual([24, 12]);
    fireEvent.click(row(/Group 2 12 triangles/));
    expect([...(viewSplit?.picked ?? [])]).toEqual([1]);
    expect(row(/Group 2/).querySelector("svg")).not.toBeNull();
    expect(row(/Group 1/).querySelector("svg")).toBeNull();
    act(() => viewSplit?.onToggle(0));
    expect(row(/Group 1 24 triangles/).getAttribute("aria-pressed")).toBe(
      "true",
    );
    act(() => viewSplit?.onToggle(1));
    expect(row(/Group 2/).getAttribute("aria-pressed")).toBe("false");
  });

  it("needs a group picked and one left behind", async () => {
    await open();
    expect(make()).toHaveProperty("disabled", true);
    fireEvent.click(row(/Group 1/));
    expect(make()).toHaveProperty("disabled", false);
    fireEvent.click(row(/Group 2/));
    expect(make()).toHaveProperty("disabled", true);
  });

  it("writes the meshes, then makes one edit and selects the new piece", async () => {
    const project = await open();
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    addMeshes.mockImplementation(async (_id: string, meshes: NewMesh[]) => {
      expect(edit).not.toHaveBeenCalled();
      return geometryOf([MESH, ...meshes]);
    });
    fireEvent.click(row(/Group 2/));
    fireEvent.click(make());

    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(addMeshes.mock.calls[0][0]).toBe("unit");
    expect(adopt).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0][1]).toEqual({ alone: true });
    const next = edit.mock.calls[0][0](project) as LegoProject;
    expect(next.pieces.map((piece) => piece.name)).toEqual([
      "base",
      "hull",
      "hull2",
    ]);
    expect(doc.current.select).toHaveBeenCalledWith(next.pieces[2].id);
  });

  it("names the pieces a split lets go of", async () => {
    await open();
    expect(notice).not.toHaveBeenCalled();
    cleanup();
    // The large group is the top of the hull's box, and the hat sits on it.
    const { project } = resolveConnections(
      unitOf([
        meshPiece(loadedRaw as RawGeometry, "hull", "m"),
        meshPiece(loadedRaw as RawGeometry, "hat", "m", {
          parentId: "hull",
          connection: { connector: "-y", to: "+y" },
        }),
      ]),
      NO_PARTS,
    );
    show(project, "hull");
    fireEvent.click(await screen.findByRole("button", { name: "Split piece" }));
    addMeshes.mockImplementation(async (_id: string, meshes: NewMesh[]) =>
      geometryOf([MESH, ...meshes]),
    );
    fireEvent.click(row(/Group 1/));
    fireEvent.click(make());

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice.mock.calls[0][0]).toMatchObject({
      level: "info",
      body: "Detached: hat",
    });
  });

  it("changes nothing when the write fails, and says so", async () => {
    await open();
    addMeshes.mockRejectedValue(new Error("disk full"));
    fireEvent.click(row(/Group 2/));
    fireEvent.click(make());

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice.mock.calls[0][0]).toMatchObject({
      level: "error",
      body: expect.stringContaining("disk full"),
    });
    expect(doc.current.edit).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
    // The pick is still there to try again.
    await waitFor(() => expect(make()).toHaveProperty("disabled", false));
  });

  it("says when a piece is all one group, and takes no clicks", async () => {
    await open(boxesMesh("m", [{ at: [0, 0, 0], half: 1 }]));
    expect(screen.getByText("This piece is all one group.")).toBeTruthy();
    expect(viewSplit).toBeNull();
  });

  it("goes off when the turning point tool comes on", async () => {
    await open();
    fireEvent.click(
      screen.getByRole("button", { name: "Move the turning point" }),
    );
    expect(viewSplit).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Split piece" }));
    expect(viewSplit).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Move the turning point" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });
});

describe("the texture view (#7282)", () => {
  const imported = { source: "/tmp/unit.s3o" };
  const view = () => screen.queryByText("The texture, flat");
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const withMesh = () => {
    loadedRaw = geometryOf([boxesMesh("m", [{ at: [0, 0, 0], half: 1 }])]);
    return unit({
      imported,
      pieces: [...unit().pieces, meshPiece(loadedRaw, "hull", "m")],
    });
  };

  async function open(project = unit({ imported })) {
    show(project, "hull");
    fireEvent.click(await screen.findByRole("button", { name: "Texture" }));
    press("Show the texture");
    expect(view()).not.toBeNull();
  }

  it("opens from the Texture tab and stays on the Pieces tab", async () => {
    await open();
    press("Pieces");
    expect(view()).not.toBeNull();
  });

  it("closes on the Collision tab", async () => {
    await open();
    press("Collision");
    expect(view()).toBeNull();
    press("Texture");
    expect(view()).toBeNull();
  });

  it("closes when the turning point tool or the split tool comes on", async () => {
    for (const tool of ["Move the turning point", "Split piece"]) {
      await open(withMesh());
      press("Pieces");
      press(tool);
      expect(view()).toBeNull();
      cleanup();
    }
  });

  it("opens while the Timeline tab plays, and leaves that tab", async () => {
    const actions = [
      {
        id: "a",
        name: "Spin",
        trigger: "Activate" as const,
        loop: true,
        keys: [],
        tracks: [
          {
            piece: unit().rootPieceId,
            kind: "turn" as const,
            axis: 1 as const,
            keys: [
              { frame: 0, value: 0 },
              { frame: 30, value: 1 },
            ],
          },
        ],
      },
    ];
    show(unit({ imported, actions }));
    fireEvent.click(await screen.findByRole("button", { name: "Texture" }));
    press("Timeline");
    press("Play");
    press("Show the texture");
    expect(view()).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Timeline" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("leaves the 3D view mounted", async () => {
    show(unit({ imported }));
    const before = await screen.findByTestId("unit-card");
    press("Texture");
    press("Show the texture");
    press("Show the texture");
    expect(screen.getByTestId("unit-card")).toBe(before);
  });

  it("closes when an undo takes the imported model away", async () => {
    await open();
    doc.current = session(unit());
    press("Pieces");
    expect(view()).toBeNull();
  });
});

describe("merging pieces (#7281)", () => {
  const MESHES = [
    boxesMesh("a", [{ at: [0, 0, 0], half: 1 }]),
    boxesMesh("b", [{ at: [5, 0, 0], half: 1 }]),
  ];

  async function open() {
    addMeshes.mockReset();
    adopt.mockReset();
    notice.mockReset();
    loadedRaw = geometryOf(MESHES);
    const project = unitOf([
      meshPiece(loadedRaw, "hull", "a"),
      meshPiece(loadedRaw, "panel", "b"),
    ]);
    doc.current = {
      ...session(project, "panel"),
      selectedIds: ["hull", "panel"],
    };
    render(
      <MemoryRouter initialEntries={["/lego/p"]}>
        <Routes>
          <Route path="/lego/:id" element={<BuilderPage />} />
        </Routes>
      </MemoryRouter>,
    );
    return {
      project,
      button: await screen.findByRole("button", { name: "Merge 2 pieces" }),
    };
  }

  it("writes the mesh, then makes one edit and selects the piece", async () => {
    const { project, button } = await open();
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    addMeshes.mockImplementation(async (_id: string, meshes: NewMesh[]) => {
      expect(edit).not.toHaveBeenCalled();
      return geometryOf([...MESHES, ...meshes]);
    });
    fireEvent.click(button);

    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(addMeshes.mock.calls[0][0]).toBe("unit");
    expect(adopt).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0][1]).toEqual({ alone: true });
    const next = edit.mock.calls[0][0](project) as LegoProject;
    expect(next.pieces.map((piece) => piece.name)).toEqual(["base", "panel"]);
    expect(next.pieces[1].meshId).toBe(addMeshes.mock.calls[0][1][0].id);
    expect(doc.current.select).toHaveBeenCalledWith("panel");
  });

  it("changes nothing when the write fails, and says so", async () => {
    const { button } = await open();
    addMeshes.mockRejectedValue(new Error("disk full"));
    fireEvent.click(button);

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice.mock.calls[0][0]).toMatchObject({
      level: "error",
      body: expect.stringContaining("disk full"),
    });
    expect(doc.current.edit).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
  });

  it("changes nothing when the unit changed during the write", async () => {
    const { project, button } = await open();
    const edit = doc.current.edit;
    addMeshes.mockImplementation(async (_id: string, meshes: NewMesh[]) => {
      doc.current.project = { ...project };
      return geometryOf([...MESHES, ...meshes]);
    });
    fireEvent.click(button);

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(edit).not.toHaveBeenCalled();
  });
});

describe("clearing out unused shapes (#7302)", () => {
  const MESH = boxesMesh("m", [{ at: [0, 0, 0], half: 1 }]);
  const page = () => (
    <MemoryRouter initialEntries={["/lego/unit"]}>
      <Routes>
        <Route path="/lego/:id" element={<BuilderPage />} />
      </Routes>
    </MemoryRouter>
  );

  beforeEach(() => {
    clearUnusedMeshes.mockClear();
  });

  it("is asked for once, when the shapes have been read", async () => {
    loadedRaw = geometryOf([MESH]);
    const project = unitOf([meshPiece(loadedRaw, "hull", "m")]);
    doc.current = session(project);
    const saving = { ...project, name: "on its way to disk" };
    pendingSaves = [saving];
    const { rerender } = render(page());
    await screen.findByRole("button", { name: "Script" });
    expect(clearUnusedMeshes).not.toHaveBeenCalled();

    readSince = 3;
    rerender(page());
    expect(clearUnusedMeshes).toHaveBeenCalledTimes(1);
    const [unitId, options] = clearUnusedMeshes.mock.calls[0] as [
      string,
      { since: number; documents: () => LegoProject[] },
    ];
    expect(unitId).toBe("unit");
    expect(options.since).toBe(3);
    expect(options.documents()).toEqual([project, saving]);

    doc.current = session({ ...project, name: "edited" });
    readSince = 4;
    rerender(page());
    expect(clearUnusedMeshes).toHaveBeenCalledTimes(1);
  });

  it("is not asked for in a unit of parts", async () => {
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    expect(clearUnusedMeshes).not.toHaveBeenCalled();
  });

  it("says why a paste of a shape that is gone did nothing", async () => {
    notice.mockReset();
    // The builder can still show shapes that the file no longer has.
    loadedRaw = geometryOf([MESH, { ...MESH, id: "gone" }]);
    vi.stubGlobal("fetch", async () => {
      return new Response(gzipSync(encodeRawGeometry(geometryOf([MESH]))));
    });
    const project = unitOf([meshPiece(loadedRaw, "hull", "m")]);
    const readText = vi
      .spyOn(navigator.clipboard, "readText")
      .mockResolvedValue(
        serializeClipboardPiece(
          unitOf([meshPiece(loadedRaw, "old", "gone")]),
          "unit",
        ),
      );
    show(project, "hull");
    await screen.findByRole("button", { name: "Script" });
    const insert = vi.spyOn(doc.current, "insert");
    fireEvent.keyDown(window, { key: "v", ctrlKey: true, metaKey: true });

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice.mock.calls[0][0]).toMatchObject({
      title: "Couldn't paste",
      body: "The shapes of the copied pieces are not there any more. Copy the pieces again from a unit that has them.",
    });
    expect(insert).not.toHaveBeenCalled();
    readText.mockRestore();
    vi.unstubAllGlobals();
  });
});

/** An edit can be waiting for the page to draw it, such as a split's, so each of
 *  these has to work from the document the edit is given. */
describe("a module put into a unit that has just been edited (#7302)", () => {
  const block = {
    id: "block",
    name: "block",
    shape: "block",
    shapeId: "block",
    category: "grey",
    colourway: "grey",
    material: "",
    tags: [],
    sourceNames: [],
    packId: "lego",
    bbox: { min: [-1, -1, -1], max: [1, 1, 1] },
    pivot: [0, 0, 0],
  };
  const hull = {
    ...unit().pieces[0],
    id: "hull",
    name: "hull",
    parentId: "base",
    partId: "block",
  };
  const turret: LegoProject = {
    ...unit(),
    id: "mod",
    name: "turret",
    rootPieceId: "gun",
    pieces: [{ ...hull, id: "gun", name: "gun", parentId: null }],
    mount: { piece: "gun", connector: "-y" },
  };

  beforeEach(() => {
    modules = [turret];
    packLoad = loadedPack([block]).then((pack) => ({
      ...pack,
      byId: new Map([[block.id, block]]),
    }));
  });

  /** The names after the one edit made, on the unit with a piece added since. */
  function afterAnotherEdit(project: LegoProject) {
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    expect(edit).toHaveBeenCalledTimes(1);
    const next = edit.mock.calls[0][0]({
      ...project,
      pieces: [...project.pieces, { ...hull, id: "half", name: "half" }],
    }) as LegoProject;
    const [selected] = (doc.current.selectMany as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(next.pieces.find((p) => p.id === selected[0])?.name).toBe("gun");
    return next.pieces.map((piece) => piece.name).sort();
  }
  const tile = () =>
    screen.findByRole("button", { name: "Pick the turret module" });

  it("keeps the edit when placed on a face", async () => {
    const project = unit({ pieces: [...unit().pieces, hull] });
    show(project);
    fireEvent.click(await tile());
    act(() => placement?.onPlace({ parentId: "hull", to: "+y" } as FaceTarget));
    expect(afterAnotherEdit(project)).toEqual(["base", "gun", "half", "hull"]);
  });

  it("keeps the edit when dropped on the ground", async () => {
    const project = unit({ pieces: [...unit().pieces, hull] });
    show(project);
    const button = await tile();
    const view: DragView = {
      aim: () => {},
      clear: () => {},
      resolve: () => ({
        kind: "ground",
        parentId: "base",
        position: [4, 0, 0],
      }),
    };
    if (placement) placement.dragView.current = view;
    fireEvent.doubleClick(button);
    expect(afterAnotherEdit(project)).toEqual(["base", "gun", "half", "hull"]);
  });

  it("keeps the edit when it takes another's place", async () => {
    const module = { id: "mod", instance: "i", rev: "old" };
    expect(moduleStamp(turret)).not.toBe(module.rev);
    const old = { ...hull, id: "old", name: "old", module };
    const project = unit({ pieces: [...unit().pieces, old] });
    show(project);
    fireEvent.click(await screen.findByRole("button", { name: "Update" }));
    expect(afterAnotherEdit(project)).toEqual(["base", "gun", "half"]);
  });
});

describe("the smoothing angle (#6828)", () => {
  async function field() {
    const base = unit({ imported: { source: "/tmp/unit.s3o" } });
    const project = {
      ...base,
      pieces: [
        ...base.pieces,
        {
          id: "hull",
          name: "hull",
          parentId: "base",
          partId: null,
          meshId: "hull",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    } as LegoProject;
    show(project, "hull");
    const input = (await screen.findByLabelText(
      "Smoothing angle",
    )) as HTMLInputElement;
    /** Recalculate, and answer the angle the piece was given. */
    const recalculated = () => {
      const label = screen.getByText("Recalc normals");
      const fix = label.nextElementSibling as HTMLElement;
      fireEvent.click(fix);
      const edit = doc.current.edit as ReturnType<typeof vi.fn>;
      const next = edit.mock.lastCall?.[0](project) as LegoProject;
      return next.pieces.find((p) => p.id === "hull")?.normalsAngle;
    };
    return { input, recalculated };
  }

  const type = (input: HTMLInputElement, value: string) =>
    fireEvent.change(input, { target: { value } });

  it("takes a decimal", async () => {
    const { input, recalculated } = await field();
    type(input, "");
    expect(input.value).toBe("");
    type(input, "22.");
    expect(input.value).toBe("22.");
    type(input, "22.5");
    fireEvent.blur(input);
    expect(input.value).toBe("22.5");
    expect(recalculated()).toBe(22.5);
  });

  it("stays from 0 to 180, and goes back when it is not a number", async () => {
    const { input, recalculated } = await field();
    for (const [typed, kept] of [
      ["225", 180],
      ["-5", 0],
      ["40", 40],
      ["", 40],
      ["abc", 40],
    ] as const) {
      type(input, typed);
      fireEvent.blur(input);
      expect(input.value).toBe(String(kept));
      expect(recalculated()).toBe(kept);
    }
  });
});

describe("the note a part swap leaves (#6828)", () => {
  const beam = (id: string, half: number) => ({
    id,
    name: id,
    shape: "beam",
    shapeId: id,
    category: "grey",
    colourway: "grey",
    material: "",
    tags: ["beam"],
    sourceNames: [],
    packId: "lego",
    bbox: { min: [-half, -half, -half], max: [half, half, half] },
    pivot: [0, 0, 0],
  });

  it("goes when another piece is selected", async () => {
    const parts = [beam("large", 2), beam("small", 0.5)];
    packLoad = loadedPack(parts).then((pack) => ({
      ...(pack as object),
      byId: new Map(parts.map((part) => [part.id, part])),
    }));
    const base = unit();
    const strut = (id: string, over: object = {}) => ({
      id,
      name: id,
      parentId: "base",
      partId: "large",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      ...over,
    });
    const project = {
      ...base,
      pieces: [
        ...base.pieces,
        strut("one", {
          customAnchors: [
            { id: "a", name: "tip", position: [1.5, 0, 0], facing: [1, 0, 0] },
          ],
        }),
        strut("two"),
      ],
    } as unknown as LegoProject;
    const page = () => (
      <MemoryRouter initialEntries={["/lego/p"]}>
        <Routes>
          <Route path="/lego/:id" element={<BuilderPage />} />
        </Routes>
      </MemoryRouter>
    );
    doc.current = session(project, "one");
    const view = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "Change part" }));
    const picker = await screen.findByRole("dialog");
    fireEvent.click(
      within(picker).getByRole("button", { name: "Pick the small part" }),
    );
    expect(await screen.findByText(/Dropped an anchor/)).toBeTruthy();

    doc.current = { ...doc.current, selectedId: "two", selectedIds: ["two"] };
    view.rerender(page());
    expect(screen.getByRole("button", { name: "Change part" })).toBeTruthy();
    expect(screen.queryByText(/Dropped an anchor/)).toBeNull();
  });
});

describe("the side panel with a wide Script drawer (#5412)", () => {
  it("lets the view column shrink and keeps the panel inside the row", async () => {
    show(unit());
    await screen.findByRole("button", { name: "Script" });
    const aside = document.getElementById("lego-aside") as HTMLElement;
    const column = aside.previousElementSibling as HTMLElement;
    // Without min-w-0 the column holds the row at its content's width and
    // pushes the panel off the window.
    expect(column.className).toContain("min-w-0");
    // The panel's content lays out at the width it gets, not the stored one.
    expect(aside.className).toContain("min-w-0");
    expect(aside.className).toContain("max-w-full");
    expect(aside.className).toContain("overflow-x-clip");
  });
});

describe("a unit built from the second of two libraries (#7490)", () => {
  const block = {
    id: "wall",
    name: "wall",
    shape: "block",
    shapeId: "wall",
    category: "grey",
    colourway: "grey",
    material: "",
    tags: ["block", "beam"],
    sourceNames: [],
    packId: "coilbox-indoor",
    bbox: { min: [-1, -1, -1], max: [1, 1, 1] },
    pivot: [0, 0, 0],
  };
  const wall = {
    ...unit().pieces[0],
    id: "bay",
    name: "bay",
    parentId: "base",
    partId: "wall",
  };
  const indoorUnit = () =>
    unit({ packId: "coilbox-indoor", pieces: [...unit().pieces, wall] });
  /** What a piece of a unit of the first library is on the clipboard. */
  const fromLego = unit({
    packId: "lego",
    rootPieceId: "gun",
    pieces: [{ ...wall, id: "gun", parentId: null, partId: "x" }],
  });

  beforeEach(() => {
    packAsked.mockClear();
    notice.mockClear();
    packLoad = loadedPack([block]).then((pack) => ({
      ...pack,
      manifest: {
        ...(pack.manifest as object),
        id: "coilbox-indoor",
        name: "Indoor",
      },
      byId: new Map([[block.id, block]]),
      library: {
        ...pack.library,
        later: true,
        packs: [{ id: "coilbox-indoor" }],
        others: [{ name: "Lego blocks", packs: ["lego"] }],
      },
    }));
  });

  it("is opened with the library its document names", async () => {
    show(indoorUnit());
    await screen.findByRole("button", { name: "Script" });
    expect(packAsked).toHaveBeenCalledExactlyOnceWith({
      packId: "coilbox-indoor",
    });
  });

  it("does not take a piece copied from a unit of the first", async () => {
    const readText = vi
      .spyOn(navigator.clipboard, "readText")
      .mockResolvedValue(serializeClipboardPiece(fromLego, "other"));
    show(indoorUnit());
    await screen.findByRole("button", { name: "Script" });
    const insert = vi.spyOn(doc.current, "insert");
    fireEvent.keyDown(window, { key: "v", ctrlKey: true, metaKey: true });

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice.mock.calls[0][0]).toMatchObject({
      title: "Couldn't paste",
      body: "It is made of parts from Lego blocks, and this unit is built from Indoor. A unit takes parts from one library.",
    });
    expect(insert).not.toHaveBeenCalled();
    readText.mockRestore();
  });

  it("takes the library of the first piece pasted while it has none", async () => {
    const lego = {
      manifest: { id: "lego", version: "1" },
      byId: new Map(),
      library: { packs: [{ id: "lego" }] },
    };
    const readText = vi
      .spyOn(navigator.clipboard, "readText")
      .mockResolvedValue(serializeClipboardPiece(fromLego, "other"));
    show(unit({ packId: "coilbox-indoor" }));
    await screen.findByRole("button", { name: "Script" });
    packLoad = Promise.resolve(lego);
    const insert = vi.spyOn(doc.current, "insert");
    fireEvent.keyDown(window, { key: "v", ctrlKey: true, metaKey: true });

    await waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0][3]).toBe(lego);
    expect(packAsked).toHaveBeenLastCalledWith(
      expect.objectContaining({ packId: "lego" }),
    );
    expect(notice.mock.calls.map(([said]) => said.title)).toEqual([
      expect.stringContaining("Pasted, but"),
    ]);
    readText.mockRestore();
  });

  it("offers the library in its card only while it has nothing of one", async () => {
    show(indoorUnit());
    await screen.findByRole("button", { name: "Script" });
    fireEvent.click(screen.getByRole("button", { name: "walker" }));
    expect(screen.queryByRole("combobox", { name: "Library" })).toBeNull();
    cleanup();

    const empty = unit({ packId: "coilbox-indoor" });
    show(empty);
    await screen.findByRole("button", { name: "Script" });
    fireEvent.click(screen.getByRole("button", { name: "walker" }));
    packLoad = Promise.resolve({ manifest: { id: "lego", version: "7" } });
    fireEvent.click(screen.getByRole("combobox", { name: "Library" }));
    fireEvent.click(await screen.findByRole("option", { name: "Lego blocks" }));
    const edit = doc.current.edit as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0][0](empty)).toMatchObject({
      packId: "lego",
      packVersion: "7",
    });
  });

  it("does not take a compound part of the first", async () => {
    modules = [{ ...fromLego, id: "mod", name: "turret" }];
    show(indoorUnit());
    fireEvent.click(
      await screen.findByRole("button", { name: "Pick the turret module" }),
    );
    expect(notice.mock.calls[0][0]).toMatchObject({
      title: "Add compound part",
      body: expect.stringContaining("made of parts from Lego blocks"),
    });
    expect(doc.current.edit).not.toHaveBeenCalled();
  });

  it("makes no weapon or build arm of parts that only look like it", async () => {
    show(indoorUnit());
    for (const name of ["Add a weapon", "Add a build arm"]) {
      notice.mockClear();
      fireEvent.click(await screen.findByRole("button", { name }));
      expect(notice.mock.calls[0][0]).toMatchObject({
        body: "It is made of parts from Lego blocks, and this unit is built from Indoor. A unit takes parts from one library.",
      });
    }
    expect(doc.current.edit).not.toHaveBeenCalled();
  });
});
