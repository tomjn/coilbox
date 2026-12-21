// @vitest-environment happy-dom
/**
 * The map editor (issue #5973): a new map is made from the drawer and opens in
 * the editor, every change is checked and saved, undo puts a change back, a
 * failed save can be retried, and a problem picks its location.
 */

import { DrawerHost, DrawerProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapItem } from "../bindings";
import { manifestToJson, type ResolvedManifest } from "../handmade/manifest";
import { mapSize, startingManifest } from "./newMap";

const h = vi.hoisted(() => ({
  calls: [] as string[],
  items: [] as unknown[],
  list: vi.fn(),
  create: vi.fn(),
  save: vi.fn(),
  fileImport: vi.fn(),
  fileRemove: vi.fn(),
  remove: vi.fn(),
  open: vi.fn(),
  saveDialog: vi.fn(),
  load: vi.fn(),
  exportMap: vi.fn(),
  imageSize: vi.fn(),
  forEditing: vi.fn(),
  refreshMaps: vi.fn(),
  units: [] as { name: string }[],
  unitsLoading: false,
  otherGame: false,
}));

vi.mock("../bindings", () => ({
  conquestMapList: h.list,
  conquestMapCreate: h.create,
  conquestMapSave: h.save,
  conquestMapFileImport: h.fileImport,
  conquestMapFileRemove: h.fileRemove,
  conquestMapRemove: h.remove,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: h.open,
  save: h.saveDialog,
}));
vi.mock("../handmade/decode", () => ({ imageSize: h.imageSize }));
vi.mock("../handmade/library", () => ({
  loadHandmadeMapForEditing: h.forEditing,
  loadImportedHandmadeMap: h.load,
  exportHandmadeMap: h.exportMap,
}));
vi.mock("../handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: h.refreshMaps,
  useHandmadeMaps: () => ({ maps: [], unreadable: [] }),
}));
vi.mock("../conquests", () => ({
  useGalaxies: () => ({ galaxies: [], loading: false, error: null }),
}));
vi.mock("@/lib/beforeExit", () => ({ onBeforeExit: () => () => {} }));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({
    data: {
      games: [
        {
          name: "Test Game 1.0",
          info: { shortname: "TG", version: "1.0" },
          primaryArchive: { name: "tg.sdz" },
        },
        ...(h.otherGame
          ? [
              {
                name: "Other Game 2.0",
                info: { shortname: "OG", version: "2.0" },
                primaryArchive: { name: "og.sdz" },
              },
            ]
          : []),
      ],
    },
  }),
}));

// The picker reads the game's units from an engine, which a test has none of.
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({
    units: h.units,
    loading: h.unitsLoading,
    resolved: "Test Game 1.0",
  }),
}));
vi.mock("@/content/pages/components/UnitPicker", () => ({
  UnitGameProvider: ({ children }: { children: ReactNode }) => children,
  UnitPickerButton: ({
    units,
    loading,
    placeholder,
    onValueChange,
  }: {
    units: { name: string }[];
    loading?: boolean;
    placeholder?: string;
    onValueChange: (unit: string) => void;
  }) => (
    <div>
      <button type="button" disabled={units.length === 0}>
        {loading ? "Reading units" : placeholder}
      </button>
      {units.map((u) => (
        <button
          key={u.name}
          type="button"
          onClick={() => onValueChange(u.name)}
        >
          {`Pick ${u.name}`}
        </button>
      ))}
    </div>
  ),
}));

import MapEditorPage from "./MapEditorPage";
import { NewMapForm } from "./NewMapForm";

/** The drawer's form, which goes to the editor once the map is made. */
function NewMapThenEditor() {
  const navigate = useNavigate();
  return <NewMapForm onCreated={(id) => navigate(`/map-editor/${id}`)} />;
}

function renderAt(path: string) {
  return render(
    <DrawerProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/new" element={<NewMapThenEditor />} />
          <Route path="/map-editor/:id" element={<MapEditorPage />} />
        </Routes>
      </MemoryRouter>
      <DrawerHost />
    </DrawerProvider>,
  );
}

const STARMAP = startingManifest({
  id: "deep",
  name: "Deep",
  game: "TG",
  kind: "space",
  size: mapSize("space"),
});

function folder(json: string): HandmadeMapItem {
  const id = JSON.parse(json).id as string;
  return { folder: id, source: "imported", manifest: json, files: [] };
}

/** The `map.json` text the last save wrote, parsed. */
const lastSaved = () =>
  JSON.parse(h.save.mock.calls.at(-1)?.[0].json ?? "null");

beforeEach(() => {
  h.calls = [];
  h.units = [];
  h.unitsLoading = false;
  h.otherGame = false;
  for (const mock of [
    h.list,
    h.create,
    h.save,
    h.fileImport,
    h.fileRemove,
    h.remove,
    h.open,
    h.saveDialog,
    h.load,
    h.exportMap,
    h.imageSize,
    h.forEditing,
    h.refreshMaps,
  ]) {
    mock.mockReset();
  }
  h.items = [folder(manifestToJson(STARMAP))];
  h.list.mockImplementation(async () => ({ items: h.items }));
  h.create.mockImplementation(async ({ json }: { json: string }) => {
    h.calls.push("create");
    h.items = [folder(json)];
    return { id: JSON.parse(json).id };
  });
  h.save.mockImplementation(async ({ json }: { json: string }) => {
    h.calls.push("save");
    h.items = [folder(json)];
    return { json };
  });
  h.fileImport.mockImplementation(async ({ role }: { role: string }) => {
    h.calls.push(`import ${role}`);
    const file = `${role}-tok.png`;
    return { file, files: [file] };
  });
  h.imageSize.mockImplementation(async () => {
    h.calls.push("imageSize");
    return { width: 2000, height: 1000 };
  });
  h.remove.mockResolvedValue({});
  h.fileRemove.mockResolvedValue({ deleted: true });
  h.refreshMaps.mockResolvedValue(undefined);
  h.load.mockResolvedValue({ ok: true });
  h.exportMap.mockResolvedValue(undefined);
  h.forEditing.mockResolvedValue({
    parts: {
      nodes: [],
      links: [],
      blockedBorders: [],
      errors: [],
      warnings: [],
    },
  });
});
afterEach(cleanup);

/** Fill in the drawer and press Create. */
async function makeMap(kind: "Land map" | "Starmap") {
  renderAt("/new");
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Two Shores" },
  });
  fireEvent.click(screen.getByRole("radio", { name: kind }));
  if (kind === "Land map") {
    h.open.mockResolvedValueOnce("/pictures/land.png");
    fireEvent.click(screen.getByRole("button", { name: "Choose Picture" }));
    await screen.findByText("land.png");
  }
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
}

describe("making a map", () => {
  it("opens a new starmap in the editor with its one star", async () => {
    await makeMap("Starmap");
    expect(
      await screen.findByRole("button", { name: "Location 1" }),
    ).toBeTruthy();
    expect(h.calls).toEqual(["create"]);
    const made = JSON.parse(h.create.mock.calls[0][0].json);
    expect(made).toMatchObject({
      id: "two-shores",
      kind: "space",
      title: "Two Shores",
      game: { shortname: "TG" },
    });
    expect(screen.getByRole("heading", { name: "Two Shores" })).toBeTruthy();
  });

  it("makes a land map in four steps, in order", async () => {
    await makeMap("Land map");
    await screen.findByRole("button", { name: "Location 1" });
    expect(h.calls).toEqual(["create", "import picture", "imageSize", "save"]);
    expect(h.imageSize.mock.calls[0][0]).toContain(
      "two-shores/picture-tok.png",
    );
    const saved = lastSaved();
    expect(saved.files).toEqual({ picture: "picture-tok.png" });
    expect(saved.size).toEqual({ width: 1024, height: 512 });
    expect(saved.regions).toEqual({ mode: "auto" });
    expect(saved.provinces[0].anchor).toEqual([512, 256]);
  });

  it("removes the folder and says why when the picture is refused", async () => {
    h.fileImport.mockRejectedValue(new Error("A picture must be a .png file."));
    await makeMap("Land map");
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("A picture must be a .png file."),
    );
    expect(h.remove).toHaveBeenCalledWith({ id: "two-shores" });
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe("editing a map", () => {
  async function openStarmap() {
    renderAt("/map-editor/deep");
    return (await screen.findByRole("textbox", {
      name: "Title",
    })) as HTMLInputElement;
  }

  it("saves a title when the field loses focus", async () => {
    const title = await openStarmap();
    fireEvent.change(title, { target: { value: "Deeper" } });
    expect(h.save).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("Unsaved");
    fireEvent.blur(title);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(lastSaved().title).toBe("Deeper");
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Saved"),
    );
  });

  it("puts the old title back on undo, and saves it", async () => {
    const title = await openStarmap();
    fireEvent.change(title, { target: { value: "Deeper" } });
    fireEvent.blur(title);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(title.value).toBe("Deep");
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
    expect(lastSaved().title).toBe("Deep");
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(title.value).toBe("Deeper");
  });

  it("drops a change the parser refuses and says why", async () => {
    const title = await openStarmap();
    fireEvent.change(title, { target: { value: "" } });
    fireEvent.blur(title);
    expect(
      await screen.findByText(/title must be text and cannot be empty/),
    ).toBeTruthy();
    expect(title.value).toBe("Deep");
    expect(h.save).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  describe("Export", () => {
    it("saves the last edit, asks where, then writes the zip", async () => {
      h.saveDialog.mockImplementation(async () => {
        h.calls.push("dialog");
        return "/out/deep.zip";
      });
      h.load.mockImplementation(async () => {
        h.calls.push("load");
        return { ok: true };
      });
      h.exportMap.mockImplementation(async () => {
        h.calls.push("export");
      });
      const title = await openStarmap();
      fireEvent.change(title, { target: { value: "Deeper" } });
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      await waitFor(() => expect(h.exportMap).toHaveBeenCalled());
      expect(h.calls).toEqual(["save", "load", "dialog", "export"]);
      expect(lastSaved().title).toBe("Deeper");
      expect(h.load).toHaveBeenCalledWith("deep");
      expect(h.saveDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          defaultPath: "deep.zip",
          filters: [{ name: "Hand-made map", extensions: ["zip"] }],
        }),
      );
      expect(h.exportMap).toHaveBeenCalledWith("deep", "/out/deep.zip");
    });

    it("writes nothing when the save dialog is cancelled", async () => {
      h.saveDialog.mockResolvedValue(null);
      await openStarmap();
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      await waitFor(() => expect(h.saveDialog).toHaveBeenCalled());
      expect(h.exportMap).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("shows the reader's errors and does not ask where to save", async () => {
      h.load.mockResolvedValue({
        ok: false,
        errors: [{ code: "file-missing", message: "picture.png is missing." }],
      });
      await openStarmap();
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      expect(await screen.findByText("picture.png is missing.")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain(
        "cannot be exported",
      );
      expect(h.saveDialog).not.toHaveBeenCalled();
      expect(h.exportMap).not.toHaveBeenCalled();
    });

    it("shows a failed write in a banner", async () => {
      h.saveDialog.mockResolvedValue("/out/deep.zip");
      h.exportMap.mockRejectedValue(new Error("The disk is full."));
      await openStarmap();
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      expect(await screen.findByText("The disk is full.")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain(
        "was not exported",
      );
    });
  });

  it("offers Retry when a save fails, and saves again", async () => {
    h.save.mockRejectedValueOnce(new Error("The disk is full."));
    const title = await openStarmap();
    fireEvent.change(title, { target: { value: "Deeper" } });
    fireEvent.blur(title);
    expect(await screen.findByText("The disk is full.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
    expect(lastSaved().title).toBe("Deeper");
    await waitFor(() =>
      expect(screen.queryByText("The disk is full.")).toBeNull(),
    );
  });

  describe("the problems drawer", () => {
    // The editor words this problem for the Link tool, whatever the reader said.
    const UNREACHABLE =
      'The star "Location 1" cannot be reached from the rest of the map. Join it to another star with the Link tool.';
    const problemsReading = (messages: string[]) => ({
      parts: {
        nodes: [],
        links: [],
        blockedBorders: [],
        errors: messages.map((message, i) => ({
          code: "unreachable",
          id: `loc-${i + 1}`,
          name: `Location ${i + 1}`,
          message,
        })),
        warnings: [],
      },
    });

    it("has a disabled button that says so when the map has no problems", async () => {
      await openStarmap();
      const button = screen.getByRole("button", {
        name: "No problems",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("shows the number of problems on the button", async () => {
      h.forEditing.mockResolvedValue(problemsReading(["One.", "Two."]));
      await openStarmap();
      const button = (await screen.findByRole("button", {
        name: "Problems: 2",
      })) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });

    it("keeps the list out of the side panel", async () => {
      h.forEditing.mockResolvedValue(problemsReading([UNREACHABLE]));
      await openStarmap();
      await screen.findByRole("button", { name: "Problems: 1" });
      expect(screen.queryByText(UNREACHABLE)).toBeNull();
      expect(screen.queryByRole("heading", { name: "Problems" })).toBeNull();
    });

    it("opens the list in full in a drawer", async () => {
      h.forEditing.mockResolvedValue(problemsReading([UNREACHABLE]));
      await openStarmap();
      fireEvent.click(
        await screen.findByRole("button", { name: "Problems: 1" }),
      );
      expect(await screen.findByRole("dialog")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Problems" })).toBeTruthy();
      expect(screen.getByText(UNREACHABLE)).toBeTruthy();
    });

    it("disables Export while the map has an error, but not a warning", async () => {
      h.forEditing.mockResolvedValue(problemsReading([UNREACHABLE]));
      await openStarmap();
      await screen.findByRole("button", { name: "Problems: 1" });
      const exportButton = screen.getByRole("button", {
        name: "Export",
      }) as HTMLButtonElement;
      expect(exportButton.disabled).toBe(true);

      cleanup();
      h.forEditing.mockResolvedValue({
        parts: {
          ...problemsReading([]).parts,
          warnings: [{ code: "surround-unusable", message: "A warning." }],
        },
      });
      await openStarmap();
      await screen.findByRole("button", { name: "Problems: 1" });
      expect(
        (screen.getByRole("button", { name: "Export" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });

    it("picks a location from a problem that names it, and closes", async () => {
      h.forEditing.mockResolvedValue(problemsReading([UNREACHABLE]));
      await openStarmap();
      const marker = screen.getByRole("button", { name: "Location 1" });
      expect(marker.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(
        await screen.findByRole("button", { name: "Problems: 1" }),
      );
      fireEvent.click(await screen.findByRole("button", { name: UNREACHABLE }));
      expect(marker.getAttribute("aria-pressed")).toBe("true");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });
  });

  it("removes a file picked during the visit that the map no longer names", async () => {
    const land = startingManifest({
      id: "deep",
      name: "Deep",
      game: "TG",
      kind: "land",
      picture: "picture-old.png",
      size: mapSize("land", { width: 2000, height: 1000 }),
    });
    h.items = [folder(manifestToJson(land))];
    h.open.mockResolvedValue("/pictures/height.png");
    const { unmount } = renderAt("/map-editor/deep");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(lastSaved().files.heightmap).toBe("heightmap-tok.png");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
    await act(async () => unmount());
    await waitFor(() =>
      expect(h.fileRemove).toHaveBeenCalledWith({
        id: "deep",
        name: "heightmap-tok.png",
      }),
    );
    expect(h.refreshMaps).toHaveBeenCalled();
  });
});

describe("locations", () => {
  /** The stage fills a 1000 by 1000 box, so a pixel is 1.024 map units on a
   * starmap, which is 1024 units across. */
  const PIXEL = 1.024;
  let box: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 1000,
      width: 1000,
      height: 1000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  });
  afterEach(() => box.mockRestore());

  /** A starmap with its capital and one more star, opened in the editor. */
  async function openTwoStars() {
    const two: ResolvedManifest = {
      ...STARMAP,
      locations: [
        ...STARMAP.locations,
        { id: "loc-2", name: "Location 2", pos: [200, 200] },
      ],
    };
    h.items = [folder(manifestToJson(two))];
    renderAt("/map-editor/deep");
    await screen.findByRole("button", { name: "Location 2" });
  }
  const stage = () => screen.getByRole("application", { name: "Map" });
  const marker = (name: string) => screen.getByRole("button", { name });
  const savedStars = () => lastSaved().locations as Location[];
  type Location = { id: string; name: string; pos: [number, number] };

  it("places locations with the tool, which stays on until Escape", async () => {
    renderAt("/map-editor/deep");
    await screen.findByRole("button", { name: "Location 1" });
    fireEvent.click(screen.getByRole("radio", { name: "Location" }));
    fireEvent.click(stage(), { clientX: 250, clientY: 500 });
    fireEvent.click(stage(), { clientX: 500, clientY: 250 });
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
    expect(savedStars().map((l) => [l.id, l.name, l.pos])).toEqual([
      ["loc-1", "Location 1", [512, 512]],
      ["loc-2", "Location 2", [256, 512]],
      ["loc-3", "Location 3", [512, 256]],
    ]);
    expect(marker("Location 3").getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(
      screen
        .getByRole("radio", { name: "Select" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("moves a marker with the pointer and saves once on release", async () => {
    await openTwoStars();
    const star = marker("Location 2");
    const press = { pointerId: 1, button: 0 };
    fireEvent.pointerDown(star, { ...press, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(star, { ...press, clientX: 150, clientY: 100 });
    fireEvent.pointerMove(star, { ...press, clientX: 200, clientY: 150 });
    expect(star.style.left).toBe(`${((200 + 100 * PIXEL) / 1024) * 100}%`);
    expect(h.save).not.toHaveBeenCalled();
    fireEvent.pointerUp(star, { ...press, clientX: 200, clientY: 150 });
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(savedStars().find((l) => l.id === "loc-2")?.pos).toEqual([
      302.4, 251.2,
    ]);
  });

  it("moves the selected location with the arrow keys and saves on key up", async () => {
    await openTwoStars();
    fireEvent.click(marker("Location 2"));
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });
    expect(h.save).not.toHaveBeenCalled();
    fireEvent.keyUp(document.body, { key: "ArrowDown" });
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(savedStars().find((l) => l.id === "loc-2")?.pos).toEqual([202, 210]);
  });

  it("renames a location on blur and keeps its id", async () => {
    await openTwoStars();
    fireEvent.click(marker("Location 2"));
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Sirius" } });
    expect(h.save).not.toHaveBeenCalled();
    fireEvent.blur(name);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(savedStars().find((l) => l.id === "loc-2")?.name).toBe("Sirius");
    expect(marker("Sirius")).toBeTruthy();
  });

  it("puts the old name back when the new one is empty", async () => {
    await openTwoStars();
    fireEvent.click(marker("Location 2"));
    const name = screen.getByRole("textbox", {
      name: "Name",
    }) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.blur(name);
    await waitFor(() => expect(name.value).toBe("Location 2"));
    expect(h.save).not.toHaveBeenCalled();
  });

  it("deletes a location with the Delete key, and undo brings it back", async () => {
    await openTwoStars();
    fireEvent.click(marker("Location 2"));
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(screen.queryByRole("button", { name: "Location 2" })).toBeNull();
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(savedStars().map((l) => l.id)).toEqual(["loc-1"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(marker("Location 2")).toBeTruthy();
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
  });

  it("deletes a location with the Delete button", async () => {
    await openTwoStars();
    fireEvent.click(marker("Location 2"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("button", { name: "Location 2" })).toBeNull();
  });

  it("refuses to delete a capital and says which faction it leads", async () => {
    await openTwoStars();
    fireEvent.click(marker("Location 1"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(
      await screen.findByText(
        /Location 1 is the capital of Player\. Move the capital/,
      ),
    ).toBeTruthy();
    expect(marker("Location 1")).toBeTruthy();
    expect(h.save).not.toHaveBeenCalled();
  });

  describe("on a land map with painted regions", () => {
    async function openPainted() {
      const land = startingManifest({
        id: "deep",
        name: "Deep",
        game: "TG",
        kind: "land",
        picture: "picture.png",
        size: mapSize("land", { width: 2000, height: 1000 }),
      });
      const { regions: _regions, ...rest } = land;
      const painted: ResolvedManifest = {
        ...rest,
        files: { picture: "picture.png", provinces: "provinces.png" },
        provinces: [
          {
            id: "north",
            name: "North",
            color: "#ff0000",
            owner: "player",
            capital: true,
          },
          { id: "south", name: "South", color: "#00ff00" },
        ],
      };
      h.items = [folder(manifestToJson(painted))];
      const node = (id: string, pos: [number, number]) => ({
        id,
        pos,
        name: id,
        owner: "neutral",
      });
      h.forEditing.mockResolvedValue({
        parts: {
          nodes: [node("north", [300, 200]), node("south", [700, 300])],
          links: [],
          blockedBorders: [],
          errors: [],
          warnings: [],
        },
      });
      renderAt("/map-editor/deep");
      await screen.findByRole("button", { name: "South" });
    }

    it("offers a painted province only a name and a blurb", async () => {
      await openPainted();
      fireEvent.click(marker("South"));
      expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
      expect(screen.getByRole("textbox", { name: "Blurb" })).toBeTruthy();
      expect(screen.queryByRole("spinbutton")).toBeNull();
      expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
      const press = { pointerId: 1, button: 0 };
      fireEvent.pointerDown(marker("South"), {
        ...press,
        clientX: 10,
        clientY: 10,
      });
      fireEvent.pointerMove(marker("South"), {
        ...press,
        clientX: 90,
        clientY: 90,
      });
      fireEvent.pointerUp(marker("South"), {
        ...press,
        clientX: 90,
        clientY: 90,
      });
      fireEvent.keyDown(document.body, { key: "Delete" });
      expect(h.save).not.toHaveBeenCalled();
      expect(marker("South")).toBeTruthy();
    });

    it("adds a point location with the tool", async () => {
      await openPainted();
      fireEvent.click(screen.getByRole("radio", { name: "Location" }));
      fireEvent.click(stage(), { clientX: 500, clientY: 500 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      const saved = lastSaved();
      expect(saved.provinces).toHaveLength(2);
      expect(saved.locations).toHaveLength(1);
      expect(saved.locations[0]).toMatchObject({
        id: "loc-1",
        name: "Location 1",
        pos: [512, 256],
      });
      expect(screen.getByRole("spinbutton", { name: "X" })).toBeTruthy();
    });
  });

  describe("links", () => {
    type Pairs = [string, string][];
    const linkButton = (a: string, b: string) =>
      screen.getByRole("button", { name: `Link between ${a} and ${b}` });
    const tool = (name: string) => screen.getByRole("radio", { name });
    const saved = () => lastSaved() as Record<string, Pairs>;

    /** North and south touch and form the only border. East and the island
     * touch nothing. */
    async function openLand(over: Partial<ResolvedManifest> = {}) {
      const land = startingManifest({
        id: "deep",
        name: "Deep",
        game: "TG",
        kind: "land",
        picture: "picture.png",
        size: mapSize("land", { width: 2000, height: 1000 }),
      });
      const { regions: _regions, ...rest } = land;
      const painted: ResolvedManifest = {
        ...rest,
        files: { picture: "picture.png", provinces: "provinces.png" },
        provinces: [
          {
            id: "north",
            name: "North",
            color: "#ff0000",
            owner: "player",
            capital: true,
          },
          { id: "south", name: "South", color: "#00ff00" },
          { id: "east", name: "East", color: "#0000ff" },
        ],
        locations: [{ id: "island", name: "Island", pos: [900, 400] }],
        ...over,
      };
      h.items = [folder(manifestToJson(painted))];
      const node = (id: string, name: string, pos: [number, number]) => ({
        id,
        pos,
        name,
        owner: "neutral",
      });
      h.forEditing.mockResolvedValue({
        parts: {
          nodes: [
            node("north", "North", [300, 200]),
            node("south", "South", [700, 300]),
            node("east", "East", [500, 400]),
          ],
          links: [],
          borders: [["north", "south"]],
          blockedBorders: [],
          errors: [],
          warnings: [],
        },
      });
      renderAt("/map-editor/deep");
      await screen.findByRole("button", {
        name: "Link between North and South",
      });
    }

    /** Pick a Kind from the field's menu. */
    function pickKind(option: string) {
      fireEvent.click(screen.getByRole("combobox", { name: "Kind" }));
      fireEvent.click(screen.getByRole("option", { name: option }));
    }

    it("selects a link from the button at its middle", async () => {
      await openLand();
      const button = linkButton("North", "South");
      expect(button.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(button);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("heading", { name: "Link" })).toBeTruthy();
      expect(screen.getByText("North to South")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Kind" }).textContent).toBe(
        "Border",
      );
    });

    it("gives a link a size of at least 24 pixels", async () => {
      await openLand();
      expect(linkButton("North", "South").className).toContain("size-6");
    });

    it("changes a border to a road with the Kind field, and saves once", async () => {
      await openLand();
      fireEvent.click(linkButton("North", "South"));
      pickKind("Road");
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().roads).toEqual([["north", "south"]]);
      expect(saved().crossings ?? []).toEqual([]);
      expect(screen.getByRole("combobox", { name: "Kind" }).textContent).toBe(
        "Road",
      );
    });

    it("offers Crossing and Road for a pair that does not touch, with Remove", async () => {
      await openLand({ crossings: [["east", "north"]] });
      fireEvent.click(linkButton("East", "North"));
      expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
      fireEvent.click(screen.getByRole("combobox", { name: "Kind" }));
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "Crossing",
        "Road",
      ]);
      fireEvent.keyDown(document.body, { key: "Escape" });
    });

    it("unblocks a blocked border by setting it to Border", async () => {
      await openLand({ blockedBorders: [["north", "south"]] });
      fireEvent.click(linkButton("North", "South"));
      expect(screen.getByRole("combobox", { name: "Kind" }).textContent).toBe(
        "Blocked",
      );
      pickKind("Border");
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().blockedBorders ?? []).toEqual([]);
    });

    it("joins two locations that do not touch with the Link tool", async () => {
      await openLand();
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("East"));
      expect(marker("East").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(marker("Island"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().crossings).toEqual([["east", "island"]]);
      expect(linkButton("East", "Island").getAttribute("aria-pressed")).toBe(
        "true",
      );
      expect(marker("East").getAttribute("aria-pressed")).toBe("false");
    });

    it("selects the link a pair already has with the Link tool", async () => {
      await openLand();
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("South"));
      fireEvent.click(marker("North"));
      expect(h.save).not.toHaveBeenCalled();
      expect(linkButton("North", "South").getAttribute("aria-pressed")).toBe(
        "true",
      );
    });

    it("unblocks a blocked pair that touches with the Link tool", async () => {
      await openLand({ blockedBorders: [["north", "south"]] });
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("North"));
      fireEvent.click(marker("South"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().blockedBorders ?? []).toEqual([]);
      expect(linkButton("North", "South").getAttribute("aria-pressed")).toBe(
        "true",
      );
    });

    it("clears the first choice on Escape, and on a second click", async () => {
      await openLand();
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("East"));
      expect(marker("East").getAttribute("aria-pressed")).toBe("true");
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(marker("East").getAttribute("aria-pressed")).toBe("false");
      expect(tool("Link").getAttribute("aria-checked")).toBe("true");
      fireEvent.click(marker("East"));
      fireEvent.click(marker("East"));
      expect(marker("East").getAttribute("aria-pressed")).toBe("false");
      expect(h.save).not.toHaveBeenCalled();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(tool("Select").getAttribute("aria-checked")).toBe("true");
    });

    it("blocks a link between regions that touch with Delete", async () => {
      await openLand();
      fireEvent.click(linkButton("North", "South"));
      fireEvent.keyDown(document.body, { key: "Delete" });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().blockedBorders).toEqual([["north", "south"]]);
      // The blocked border can still be seen and selected.
      expect(linkButton("North", "South").getAttribute("aria-pressed")).toBe(
        "true",
      );
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      expect(saved().blockedBorders ?? []).toEqual([]);
    });

    it("removes a link between regions that do not touch with Delete", async () => {
      await openLand({ roads: [["east", "island"]] });
      fireEvent.click(linkButton("East", "Island"));
      fireEvent.keyDown(document.body, { key: "Delete" });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().roads ?? []).toEqual([]);
      expect(
        screen.queryByRole("button", { name: "Link between East and Island" }),
      ).toBeNull();
      expect(screen.queryByRole("heading", { name: "Link" })).toBeNull();
    });

    it("removes that link with the Remove button as well", async () => {
      await openLand({ crossings: [["east", "island"]] });
      fireEvent.click(linkButton("East", "Island"));
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().crossings ?? []).toEqual([]);
    });

    it("offers no Remove for a pair that touches", async () => {
      await openLand();
      fireEvent.click(linkButton("North", "South"));
      expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    });

    it("adds a lane to a starmap with the Link tool, and removes it", async () => {
      await openTwoStars();
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("Location 2"));
      fireEvent.click(marker("Location 1"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(saved().lanes).toEqual([["loc-2", "loc-1"]]);
      const lane = linkButton("Location 2", "Location 1");
      expect(lane.getAttribute("aria-pressed")).toBe("true");
      expect(screen.queryByRole("combobox", { name: "Kind" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      expect(saved().lanes ?? []).toEqual([]);
      expect(
        screen.queryByRole("button", { name: /^Link between/ }),
      ).toBeNull();
    });

    it("does not add a lane twice, whichever way round", async () => {
      await openTwoStars();
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("Location 1"));
      fireEvent.click(marker("Location 2"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      fireEvent.click(marker("Location 2"));
      fireEvent.click(marker("Location 1"));
      expect(h.save).toHaveBeenCalledTimes(1);
      expect(
        screen.getAllByRole("button", { name: /^Link between/ }),
      ).toHaveLength(1);
    });

    it("removes a lane with Delete, and undo brings it back", async () => {
      await openTwoStars();
      fireEvent.click(tool("Link"));
      fireEvent.click(marker("Location 1"));
      fireEvent.click(marker("Location 2"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      fireEvent.keyDown(document.body, { key: "Delete" });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      expect(saved().lanes ?? []).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(3));
      expect(saved().lanes).toEqual([["loc-1", "loc-2"]]);
    });

    it("words an unreachable star for the editor, not for map.json", async () => {
      h.forEditing.mockResolvedValue({
        parts: {
          nodes: [],
          links: [],
          borders: [],
          blockedBorders: [],
          errors: [
            {
              code: "unreachable",
              id: "loc-2",
              name: "Location 2",
              message:
                "The star Location 2 cannot be reached. Add a lane in map.json.",
            },
          ],
          warnings: [],
        },
      });
      await openTwoStars();
      fireEvent.click(
        await screen.findByRole("button", { name: "Problems: 1" }),
      );
      expect(
        await screen.findByText(
          'The star "Location 2" cannot be reached from the rest of the map. Join it to another star with the Link tool.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/map\.json/)).toBeNull();
    });
  });
});

describe("placed models", () => {
  /** The stage fills a 1000 by 1000 box, so a pixel is 1.024 map units on a
   * starmap, which is 1024 units across. */
  const PIXEL = 1.024;
  let box: ReturnType<typeof vi.spyOn>;
  /** The text of each `.gltf` file the editor fetches, by file name. */
  let texts: Record<string, string>;
  beforeEach(() => {
    box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 1000,
      width: 1000,
      height: 1000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    texts = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const text =
          texts[decodeURIComponent(String(url)).split("/").at(-1) ?? ""];
        return text === undefined
          ? { ok: false }
          : { ok: true, text: async () => text };
      }),
    );
  });
  afterEach(() => {
    box.mockRestore();
    vi.unstubAllGlobals();
  });

  const CAIRN = { file: "cairn.gltf" };
  const AMMOBOX = { game: "ammobox" };
  type Placed = {
    model: { file?: string; game?: string };
    pos: [number, number];
    height?: number;
    rotation?: number;
    scale?: number;
  };
  const savedModels = () => lastSaved().models as Placed[];
  const stage = () => screen.getByRole("application", { name: "Map" });
  /** A model's marker on the stage, which the list in the panel shares a name with. */
  const marker = (name: string, nth = 0) =>
    within(stage()).getAllByRole("button", { name })[nth];
  const listed = () =>
    within(screen.getByRole("list", { name: "Models" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
  const listItem = (name: string) =>
    within(screen.getByRole("list", { name: "Models" })).getByRole("button", {
      name,
    });
  const tool = (name: string) => screen.getByRole("radio", { name });
  const field = (name: string) =>
    screen.getByRole("spinbutton", { name }) as HTMLInputElement;
  const gltf = (uris: string[]) =>
    JSON.stringify({
      buffers: [{ uri: uris[0] }],
      images: uris.slice(1).map((uri) => ({ uri })),
    });

  /** A starmap that places a cairn at 100,100 and a game model at 300,300. */
  async function openWithModels(models: Placed[] = []) {
    const starmap = {
      ...STARMAP,
      models: [
        { model: CAIRN, pos: [100, 100] },
        { model: AMMOBOX, pos: [300, 300] },
        ...models,
      ],
    } as ResolvedManifest;
    h.items = [folder(manifestToJson(starmap))];
    const rendered = renderAt("/map-editor/deep");
    await screen.findAllByRole("button", { name: "cairn.gltf" });
    return rendered;
  }

  it("shows each placed model as a marker, and lists the different ones", async () => {
    await openWithModels([{ model: CAIRN, pos: [500, 500] }]);
    expect(
      within(stage()).getAllByRole("button", { name: "cairn.gltf" }),
    ).toHaveLength(2);
    expect(marker("ammobox")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Models" })).toBeNull();
    fireEvent.click(tool("Model"));
    expect(listed()).toEqual(["cairn.gltf", "ammobox"]);
  });

  it("turns a marker's tick with the rotation, at 90 towards the right", async () => {
    await openWithModels([{ model: CAIRN, pos: [500, 500], rotation: 90 }]);
    const tick = (name: string, nth: number) =>
      marker(name, nth).querySelector("svg") as SVGElement;
    expect(tick("ammobox", 0).style.transform).toBe("rotate(0deg)");
    expect(tick("cairn.gltf", 1).style.transform).toBe("rotate(-90deg)");
  });

  it("selects a model by its marker, and gives it its own panel", async () => {
    await openWithModels();
    fireEvent.click(marker("ammobox"));
    expect(marker("ammobox").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name: "Model" })).toBeTruthy();
    expect(field("X").value).toBe("300");
    expect(field("Y").value).toBe("300");
    fireEvent.click(stage());
    expect(marker("ammobox").getAttribute("aria-pressed")).toBe("false");
  });

  describe("the Model tool", () => {
    it("chooses the model in the list", async () => {
      await openWithModels();
      fireEvent.click(tool("Model"));
      expect(listItem("cairn.gltf").getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(listItem("ammobox"));
      expect(listItem("ammobox").getAttribute("aria-pressed")).toBe("true");
      expect(listItem("cairn.gltf").getAttribute("aria-pressed")).toBe("false");
    });

    it("imports a picked file with Add file, adds it to the list and chooses it", async () => {
      await openWithModels();
      h.open.mockResolvedValueOnce("/models/rock.glb");
      h.fileImport.mockResolvedValueOnce({
        file: "rock-tok.glb",
        files: ["rock-tok.glb"],
      });
      fireEvent.click(tool("Model"));
      fireEvent.click(screen.getByRole("button", { name: "Add file" }));
      await waitFor(() =>
        expect(listItem("rock-tok.glb").getAttribute("aria-pressed")).toBe(
          "true",
        ),
      );
      expect(h.open).toHaveBeenCalledWith(
        expect.objectContaining({
          multiple: false,
          filters: [expect.objectContaining({ extensions: ["gltf", "glb"] })],
        }),
      );
      expect(h.fileImport).toHaveBeenCalledWith({
        id: "deep",
        srcPath: "/models/rock.glb",
        role: "model",
      });
      expect(listed()).toEqual(["cairn.gltf", "ammobox", "rock-tok.glb"]);
      // Choosing it is not placing it.
      expect(h.save).not.toHaveBeenCalled();
    });

    it("says why when the file is refused, and adds nothing", async () => {
      await openWithModels();
      h.open.mockResolvedValueOnce("/models/rock.obj");
      h.fileImport.mockRejectedValueOnce(new Error("A model must be a glTF."));
      fireEvent.click(tool("Model"));
      fireEvent.click(screen.getByRole("button", { name: "Add file" }));
      expect(await screen.findByRole("alert")).toHaveProperty(
        "textContent",
        expect.stringContaining("A model must be a glTF."),
      );
      expect(listed()).toEqual(["cairn.gltf", "ammobox"]);
    });

    it("does nothing when the file dialog is cancelled", async () => {
      await openWithModels();
      h.open.mockResolvedValueOnce(null);
      fireEvent.click(tool("Model"));
      fireEvent.click(screen.getByRole("button", { name: "Add file" }));
      await waitFor(() => expect(h.open).toHaveBeenCalled());
      expect(h.fileImport).not.toHaveBeenCalled();
    });

    it("adds a unit from the game with Add from game, and chooses it", async () => {
      h.units = [{ name: "armcom" }];
      await openWithModels();
      fireEvent.click(tool("Model"));
      fireEvent.click(screen.getByRole("button", { name: "Pick armcom" }));
      expect(listed()).toEqual(["cairn.gltf", "ammobox", "armcom"]);
      expect(listItem("armcom").getAttribute("aria-pressed")).toBe("true");
    });

    it("turns Add from game off when the game has no units, and says it is reading", async () => {
      h.unitsLoading = true;
      await openWithModels();
      fireEvent.click(tool("Model"));
      const button = screen.getByRole("button", {
        name: "Reading units",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("places the chosen model on a click, selects it, and stays on", async () => {
      await openWithModels();
      fireEvent.click(tool("Model"));
      fireEvent.click(listItem("ammobox"));
      fireEvent.click(stage(), { clientX: 250, clientY: 500 });
      fireEvent.click(stage(), { clientX: 500, clientY: 250 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      expect(savedModels().slice(2)).toEqual([
        { model: AMMOBOX, pos: [256, 512] },
        { model: AMMOBOX, pos: [512, 256] },
      ]);
      expect(marker("ammobox", 2).getAttribute("aria-pressed")).toBe("true");
      expect(marker("ammobox", 1).getAttribute("aria-pressed")).toBe("false");
      expect(tool("Model").getAttribute("aria-checked")).toBe("true");
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(tool("Select").getAttribute("aria-checked")).toBe("true");
    });

    it("places nothing while no model is chosen", async () => {
      await openWithModels();
      fireEvent.click(tool("Model"));
      fireEvent.click(stage(), { clientX: 250, clientY: 500 });
      expect(h.save).not.toHaveBeenCalled();
      expect(
        (screen.getByRole("button", { name: "Add model" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    });

    it("places the chosen model at the middle of the view with Add model", async () => {
      await openWithModels();
      fireEvent.click(tool("Model"));
      fireEvent.click(listItem("cairn.gltf"));
      fireEvent.click(screen.getByRole("button", { name: "Add model" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels()[2]).toEqual({ model: CAIRN, pos: [512, 512] });
    });

    it("places a model on a land map as well", async () => {
      const land = {
        ...startingManifest({
          id: "deep",
          name: "Deep",
          game: "TG",
          kind: "land",
          picture: "picture.png",
          size: mapSize("land", { width: 2000, height: 1000 }),
        }),
        models: [{ model: CAIRN, pos: [100, 100] }],
      } as ResolvedManifest;
      h.items = [folder(manifestToJson(land))];
      renderAt("/map-editor/deep");
      await screen.findByRole("button", { name: "cairn.gltf" });
      fireEvent.click(tool("Model"));
      fireEvent.click(listItem("cairn.gltf"));
      fireEvent.click(stage(), { clientX: 500, clientY: 500 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels()[1].pos).toEqual([512, 256]);
    });
  });

  describe("moving", () => {
    const press = { pointerId: 1, button: 0 };

    it("drags a model, and saves once on release", async () => {
      await openWithModels();
      const box = marker("ammobox");
      fireEvent.pointerDown(box, { ...press, clientX: 100, clientY: 100 });
      fireEvent.pointerMove(box, { ...press, clientX: 150, clientY: 100 });
      fireEvent.pointerMove(box, { ...press, clientX: 200, clientY: 150 });
      expect(box.style.left).toBe(`${((300 + 100 * PIXEL) / 1024) * 100}%`);
      expect(h.save).not.toHaveBeenCalled();
      fireEvent.pointerUp(box, { ...press, clientX: 200, clientY: 150 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels()[1].pos).toEqual([402.4, 351.2]);
      expect(savedModels()[0].pos).toEqual([100, 100]);
    });

    it("moves a model with the arrow keys, and saves on key up", async () => {
      await openWithModels();
      fireEvent.click(marker("cairn.gltf"));
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });
      expect(h.save).not.toHaveBeenCalled();
      fireEvent.keyUp(document.body, { key: "ArrowDown" });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels()[0].pos).toEqual([102, 110]);
    });

    it("keeps a model inside the map", async () => {
      await openWithModels();
      const box = marker("cairn.gltf");
      fireEvent.pointerDown(box, { ...press, clientX: 100, clientY: 100 });
      fireEvent.pointerMove(box, { ...press, clientX: -500, clientY: 5000 });
      fireEvent.pointerUp(box, { ...press, clientX: -500, clientY: 5000 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels()[0].pos).toEqual([0, 1024]);
    });

    it("selects on a click that does not move, and saves nothing", async () => {
      await openWithModels();
      const box = marker("ammobox");
      fireEvent.pointerDown(box, { ...press, clientX: 100, clientY: 100 });
      fireEvent.pointerUp(box, { ...press, clientX: 100, clientY: 100 });
      expect(h.save).not.toHaveBeenCalled();
    });
  });

  describe("the side panel", () => {
    it("saves X and Y when the field loses focus", async () => {
      await openWithModels();
      fireEvent.click(marker("ammobox"));
      fireEvent.change(field("X"), { target: { value: "420.5" } });
      expect(h.save).not.toHaveBeenCalled();
      expect(marker("ammobox").style.left).toBe(`${(420.5 / 1024) * 100}%`);
      fireEvent.blur(field("X"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels()[1].pos).toEqual([420.5, 300]);
    });

    it("saves the height, rotation and scale when each field loses focus", async () => {
      await openWithModels();
      fireEvent.click(marker("cairn.gltf"));
      for (const [name, value] of [
        ["Height", "12"],
        ["Rotation", "90"],
        ["Scale", "2"],
      ]) {
        fireEvent.change(field(name), { target: { value } });
        fireEvent.blur(field(name));
      }
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(3));
      expect(savedModels()[0]).toEqual({
        model: CAIRN,
        pos: [100, 100],
        height: 12,
        rotation: 90,
        scale: 2,
      });
      expect(
        (marker("cairn.gltf").querySelector("svg") as SVGElement).style
          .transform,
      ).toBe("rotate(-90deg)");
    });

    it("clears each field that is left blank, and rotation 0 and scale 1", async () => {
      await openWithModels([
        {
          model: CAIRN,
          pos: [500, 500],
          height: 12,
          rotation: 90,
          scale: 2,
        },
      ]);
      fireEvent.click(marker("cairn.gltf", 1));
      expect(field("Height").value).toBe("12");
      fireEvent.change(field("Height"), { target: { value: "" } });
      fireEvent.blur(field("Height"));
      fireEvent.change(field("Rotation"), { target: { value: "0" } });
      fireEvent.blur(field("Rotation"));
      fireEvent.change(field("Scale"), { target: { value: "1" } });
      fireEvent.blur(field("Scale"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(3));
      expect(savedModels()[2]).toEqual({ model: CAIRN, pos: [500, 500] });
      expect(field("Height").value).toBe("");
      expect(field("Rotation").value).toBe("");
      expect(field("Scale").value).toBe("");
    });

    it("refuses a scale of 0 and puts the old scale back", async () => {
      await openWithModels([{ model: CAIRN, pos: [500, 500], scale: 2 }]);
      fireEvent.click(marker("cairn.gltf", 1));
      fireEvent.change(field("Scale"), { target: { value: "0" } });
      fireEvent.blur(field("Scale"));
      await waitFor(() => expect(field("Scale").value).toBe("2"));
      expect(h.save).not.toHaveBeenCalled();
      expect(
        (screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    });

    it("undoes a field change as one step", async () => {
      await openWithModels();
      fireEvent.click(marker("cairn.gltf"));
      fireEvent.change(field("Rotation"), { target: { value: "4" } });
      fireEvent.change(field("Rotation"), { target: { value: "45" } });
      fireEvent.blur(field("Rotation"));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      expect(savedModels()[0].rotation).toBeUndefined();
    });
  });

  describe("deleting", () => {
    it("removes the selected model with the Delete button, and undo brings it back", async () => {
      await openWithModels();
      fireEvent.click(marker("ammobox"));
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      expect(
        within(stage()).queryByRole("button", { name: "ammobox" }),
      ).toBeNull();
      expect(screen.queryByRole("heading", { name: "Model" })).toBeNull();
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels().map((m) => m.model)).toEqual([CAIRN]);
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(marker("ammobox")).toBeTruthy();
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      expect(savedModels().map((m) => m.model)).toEqual([CAIRN, AMMOBOX]);
    });

    it("removes the selected model with the Delete key", async () => {
      await openWithModels();
      fireEvent.click(marker("cairn.gltf"));
      fireEvent.keyDown(document.body, { key: "Delete" });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels().map((m) => m.model)).toEqual([AMMOBOX]);
    });

    it("removes the one that is selected when two share a model", async () => {
      await openWithModels([{ model: CAIRN, pos: [500, 500] }]);
      fireEvent.click(marker("cairn.gltf", 1));
      fireEvent.keyDown(document.body, { key: "Backspace" });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(savedModels().map((m) => m.pos)).toEqual([
        [100, 100],
        [300, 300],
      ]);
    });

    it("leaves the model alone when a field has focus", async () => {
      await openWithModels();
      fireEvent.click(marker("cairn.gltf"));
      fireEvent.keyDown(field("Rotation"), { key: "Backspace" });
      expect(h.save).not.toHaveBeenCalled();
      expect(marker("cairn.gltf")).toBeTruthy();
    });

    it("drops the selection when undo takes the model away", async () => {
      await openWithModels();
      fireEvent.click(tool("Model"));
      fireEvent.click(listItem("ammobox"));
      fireEvent.click(stage(), { clientX: 500, clientY: 500 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("heading", { name: "Model" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(screen.queryByRole("heading", { name: "Model" })).toBeNull(),
      );
    });
  });

  describe("leaving the page", () => {
    // The cairn the map already places has a buffer of its own.
    beforeEach(() => {
      texts["cairn.gltf"] = gltf(["cairn.bin"]);
    });

    /** Bring in a `.gltf` model with Add file, as the import command answers. */
    async function importGltf(name: string, others: string[]) {
      h.open.mockResolvedValueOnce(`/models/${name}`);
      h.fileImport.mockResolvedValueOnce({
        file: name,
        files: [name, ...others],
      });
      fireEvent.click(tool("Model"));
      fireEvent.click(screen.getByRole("button", { name: "Add file" }));
      await waitFor(() =>
        expect(listItem(name).getAttribute("aria-pressed")).toBe("true"),
      );
    }

    it("removes a model file nobody placed, with the files its .gltf lists", async () => {
      texts["rock-tok.gltf"] = gltf(["rock-tok.bin", "rock-tok.png"]);
      const { unmount } = await openWithModels();
      await importGltf("rock-tok.gltf", ["rock-tok.bin", "rock-tok.png"]);
      expect(h.fileRemove).not.toHaveBeenCalled();
      await act(async () => unmount());
      await waitFor(() => expect(h.fileRemove).toHaveBeenCalledTimes(3));
      expect(h.fileRemove.mock.calls.map(([call]) => call.name).sort()).toEqual(
        ["rock-tok.bin", "rock-tok.gltf", "rock-tok.png"],
      );
      expect(h.fileRemove).toHaveBeenCalledWith({
        id: "deep",
        name: "rock-tok.bin",
      });
      expect(h.refreshMaps).toHaveBeenCalled();
    });

    it("removes a file its .gltf lists even when the import did not report it", async () => {
      texts["rock-tok.gltf"] = gltf(["rock-tok.bin"]);
      const { unmount } = await openWithModels();
      await importGltf("rock-tok.gltf", []);
      await act(async () => unmount());
      await waitFor(() => expect(h.fileRemove).toHaveBeenCalledTimes(2));
      expect(h.fileRemove.mock.calls.map(([call]) => call.name).sort()).toEqual(
        ["rock-tok.bin", "rock-tok.gltf"],
      );
    });

    it("keeps a model file that was placed, and the files its .gltf lists", async () => {
      texts["rock-tok.gltf"] = gltf(["rock-tok.bin", "rock-tok.png"]);
      const { unmount } = await openWithModels();
      await importGltf("rock-tok.gltf", ["rock-tok.bin", "rock-tok.png"]);
      fireEvent.click(stage(), { clientX: 500, clientY: 500 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      await act(async () => unmount());
      await waitFor(() => expect(h.refreshMaps).toHaveBeenCalled());
      expect(h.fileRemove).not.toHaveBeenCalled();
    });

    it("keeps a file that a .gltf still placed on the map lists too", async () => {
      texts["cairn.gltf"] = gltf(["shared.bin"]);
      texts["rock-tok.gltf"] = gltf(["shared.bin", "rock-tok.png"]);
      const { unmount } = await openWithModels();
      await importGltf("rock-tok.gltf", ["shared.bin", "rock-tok.png"]);
      await act(async () => unmount());
      await waitFor(() => expect(h.fileRemove).toHaveBeenCalledTimes(2));
      expect(h.fileRemove.mock.calls.map(([call]) => call.name).sort()).toEqual(
        ["rock-tok.gltf", "rock-tok.png"],
      );
    });

    it("removes the files of a model that was placed and then undone", async () => {
      texts["rock-tok.gltf"] = gltf(["rock-tok.bin"]);
      const { unmount } = await openWithModels();
      await importGltf("rock-tok.gltf", ["rock-tok.bin"]);
      fireEvent.click(stage(), { clientX: 500, clientY: 500 });
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
      await act(async () => unmount());
      await waitFor(() => expect(h.fileRemove).toHaveBeenCalledTimes(2));
    });

    it("removes nothing when a placed .gltf cannot be read, because its files are not known", async () => {
      delete texts["cairn.gltf"];
      const { unmount } = await openWithModels();
      await importGltf("rock-tok.gltf", ["rock-tok.bin"]);
      await act(async () => unmount());
      await waitFor(() => expect(h.refreshMaps).toHaveBeenCalled());
      expect(h.fileRemove).not.toHaveBeenCalled();
    });
  });
});

describe("opened from a campaign", () => {
  // The address Back arrives at, query string included.
  function LandedOn() {
    const { pathname, search } = useLocation();
    return <p>{`Landed on ${pathname}${search}`}</p>;
  }

  const renderFromCampaign = (path: string) =>
    render(
      <DrawerProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/map-editor/:id" element={<MapEditorPage />} />
            <Route
              path="/campaign-builder/:id"
              element={<p>Campaign page</p>}
            />
            <Route path="/operations" element={<LandedOn />} />
          </Routes>
        </MemoryRouter>
      </DrawerProvider>,
    );

  it("goes back to the campaign when the campaign parameter is present", async () => {
    renderFromCampaign("/map-editor/deep?campaign=camp%201");
    fireEvent.click(
      await screen.findByRole("link", { name: /Back to campaign/ }),
    );
    expect(await screen.findByText("Campaign page")).toBeTruthy();
  });

  it("goes back to the map's card on Operations without it", async () => {
    renderFromCampaign("/map-editor/deep");
    fireEvent.click(
      await screen.findByRole("link", { name: /Back to Conquest/ }),
    );
    expect(
      await screen.findByText("Landed on /operations?op=map:deep"),
    ).toBeTruthy();
  });

  it("shows Play setup beside the map settings, and a location's play fields on a selection", async () => {
    renderFromCampaign("/map-editor/deep");
    const section = await screen.findByRole("button", { name: "Play setup" });
    expect(section.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("heading", { name: "Map settings" })).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Location 1" }));
    expect(
      await screen.findByRole("heading", { name: "Location" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Play setup" })).toBeNull();
    for (const name of ["Owner", "Difficulty", "Warpath kind"]) {
      expect(screen.getByRole("combobox", { name })).toBeTruthy();
    }
    expect(screen.getByRole("checkbox", { name: "Capital" })).toBeTruthy();
  });

  it("starts the new map form on the game it is given", async () => {
    h.otherGame = true;
    render(
      <NewMapForm
        initialGame={{ name: "Other Game 2.0", shortname: "OG" }}
        onCreated={() => {}}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "Game" }).textContent,
    ).toContain("Other Game 2.0");
  });
});
