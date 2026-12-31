// @vitest-environment happy-dom
/**
 * What the scenario editor's header offers for the scenario as a whole
 * (issue #2203).
 *
 * Before this, sharing or deleting a scenario meant going back to the list,
 * which is not where an author is when they decide to do either. The two that
 * belong to the document rather than to its contents are pinned here: that
 * they are reachable without a mouse, that a delete asks first and leaves the
 * editor afterwards, and that neither is offered where it cannot be performed.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { RowFocus } from "./components/problemTargets";

// The drawer is the app shell's, so it is stubbed down to what opened in it.
// Share and the delete confirmation both land here.
const opened: { title: string; content: React.ReactNode }[] = [];
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useDrawer: () => ({
    open: (o: { title: string; content: React.ReactNode }) => opened.push(o),
    close: () => {},
    isOpen: false,
  }),
}));

const { useScenarios, deleteScenario } = vi.hoisted(() => ({
  useScenarios: vi.fn(),
  deleteScenario: vi.fn(async () => {}),
}));
vi.mock("../scenarios", () => ({
  useScenarios,
  refreshScenarios: async () => {},
}));
vi.mock("../storage", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../storage")),
  deleteScenario,
}));
const { saveEditedScenario } = vi.hoisted(() => ({
  saveEditedScenario: vi.fn(
    async (_loaded: unknown, document: unknown) => document,
  ),
}));
vi.mock("../saveIntoGame", () => ({ saveEditedScenario }));
// What a copy does with the dialogue clips is pinned where it happens, in
// `components/duplicate.test.ts` and against the list page. Here it is stood in
// for, so what is under test is the header: which document it copies, and where
// the author lands afterwards.
const { duplicateScenario } = vi.hoisted(() => ({
  duplicateScenario: vi.fn(),
}));
vi.mock("./components/duplicate", () => ({ duplicateScenario }));

// Everything the editor reads off this machine's content. None of it bears on
// the header, and all of it reaches for a real Tauri context.
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [], maps: [] } }),
}));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));
vi.mock("@/lego/projects", () => ({
  useLegoProjects: () => ({ projects: [] }),
}));
const { useGameUnits } = vi.hoisted(() => ({
  useGameUnits: vi.fn(() => ({ units: [], loading: false })),
}));
vi.mock("@/content/useGameUnits", () => ({ useGameUnits }));
vi.mock("@/lib/mapFeatures/useGameFeatures", () => ({
  useGameFeatures: () => ({ features: [], loading: false }),
}));
vi.mock("@/content/pages/components/UnitPicker", () => ({
  UnitGameProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: [] }),
}));
const { useMapRooms } = vi.hoisted(() => ({
  useMapRooms: vi.fn(
    (): { rooms: unknown; reading: boolean; failed: boolean } => ({
      rooms: null,
      reading: false,
      failed: false,
    }),
  ),
}));
vi.mock("./components/useMapRooms", () => ({ useMapRooms }));
vi.mock("./components/useScenarioMapExtent", () => ({
  useScenarioMapExtent: () => undefined,
}));
const { useMissionProblems } = vi.hoisted(() => ({
  useMissionProblems: vi.fn(
    (): { blocking: unknown[]; warnings: unknown[] } => ({
      blocking: [],
      warnings: [],
    }),
  ),
}));
vi.mock("./components/useMissionProblems", () => ({ useMissionProblems }));
vi.mock("./components/useScenarioGate", () => ({
  useScenarioGate: () => ({ gate: undefined, extensions: undefined }),
}));

// The two targets a routed Cmd+D can call (issue #2277), captured so a test
// can say what each returns and check which was asked. What each panel does
// with a real call is its own file's concern, TriggerPanel.test.tsx. This
// file only owns the choice between them.
const handles = vi.hoisted(() => ({
  triggerPanel: { duplicateSelected: vi.fn(() => false) },
  mapScene: { duplicateSelected: vi.fn(() => false) },
}));

// The editing surface and the panels under it. The header is what is under
// test, and a WebGL scene is not something happy-dom draws.
vi.mock("./components/ScenarioMapScene", async () => {
  const { forwardRef, useImperativeHandle } =
    await vi.importActual<typeof import("react")>("react");
  return {
    ScenarioMapScene: forwardRef((_props: unknown, ref: unknown) => {
      useImperativeHandle(ref as never, () => handles.mapScene, []);
      return null;
    }),
  };
});
vi.mock("./components/ScenarioTestDrawer", () => ({
  ScenarioTestDrawer: () => null,
}));
vi.mock("./components/MissionLuaView", () => ({ MissionLuaView: () => null }));
vi.mock("./components/SetupPanel", () => ({ SetupPanel: () => null }));
// The three panels a mission problem's row can point at (issue #2271). Real
// focusing of a row within one is TriggerPanel.test.tsx's own concern. What
// matters here is only that ScenarioEditPage hands the right one the right
// `focus` request, so each is stood in for by a stub that renders it back as
// text.
vi.mock("./components/TriggerPanel", async () => {
  const { forwardRef, useImperativeHandle } =
    await vi.importActual<typeof import("react")>("react");
  return {
    TriggerPanel: forwardRef(
      ({ focus }: { focus: RowFocus | null }, ref: unknown) => {
        useImperativeHandle(ref as never, () => handles.triggerPanel, []);
        return (
          <div data-testid="trigger-panel-focus">
            {focus ? JSON.stringify(focus) : ""}
          </div>
        );
      },
    ),
  };
});
vi.mock("./components/ObjectivePanel", () => ({
  ObjectivePanel: ({ focus }: { focus: RowFocus | null }) => (
    <div data-testid="objective-panel-focus">
      {focus ? JSON.stringify(focus) : ""}
    </div>
  ),
}));
vi.mock("./components/DialoguePanel", () => ({ DialoguePanel: () => null }));
vi.mock("./components/RestrictionPanel", () => ({
  UnitRestrictionPanel: () => null,
  CommandRestrictionPanel: () => null,
}));
vi.mock("./components/BlueprintPanel", () => ({ BlueprintPanel: () => null }));
vi.mock("./components/VarPanel", () => ({
  VarPanel: ({ focus }: { focus: RowFocus | null }) => (
    <div data-testid="var-panel-focus">
      {focus ? JSON.stringify(focus) : ""}
    </div>
  ),
}));

import { newScenario } from "../create";
import type { Scenario } from "../model";
import type { LoadedScenario } from "../storage";
import ScenarioEditPage from "./ScenarioEditPage";

const local: LoadedScenario = {
  scenario: { ...newScenario("Beachhead"), id: "beachhead" },
  source: "local",
};

/** A mission inside a loose `.sdd` game: editable here, never deleted here. */
const inGame: LoadedScenario = {
  scenario: { ...newScenario("Landing"), id: "landing" },
  source: "game",
  origin: {
    gameName: "Splinter Faction",
    archivePath: "/games/sf.sdd",
    folder: "missions/landing",
    loose: true,
  },
};

const bundled: LoadedScenario = {
  scenario: { ...newScenario("Tutorial"), id: "tutorial" },
  source: "bundled",
};

function edit(loaded: LoadedScenario, ...also: LoadedScenario[]) {
  useScenarios.mockReturnValue({
    scenarios: [loaded, ...also],
    loading: false,
    error: null,
    refresh: async () => {},
  });
  render(
    <MemoryRouter initialEntries={[`/scenario-builder/${loaded.scenario.id}`]}>
      <Routes>
        <Route path="/scenario-builder" element={<p>The scenario list</p>} />
        <Route path="/scenario-builder/:id" element={<ScenarioEditPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Open the header's menu the way a keyboard does, and hand back its items. */
function openMenuByKeyboard(name: string) {
  const trigger = screen.getByRole("button", { name: `Actions for ${name}` });
  trigger.focus();
  expect(document.activeElement).toBe(trigger);
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

// The same cost the scenario list's share test pays, for the same reason. The
// header's Share loads its form with a dynamic import, and in a test that is
// Vite transforming the form's whole module graph on demand rather than fetching
// a built chunk, inside the 1000ms `vi.waitFor` below.
//
// This one is a precaution rather than a repair. Only the list's share test was
// ever seen to fail (issue #2215), but this is the same wait around the same
// import of the same form, so it is one machine being slightly slower away from
// being the one that fails next.
beforeAll(async () => {
  await import("./components/ShareScenarioForm");
});

afterEach(() => {
  cleanup();
  opened.length = 0;
  vi.clearAllMocks();
  // clearAllMocks drops call history but not a return value set with
  // mockReturnValue, so the two tests below that override these would
  // otherwise leak their state into whichever test runs next.
  useGameUnits.mockReturnValue({ units: [], loading: false });
  useMissionProblems.mockReturnValue({ blocking: [], warnings: [] });
  handles.triggerPanel.duplicateSelected.mockReturnValue(false);
  handles.mapScene.duplicateSelected.mockReturnValue(false);
});

describe("the scenario editor's header", () => {
  it("reaches Duplicate, Share and Delete from the keyboard alone", () => {
    edit(local);

    expect(openMenuByKeyboard("Beachhead")).toEqual([
      expect.stringContaining("Duplicate"),
      expect.stringContaining("Share"),
      expect.stringContaining("Keyboard shortcuts"),
      expect.stringContaining("Delete"),
    ]);
  });

  it("shares the scenario it has open", async () => {
    edit(local);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Share/ }), {
      key: "Enter",
    });

    // Share loads its form on demand, so the drawer opens a tick later.
    await vi.waitFor(() =>
      expect(opened.map((o) => o.title)).toEqual(["Share Beachhead"]),
    );
  });

  it("asks before deleting, and goes back to the list once it has", async () => {
    edit(local);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Delete/ }), {
      key: "Enter",
    });
    expect(opened.map((o) => o.title)).toEqual(["Delete Beachhead"]);

    // The drawer's content is the shell's to render, so it is rendered here,
    // beside the editor it was opened from rather than instead of it.
    render(opened[0].content);
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));

    await vi.waitFor(() =>
      expect(deleteScenario).toHaveBeenCalledWith("beachhead", {
        keepMedia: false,
      }),
    );
    await vi.waitFor(() =>
      expect(screen.getByText("The scenario list")).toBeTruthy(),
    );
  });

  it("leaves the author editing when the delete is not confirmed", () => {
    edit(local);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Delete/ }), {
      key: "Enter",
    });

    expect(deleteScenario).not.toHaveBeenCalled();
    expect(screen.queryByText("The scenario list")).toBeNull();
    expect(
      screen
        .getByRole("textbox", { name: "Scenario name" })
        .getAttribute("value"),
    ).toBe("Beachhead");
  });

  // Issue #2183. The moment an author wants a variant is usually with the
  // mission open, so the copy is made from the document on screen and the
  // editor moves onto it. There is no confirmation: the copy is one more
  // scenario, and being taken to it is what says it happened.
  it("duplicates the scenario it has open and edits the copy", async () => {
    const copy: LoadedScenario = {
      scenario: {
        ...local.scenario,
        id: "beachhead-copy",
        name: "Copy of Beachhead",
      },
      source: "local",
    };
    duplicateScenario.mockResolvedValue(copy.scenario);
    edit(local, copy);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Duplicate/ }), {
      key: "Enter",
    });

    await vi.waitFor(() =>
      expect(
        screen
          .getByRole("textbox", { name: "Scenario name" })
          .getAttribute("value"),
      ).toBe("Copy of Beachhead"),
    );
    // The document on screen, and the names the copy has to avoid.
    expect(duplicateScenario).toHaveBeenCalledWith(
      expect.objectContaining({ id: "beachhead", name: "Beachhead" }),
      ["Beachhead", "Copy of Beachhead"],
    );
  });

  it("says so when the copy could not be written, and stays where it is", async () => {
    duplicateScenario.mockRejectedValue(new Error("disk full"));
    edit(local);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Duplicate/ }), {
      key: "Enter",
    });

    await vi.waitFor(() => expect(screen.getByText("disk full")).toBeTruthy());
    expect(
      screen
        .getByRole("textbox", { name: "Scenario name" })
        .getAttribute("value"),
    ).toBe("Beachhead");
  });

  // Editable and deletable are not the same question. A mission inside a loose
  // game folder is written back into that folder, and leaving the game is a
  // move rather than a delete (issue #2160). Its dialogue clips live in the
  // game archive rather than in the media store, so a copy has nothing to take
  // them from either.
  it("offers neither Duplicate nor Delete for a mission that lives inside a game", () => {
    edit(inGame);

    expect(openMenuByKeyboard("Landing")).toEqual([
      expect.stringContaining("Share"),
      expect.stringContaining("Keyboard shortcuts"),
    ]);
  });
});

// Issue #2272. A clean mission and one nobody has checked yet used to render
// identically: nothing. The button is now present for all three states the
// validator can be in, so an author always has something to read.
describe("the problems button", () => {
  it("is disabled and says Checking while the game's units are still loading", () => {
    useGameUnits.mockReturnValue({ units: [], loading: true });
    edit(local);

    const button = screen.getByRole("button", { name: /Checking/ });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("says No problems, enabled, once the units have loaded and nothing is wrong", () => {
    useGameUnits.mockReturnValue({ units: [], loading: false });
    useMissionProblems.mockReturnValue({ blocking: [], warnings: [] });
    edit(local);

    const button = screen.getByRole("button", { name: /No problems/ });
    expect(button.hasAttribute("disabled")).toBe(false);
  });

  it("names the count once the validator has found something", () => {
    useGameUnits.mockReturnValue({ units: [], loading: false });
    useMissionProblems.mockReturnValue({
      blocking: [{ path: "triggers.0", message: "Missing zone" }],
      warnings: [],
    });
    edit(local);

    const button = screen.getByRole("button", { name: /1 problem/ });
    expect(button.hasAttribute("disabled")).toBe(false);
  });
});

/**
 * Issue #2310. Closing the problems drawer used to hand keyboard focus back
 * to the Problems button by default, so `onActivateProblem` raced that with a
 * 250ms timer guessed from picoframe's close animation. picoframe 0.8.0
 * exposes the real `onCloseAutoFocus` event instead, so these drive an actual
 * close through the real `Drawer` and picoframe's own event rather than a
 * mock stand-in for the moment focus moves, the way the deleted timer had to
 * guess at it.
 */
describe("a mission problem's row navigation", () => {
  const wait = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  it("hands the trigger panel the row a trigger problem named, once the drawer's own close animation ends", async () => {
    useGameUnits.mockReturnValue({ units: [], loading: false });
    useMissionProblems.mockReturnValue({
      blocking: [
        { path: 'triggers["wave-two"]', message: 'no zone called "south"' },
      ],
      warnings: [],
    });
    edit(local);
    const problemsButton = screen.getByRole("button", { name: /1 problem/ });

    fireEvent.click(problemsButton);
    fireEvent.click(screen.getByRole("button", { name: /no zone called/ }));
    await wait();

    expect(screen.getByTestId("trigger-panel-focus").textContent).toBe(
      JSON.stringify({ id: "wave-two", token: 1 } satisfies RowFocus),
    );
    expect(document.activeElement).not.toBe(problemsButton);
  });

  it("hands the objective panel the row an objective problem named", async () => {
    useGameUnits.mockReturnValue({ units: [], loading: false });
    useMissionProblems.mockReturnValue({
      blocking: [],
      warnings: [
        {
          path: 'objectives["hold-ridge"].text',
          message: "no text, so the objectives panel shows a blank line",
        },
      ],
    });
    edit(local);
    const problemsButton = screen.getByRole("button", { name: /1 warning/ });

    fireEvent.click(problemsButton);
    fireEvent.click(screen.getByRole("button", { name: /blank line/ }));
    await wait();

    expect(screen.getByTestId("objective-panel-focus").textContent).toBe(
      JSON.stringify({ id: "hold-ridge", token: 1 } satisfies RowFocus),
    );
    expect(document.activeElement).not.toBe(problemsButton);
  });

  it("hands the variable panel the row a variable problem named", async () => {
    useGameUnits.mockReturnValue({ units: [], loading: false });
    useMissionProblems.mockReturnValue({
      blocking: [{ path: 'vars["waves"]', message: "never written to" }],
      warnings: [],
    });
    edit(local);
    const problemsButton = screen.getByRole("button", { name: /1 problem/ });

    fireEvent.click(problemsButton);
    fireEvent.click(screen.getByRole("button", { name: /never written to/ }));
    await wait();

    expect(screen.getByTestId("var-panel-focus").textContent).toBe(
      JSON.stringify({ id: "waves", token: 1 } satisfies RowFocus),
    );
    expect(document.activeElement).not.toBe(problemsButton);
  });

  // A close with no row activated is what a keyboard Escape or an outside
  // click does, and this is the one this whole feature must never touch: the
  // drawer's own default of restoring focus to whatever opened it.
  it("still restores focus to the Problems button when the drawer closes without a row being activated", async () => {
    useGameUnits.mockReturnValue({ units: [], loading: false });
    useMissionProblems.mockReturnValue({
      blocking: [{ path: 'triggers["wave-two"]', message: "unused" }],
      warnings: [],
    });
    edit(local);
    const problemsButton = screen.getByRole("button", { name: /1 problem/ });
    // A real click focuses the button it lands on. happy-dom does not, so
    // this is done by hand, to give picoframe's own opener-restore something
    // to restore to, the way a keyboard open already would.
    problemsButton.focus();

    fireEvent.click(problemsButton);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await wait();

    expect(document.activeElement).toBe(problemsButton);
  });
});

/**
 * Cmd+Enter opens Test in game (issue #2277), the action an author repeats
 * most and, before this, the only one of the header's three with no key.
 */
describe("Cmd+Enter", () => {
  it("opens Test in game", () => {
    edit(local);

    fireEvent.keyDown(window, { key: "Enter", metaKey: true });

    expect(opened.map((o) => o.title)).toEqual(["Test Beachhead in game"]);
  });

  it("does nothing while the author is typing", () => {
    edit(local);

    fireEvent.keyDown(screen.getByLabelText("Scenario name"), {
      key: "Enter",
      metaKey: true,
    });

    expect(opened).toEqual([]);
  });
});

/**
 * Cmd+D duplicates the selected placement, or the trigger being edited (issue
 * #2277). Both live behind a ref this page holds, because each is owned by
 * its own component: the map's selection and the trigger panel's focus check
 * are pinned in `ScenarioMapScene`'s own tests and in TriggerPanel.test.tsx's
 * "duplicateSelected" describe. What belongs here is only the choice between
 * the two refs.
 */
describe("Cmd+D", () => {
  it("tries the trigger panel first, and does not also ask the map when it claims the shortcut", () => {
    handles.triggerPanel.duplicateSelected.mockReturnValue(true);
    edit(local);

    fireEvent.keyDown(window, { key: "d", metaKey: true });

    expect(handles.triggerPanel.duplicateSelected).toHaveBeenCalledTimes(1);
    expect(handles.mapScene.duplicateSelected).not.toHaveBeenCalled();
  });

  it("falls through to the map's selected placement when the trigger panel has nothing to duplicate", () => {
    handles.triggerPanel.duplicateSelected.mockReturnValue(false);
    edit(local);

    fireEvent.keyDown(window, { key: "d", metaKey: true });

    expect(handles.triggerPanel.duplicateSelected).toHaveBeenCalledTimes(1);
    expect(handles.mapScene.duplicateSelected).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the author is typing", () => {
    edit(local);

    fireEvent.keyDown(screen.getByLabelText("Scenario name"), {
      key: "d",
      metaKey: true,
    });

    expect(handles.triggerPanel.duplicateSelected).not.toHaveBeenCalled();
    expect(handles.mapScene.duplicateSelected).not.toHaveBeenCalled();
  });
});

describe("a scenario id nothing carries", () => {
  it("says it may have been deleted, and does not send the author to scan the engine", () => {
    useScenarios.mockReturnValue({
      scenarios: [local],
      loading: false,
      error: null,
      refresh: async () => {},
    });
    render(
      <MemoryRouter initialEntries={["/scenario-builder/gone"]}>
        <Routes>
          <Route path="/scenario-builder" element={<p>The scenario list</p>} />
          <Route path="/scenario-builder/:id" element={<ScenarioEditPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByText(
        "That scenario isn't here any more. It may have been deleted.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Scan the engine/)).toBeNull();
  });
});

describe("a read-only scenario's editor route", () => {
  it("offers no actions at all, because there is no editor to act on", () => {
    edit(bundled);

    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    expect(screen.getByText(/can't be edited/)).toBeTruthy();
  });
});

describe("the release status (issue #6214)", () => {
  function pick(field: RegExp, option: string) {
    fireEvent.click(screen.getByRole("combobox", { name: field }));
    fireEvent.click(screen.getByRole("option", { name: option }));
  }
  const shown = (field: RegExp) =>
    screen.getByRole("combobox", { name: field }).textContent;

  /** What the last write holds for `release`, once the writes have settled. */
  async function savesAs(release: unknown) {
    await vi.waitFor(() => {
      const document = saveEditedScenario.mock.calls.at(-1)?.[1];
      expect((document as { release?: unknown }).release).toEqual(release);
    });
  }

  it("saves the status and what players see", async () => {
    edit(local);

    pick(/Status/, "Draft");
    await savesAs({ status: "draft", players: "hidden" });

    pick(/Status/, "Coming soon");
    await savesAs({ status: "soon", players: "locked" });

    pick(/What players see/, "Hidden");
    await savesAs({ status: "soon", players: "hidden" });

    pick(/Status/, "Ready");
    await savesAs(undefined);
  });

  it("starts Draft on Hidden and Coming soon on Locked, and lets the author change it", () => {
    edit(local);
    expect(shown(/Status/)).toBe("Ready");
    expect(
      screen.queryByRole("combobox", { name: /What players see/ }),
    ).toBeNull();

    pick(/Status/, "Draft");
    expect(shown(/What players see/)).toBe("Hidden");

    pick(/Status/, "Coming soon");
    expect(shown(/What players see/)).toBe("Locked");

    pick(/What players see/, "Hidden");
    expect(shown(/What players see/)).toBe("Hidden");
    expect(shown(/Status/)).toBe("Coming soon");

    pick(/Status/, "Ready");
    expect(
      screen.queryByRole("combobox", { name: /What players see/ }),
    ).toBeNull();
  });

  it("still tests a scenario that is not Ready", () => {
    edit({
      ...local,
      scenario: {
        ...local.scenario,
        release: { status: "draft", players: "hidden" },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test in game" }));

    expect(opened.map((o) => o.title)).toEqual(["Test Beachhead in game"]);
  });
});

/**
 * The name and description are edits like any other (issue #6775): one step in
 * the history each time a box is left, and nothing that lands in between puts
 * the text back.
 */
describe("the name and description", () => {
  const nameBox = () =>
    screen.getByLabelText<HTMLInputElement>("Scenario name");
  const descriptionBox = () =>
    screen.getByLabelText<HTMLTextAreaElement>("Scenario description");
  const status = () => screen.getByRole("combobox", { name: /Status/ });

  function type(box: HTMLElement, value: string) {
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);
  }
  function makeDraft() {
    fireEvent.click(status());
    fireEvent.click(screen.getByRole("option", { name: "Draft" }));
  }
  const undo = () => fireEvent.keyDown(window, { key: "z", metaKey: true });
  const redo = () =>
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
  const lastSaved = () =>
    saveEditedScenario.mock.calls.at(-1)?.[1] as Scenario | undefined;
  const flush = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  /** Hold every write until the test lets it finish. */
  function holdWrites() {
    const waiting: (() => void)[] = [];
    saveEditedScenario.mockImplementation(
      (_loaded: unknown, document: unknown) =>
        new Promise((resolve) => waiting.push(() => resolve(document))),
    );
    return {
      waiting,
      release: async () => {
        for (const finish of waiting.splice(0)) finish();
        await flush();
      },
    };
  }
  afterEach(() => {
    saveEditedScenario.mockImplementation(
      async (_loaded, document) => document,
    );
  });

  it("undoes a rename without the edit before it", async () => {
    edit(local);
    makeDraft();
    type(nameBox(), "Bridgehead");
    await flush();

    undo();
    await flush();
    expect(nameBox().value).toBe("Beachhead");
    expect(status().textContent).toBe("Draft");
    expect(lastSaved()).toMatchObject({
      name: "Beachhead",
      release: { status: "draft" },
    });

    redo();
    await flush();
    expect(nameBox().value).toBe("Bridgehead");
    expect(lastSaved()?.name).toBe("Bridgehead");
  });

  it("makes the name and the description a step each", async () => {
    edit(local);
    type(nameBox(), "Bridgehead");
    type(descriptionBox(), "Hold it.");
    await flush();

    undo();
    expect(descriptionBox().value).toBe("");
    expect(nameBox().value).toBe("Bridgehead");
    undo();
    expect(nameBox().value).toBe("Beachhead");
  });

  it("adds no step for a box left as it was, and keeps the redo", async () => {
    edit(local);
    type(nameBox(), "Bridgehead");
    undo();
    fireEvent.blur(nameBox());
    await flush();

    redo();
    expect(nameBox().value).toBe("Bridgehead");
  });

  it("keeps what is being typed when an earlier save lands", async () => {
    const writes = holdWrites();
    edit(local);
    makeDraft();
    await flush();
    fireEvent.change(nameBox(), { target: { value: "Bridgehead" } });

    await writes.release();
    expect(nameBox().value).toBe("Bridgehead");

    fireEvent.blur(nameBox());
    await flush();
    await writes.release();
    expect(lastSaved()).toMatchObject({
      name: "Bridgehead",
      release: { status: "draft" },
    });
  });

  /** The two scenarios on one route, with a way from one to the other. */
  function editWithLink(to: LoadedScenario) {
    useScenarios.mockReturnValue({
      scenarios: [local, to],
      loading: false,
      error: null,
      refresh: async () => {},
    });
    render(
      <MemoryRouter initialEntries={["/scenario-builder/beachhead"]}>
        <Link to={`/scenario-builder/${to.scenario.id}`}>Other</Link>
        <Routes>
          <Route path="/scenario-builder/:id" element={<ScenarioEditPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("shows the scenario switched to when the rename lands after the switch", async () => {
    const writes = holdWrites();
    editWithLink(inGame);
    type(nameBox(), "Bridgehead");
    await flush();
    type(descriptionBox(), "Hold it.");

    fireEvent.click(screen.getByText("Other"));
    expect(nameBox().value).toBe("Landing");
    await writes.release();
    await writes.release();

    expect(nameBox().value).toBe("Landing");
    // Both writes went where the renamed scenario lives, the queued one too.
    expect(saveEditedScenario.mock.calls).toEqual([
      [local, expect.objectContaining({ id: "beachhead", name: "Bridgehead" })],
      [
        local,
        expect.objectContaining({ id: "beachhead", description: "Hold it." }),
      ],
    ]);
  });

  it("shows the rename to an author who came back before it landed", async () => {
    const writes = holdWrites();
    const list = (scenarios: LoadedScenario[]) =>
      useScenarios.mockReturnValue({
        scenarios,
        loading: false,
        error: null,
        refresh: async () => {},
      });
    list([local, inGame]);
    const page = () => (
      <MemoryRouter initialEntries={["/scenario-builder/beachhead"]}>
        <Link to="/scenario-builder/landing">Other</Link>
        <Link to="/scenario-builder/beachhead">Back</Link>
        <Routes>
          <Route path="/scenario-builder/:id" element={<ScenarioEditPage />} />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(page());
    type(nameBox(), "Bridgehead");
    await flush();

    fireEvent.click(screen.getByText("Other"));
    fireEvent.click(screen.getByText("Back"));
    await writes.release();
    list([
      { ...local, scenario: { ...local.scenario, name: "Bridgehead" } },
      inGame,
    ]);
    rerender(page());

    expect(nameBox().value).toBe("Bridgehead");
  });

  it("does not carry half typed text into a scenario of the same name", () => {
    editWithLink({
      ...local,
      scenario: { ...local.scenario, id: "second-beachhead" },
    });
    fireEvent.change(nameBox(), { target: { value: "Bridgehead" } });

    fireEvent.click(screen.getByText("Other"));

    expect(nameBox().value).toBe("Beachhead");
  });
});

/** Issue #7510. A door is a step of the document like any other. */
describe("the doors of the map", () => {
  it("come back with undo, and go again with redo", () => {
    const door = { id: "d1", state: "open", x1: 0, z1: 0, x2: 96, z2: 0 };
    useMapRooms.mockReturnValue({
      rooms: { deformable: true, across: 0, down: 0, rows: [], doors: [door] },
      ...{ reading: false, failed: false },
    });
    const doors = [{ id: "gate", door: "d1", starts: "shut" as const }];
    edit({ ...local, scenario: { ...local.scenario, doors } });
    fireEvent.click(screen.getByRole("button", { name: /Doors/ }));
    const row = () => screen.queryByRole("textbox", { name: "Name of gate" });
    expect(row()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove gate" }));
    expect(row()).toBeNull();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(row()).not.toBeNull();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(row()).toBeNull();
  });
});
