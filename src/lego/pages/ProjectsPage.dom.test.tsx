// @vitest-environment happy-dom

/**
 * Choosing the game a new model is for (issue #4465). The choice lives in the
 * "New model" popover, as a labelled field, and not in the page header.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BODY_PLANS } from "../bodyPlans";
import ProjectsPage from "./ProjectsPage";

const saveProject = vi.fn();
const saveThumbnailPng = vi.fn();
const deleteProject = vi.fn();
const ask = vi.fn();
const saved = vi.hoisted(() => ({
  projects: [] as unknown[],
  unread: [] as string[],
  beingSaved: undefined as unknown,
}));
const navigate = vi.fn();
const legoOpenPath = vi.fn();

const GAME = {
  name: "Splinter Faction 0.1.89",
  primaryArchive: { name: "SplinterFaction_0.1.89.sdz" },
};

vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: (...args: unknown[]) => ask(...args),
}));
vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router")>()),
  useNavigate: () => navigate,
}));
vi.mock("../projects", () => ({
  useLegoProjects: () => ({
    projects: saved.projects,
    unread: saved.unread,
    root: "/data/lego",
    loading: false,
    error: null,
  }),
  saveProject: (project: unknown) => saveProject(project),
  saveThumbnailPng: (id: string, png: string) => saveThumbnailPng(id, png),
  deleteProject: (id: string) => deleteProject(id),
  documentBeingSaved: () => saved.beingSaved,
}));
vi.mock("../bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../bindings")>()),
  legoOpenPath: (args: { path: string }) => legoOpenPath(args),
}));
const LEGO = {
  manifest: { id: "lego", name: "Lego blocks", version: "1" },
  library: { packs: [{ id: "lego" }], atlases: [{ tex1: "atlas.png" }] },
};
const INDOOR = {
  manifest: { id: "coilbox-indoor", name: "Indoor", version: "3" },
  library: {
    packs: [{ id: "coilbox-indoor" }],
    atlases: [
      { tex1: "indoor.png", packId: "coilbox-indoor" },
      { tex1: "rust.png", packId: "indoor-rust" },
    ],
  },
};
let installed: unknown[] = [LEGO];
vi.mock("../pack", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pack")>()),
  loadLibraries: () => Promise.resolve({ all: installed }),
}));
vi.mock("./components/useTestGame", () => ({
  useTestGame: () => ({
    target: { enginePath: "/engine", dataDir: "/root" },
    games: [GAME],
    scan: { data: { games: [GAME] } },
  }),
}));
vi.mock("./components/GameModelDrawer", () => ({
  GameModelDrawer: () => null,
}));
vi.mock("./components/ImportDrawer", () => ({ ImportDrawer: () => null }));
const GENERATED = {
  id: "generated-unit",
  name: "Assault Biped 7",
  generated: {
    seed: 7,
    plan: "biped",
    job: "assault",
    size: "medium",
    modules: [],
  },
};
vi.mock("./components/GenerateDrawer", () => ({
  GenerateDrawer: ({
    open,
    onOpened,
  }: {
    open: boolean;
    onOpened: (project: unknown) => void;
  }) =>
    open ? (
      <button type="button" onClick={() => onOpened(GENERATED)}>
        Seed 7
      </button>
    ) : null,
}));

vi.mock("./components/RosterDrawer", () => ({
  RosterDrawer: ({
    open,
    onSaved,
  }: {
    open: boolean;
    onSaved: (units: unknown[], pictures: string[]) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => onSaved(ROSTER, ["data:image/png;base64,AA==", ""])}
      >
        Save roster
      </button>
    ) : null,
}));

/** A roster's two units, saved newest first as the page lists them. */
const ROSTER = [2, 1].map((tier) => ({
  id: `roster-unit-${tier}`,
  name: `Raiders Scout ${tier}`,
  unitName: `raiders_scout_t${tier}`,
  pieces: [],
  roster: { id: "r1", name: "Raiders", job: "scout", tier, tiers: 2 },
}));

beforeEach(() => {
  installed = [LEGO];
  saved.projects = [];
  saved.unread = [];
  saved.beingSaved = undefined;
  navigate.mockReset();
  saveProject.mockReset();
  deleteProject.mockReset();
  ask.mockReset();
  saveThumbnailPng.mockReset();
  saveThumbnailPng.mockResolvedValue(undefined);
  saveProject.mockImplementation((project) => Promise.resolve(project));
});
afterEach(cleanup);

function show() {
  render(
    <MemoryRouter>
      <ProjectsPage />
    </MemoryRouter>,
  );
}

describe("ProjectsPage library choice (#7490)", () => {
  const open = () =>
    fireEvent.click(screen.getAllByRole("button", { name: /New model/ })[0]);
  const startFirstPlan = () => {
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(BODY_PLANS[0].label) }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
  };
  const choose = async (list: string, option: string) => {
    fireEvent.click(await screen.findByRole("combobox", { name: list }));
    fireEvent.click(await screen.findByRole("option", { name: option }));
  };

  it("has no new control with one library, and saves its pack", async () => {
    show();
    await act(async () => {});
    open();
    expect(screen.queryByRole("combobox", { name: "Library" })).toBeNull();
    startFirstPlan();
    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    expect(saveProject.mock.calls[0][0]).toMatchObject({
      packId: "lego",
      packVersion: "1",
    });
    expect(saveProject.mock.calls[0][0]).not.toHaveProperty("atlas");
  });

  it("starts with the first of two", async () => {
    installed = [LEGO, INDOOR];
    show();
    await act(async () => {});
    open();
    expect(screen.getByRole("combobox", { name: "Library" }).textContent).toBe(
      "Lego blocks",
    );
    startFirstPlan();
    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    expect(saveProject.mock.calls[0][0].packId).toBe("lego");
  });

  it("builds from the chosen library, in one of its own atlases", async () => {
    installed = [LEGO, INDOOR];
    show();
    await act(async () => {});
    expect(screen.queryByRole("combobox", { name: "Atlas" })).toBeNull();
    open();
    await choose("Library", "Indoor");
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await choose("Atlas", "indoor-rust");
    open();
    startFirstPlan();
    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    expect(saveProject.mock.calls[0][0]).toMatchObject({
      packId: "coilbox-indoor",
      packVersion: "3",
      atlas: "rust.png",
    });
  });
});

describe("ProjectsPage game choice", () => {
  it("has no game dropdown in the header", () => {
    show();

    expect(
      screen.queryByRole("combobox", { name: "Game for a new model" }),
    ).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("offers a labelled Game field in the New model popover", () => {
    show();
    fireEvent.click(screen.getAllByRole("button", { name: /New model/ })[0]);

    expect(screen.getByRole("combobox", { name: "Game" })).toBeTruthy();
    expect(screen.getByText("No game")).toBeTruthy();
  });

  it("makes a model for the chosen game", async () => {
    show();
    fireEvent.click(screen.getAllByRole("button", { name: /New model/ })[0]);
    fireEvent.click(screen.getByRole("combobox", { name: "Game" }));
    fireEvent.click(await screen.findByRole("option", { name: GAME.name }));
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(BODY_PLANS[0].label) }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    expect(saveProject.mock.calls[0][0].game).toMatchObject({
      name: GAME.name,
      archive: GAME.primaryArchive.name,
    });
  });

  it("makes a model for no game by default", async () => {
    show();
    fireEvent.click(screen.getAllByRole("button", { name: /New model/ })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Blank/ }));

    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    expect(saveProject.mock.calls[0][0].game).toBeNull();
  });

  it("saves and opens a generated candidate", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    fireEvent.click(screen.getByRole("button", { name: "Seed 7" }));

    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
    expect(saveProject.mock.calls[0][0]).toEqual(GENERATED);
    expect(navigate).toHaveBeenCalledWith("/lego/generated-unit");
  });
});

describe("ProjectsPage rosters (#3239)", () => {
  it("saves every unit of a roster and stays on the page", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Roster" }));
    fireEvent.click(screen.getByRole("button", { name: "Save roster" }));

    await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(2));
    expect(saveProject.mock.calls.map((call) => call[0])).toEqual(ROSTER);
    // Only the unit with a picture gets one, and before its card can ask.
    expect(saveThumbnailPng.mock.calls).toEqual([
      ["roster-unit-2", "data:image/png;base64,AA=="],
    ]);
    expect(saveThumbnailPng.mock.invocationCallOrder[0]).toBeLessThan(
      saveProject.mock.invocationCallOrder[0],
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows a roster's units together under its name, by tier", () => {
    saved.projects = [
      ...ROSTER,
      { id: "loner", name: "Cakebot", unitName: "cake", pieces: [] },
    ];
    show();

    const heading = screen.getByRole("button", { name: /^Raiders \d/ });
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    const section = heading.closest("div") as HTMLElement;
    const names = [...section.querySelectorAll("li p:first-child")].map(
      (p) => p.textContent,
    );
    expect(names).toEqual(["Raiders Scout 1", "Raiders Scout 2"]);
    expect(screen.getByText("Rosters")).toBeTruthy();
    expect(screen.getByText("No game")).toBeTruthy();

    fireEvent.click(heading);
    expect(section.querySelectorAll("li")).toHaveLength(0);
  });
});

describe("ProjectsPage skeletons (#5209)", () => {
  it("opens the Skeletons drawer from the header", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Skeletons" }));
    expect(screen.getByText("Write saved models")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scan" })).toBeTruthy();
  });
});

describe("ProjectsPage saved units (#7029)", () => {
  const walker = { id: "w", name: "Walker", unitName: "walker", pieces: [] };

  it("renames the version still being saved, not the older listed one", () => {
    saved.projects = [walker];
    saved.beingSaved = { ...walker, notes: "newer" };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Rename Walker" }));
    const field = screen.getByRole("textbox", { name: "Rename Walker" });
    fireEvent.change(field, { target: { value: "Strider" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(saveProject.mock.calls[0][0]).toEqual({
      ...walker,
      name: "Strider",
      notes: "newer",
    });
  });

  it("lists the units when the compound parts could not be read", () => {
    saved.projects = [walker];
    saved.unread = ["compounds"];
    show();
    expect(screen.getByText("Walker")).toBeTruthy();
    expect(screen.getByText("Could not read lego/compounds")).toBeTruthy();
  });

  it("names the files that could not be read", () => {
    saved.unread = ["projects/tank.json"];
    show();
    expect(screen.getByText(/lego\/projects\/tank\.json/)).toBeTruthy();
  });

  it("shows each file that could not be read in its folder (#7039)", async () => {
    saved.unread = ["projects/tank.json", "compounds/wheel.json"];
    legoOpenPath.mockResolvedValue({ opened: true });
    show();
    const buttons = screen.getAllByRole("button", { name: "Show in folder" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    await waitFor(() =>
      expect(legoOpenPath).toHaveBeenCalledWith({
        path: "/data/lego/compounds/wheel.json",
      }),
    );
  });
});

describe("ProjectsPage failures (#6830)", () => {
  const walker = { id: "w", name: "Walker", unitName: "walker", pieces: [] };

  function rename(name: string) {
    fireEvent.click(screen.getByRole("button", { name: "Rename Walker" }));
    const field = screen.getByRole("textbox", { name: "Rename Walker" });
    fireEvent.change(field, { target: { value: name } });
    return field;
  }

  it("says why a model was not deleted", async () => {
    saved.projects = [walker];
    ask.mockResolvedValue(true);
    deleteProject.mockRejectedValue(new Error("read-only folder"));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Delete Walker" }));
    expect(await screen.findByText(/read-only folder/)).toBeTruthy();
  });

  it("says why a model was not renamed", async () => {
    saved.projects = [walker];
    saveProject.mockRejectedValue(new Error("disk full"));
    show();
    fireEvent.keyDown(rename("Strider"), { key: "Enter" });
    expect(await screen.findByText(/disk full/)).toBeTruthy();
  });

  it("saves a name once when the field loses focus as it closes", () => {
    saved.projects = [walker];
    show();
    const field = rename("Strider");
    act(() => {
      fireEvent.keyDown(field, { key: "Enter" });
      fireEvent.blur(field);
    });
    expect(saveProject).toHaveBeenCalledTimes(1);
  });

  it("saves nothing when Escape closes the field and it loses focus", () => {
    saved.projects = [walker];
    show();
    const field = rename("Strider");
    act(() => {
      fireEvent.keyDown(field, { key: "Escape" });
      fireEvent.blur(field);
    });
    expect(saveProject).not.toHaveBeenCalled();
  });
});
