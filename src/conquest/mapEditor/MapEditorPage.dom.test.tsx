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
import { manifestToJson } from "../handmade/manifest";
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

  it("picks a location from a problem that names it", async () => {
    h.forEditing.mockResolvedValue({
      parts: {
        nodes: [],
        links: [],
        blockedBorders: [],
        errors: [
          {
            code: "unreachable",
            id: "loc-1",
            name: "Location 1",
            message: "The star Location 1 cannot be reached.",
          },
        ],
        warnings: [],
      },
    });
    await openStarmap();
    const marker = screen.getByRole("button", { name: "Location 1" });
    expect(marker.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "The star Location 1 cannot be reached.",
      }),
    );
    expect(marker.getAttribute("aria-pressed")).toBe("true");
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
