// @vitest-environment happy-dom
/**
 * The map editor (issue #5973): a new map is made from the drawer and opens in
 * the editor, every change is checked and saved, undo puts a change back, a
 * failed save can be retried, and a problem picks its location.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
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
  imageSize: vi.fn(),
  forEditing: vi.fn(),
  refreshMaps: vi.fn(),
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
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: h.open }));
vi.mock("../handmade/decode", () => ({ imageSize: h.imageSize }));
vi.mock("../handmade/library", () => ({
  loadHandmadeMapForEditing: h.forEditing,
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

import MapEditorPage from "./MapEditorPage";
import { NewMapForm } from "./NewMapForm";

/** The drawer's form, which goes to the editor once the map is made. */
function NewMapThenEditor() {
  const navigate = useNavigate();
  return <NewMapForm onCreated={(id) => navigate(`/map-editor/${id}`)} />;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/new" element={<NewMapThenEditor />} />
        <Route path="/map-editor/:id" element={<MapEditorPage />} />
      </Routes>
    </MemoryRouter>,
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
  h.otherGame = false;
  for (const mock of [
    h.list,
    h.create,
    h.save,
    h.fileImport,
    h.fileRemove,
    h.remove,
    h.open,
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
    const UNREACHABLE = "The star Location 1 cannot be reached.";
    const problemsReading = (messages: string[]) => ({
      parts: {
        nodes: [],
        links: [],
        blockedBorders: [],
        errors: messages.map((message) => ({
          code: "unreachable",
          id: "loc-1",
          name: "Location 1",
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
      h.forEditing.mockResolvedValue(problemsReading([UNREACHABLE, "Two."]));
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
});

describe("opened from a campaign", () => {
  const renderFromCampaign = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/map-editor/:id" element={<MapEditorPage />} />
          <Route path="/campaign-builder/:id" element={<p>Campaign page</p>} />
          <Route path="/conquest" element={<p>Conquest page</p>} />
        </Routes>
      </MemoryRouter>,
    );

  it("goes back to the campaign when the campaign parameter is present", async () => {
    renderFromCampaign("/map-editor/deep?campaign=camp%201");
    fireEvent.click(
      await screen.findByRole("link", { name: /Back to campaign/ }),
    );
    expect(await screen.findByText("Campaign page")).toBeTruthy();
  });

  it("goes back to Conquest without it", async () => {
    renderFromCampaign("/map-editor/deep");
    fireEvent.click(
      await screen.findByRole("link", { name: /Back to Conquest/ }),
    );
    expect(await screen.findByText("Conquest page")).toBeTruthy();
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
