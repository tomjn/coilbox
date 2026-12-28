// @vitest-environment happy-dom
/**
 * Drives the unit page under a real DOM, in the mocking shape
 * `GameUnitPage.dom.test.tsx` uses: the unitsync hooks answer with fixed data
 * so the test is about what the page does with a game's units rather than about
 * reading one.
 *
 * What it is here to prove is the loop issue #1271 describes end to end. A
 * field starts inherited, an edit marks it overridden and shows the value it
 * replaced, reset puts it back, and nothing the user only looked at is
 * recorded on the way. The override set itself is checked in
 * `overrides.test.ts`. This checks that the page's own wiring reaches it.
 *
 * Most tests open `/workshop/new?game=`, the editor with no project yet, which
 * is what a unit's encyclopedia page links to for a game nothing has been
 * tweaked in (issue #2696). The first edit starts the project, exactly as the
 * page did when it had a game picker instead of a route.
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
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CustomParamsResult,
  UnitBuildpicsResult,
  UnitDefsResult,
} from "@/content/bindings";
import { LEGO_SCHEMA_VERSION, type LegoProject } from "@/lego/model";
import type { ModProject } from "../project";

const SELECTED = {
  enginePath: "/engines/105",
  rootPath: "/data",
  engineId: "105",
  engineVersion: "105",
};

const GAME = {
  name: "Test Game",
  primaryArchive: { name: "testgame.sdd", path: "/data/games/testgame.sdd" },
  dependencyArchives: [],
};

/** A second, unrelated game that happens to name a unit the same thing. */
const GAME_2 = {
  name: "Test Game 2",
  primaryArchive: { name: "testgame2.sdd", path: "/data/games/testgame2.sdd" },
  dependencyArchives: [],
};

let mockDefs: UnitDefsResult = {
  units: {},
  weaponDefs: {},
  armorDefs: {},
  moveDefs: [],
  unitErrors: [],
  errors: [],
  checksum: "abc",
};
let mockStatus = "ready";
/** A packed archive, which the edit-in-place route cannot write into. */
const PACKED_GAME = {
  name: "Packed Game",
  primaryArchive: { name: "packed.sdz", path: "/data/games/packed.sdz" },
  dependencyArchives: [],
};

/** The curated dataset the page joins for names, keyed by internal def key. */
let mockDataset: {
  name: string;
  fullName?: string;
  buildOptions?: string[];
}[] = [];
/** The game's sides, which the page reads to name a unit's faction. */
let mockSides: { name: string; startUnit: string }[] = [];
/** The game's mod options, which the checks button reads for delivery
 *  routes (issue #2748). Empty by default: no tweak slots declared. */
let mockGameOptions: { key: string; name: string }[] = [];
/** The build pictures unitsync resolved, null until the read lands (#2692). */
let mockBuildpics: UnitBuildpicsResult | null = null;
/** The game archive's member list, which the asset fields browse (issue #2648).
 *  Empty in most tests, where a field is a plain text box. */
let mockArchiveFiles: { path: string; size: number }[] = [];
/** The game's shared table of weapon definitions, keyed by lowercased name.
 *  Empty in most tests, where every weapon is one the unit carries. */
let mockWeaponDefs: Record<string, Record<string, unknown>> = {};
/** What the game's post files changed, for a game whose read could say
 *  (issue #3054). Absent in most tests, as for a game it could not. */
let mockBeforePost: UnitDefsResult["beforePost"];

// Set to a reason to stand in a scan whose Init failed: the hook then returns
// no data and the engine's reason as the error (issue #3423).
let mockScanError: string | null = null;

vi.mock("@/content/config", () => ({
  useScanTargetSelection: () => ({ selected: SELECTED }),
  // Only exercised through the edit-in-place route, which has its own
  // coverage in `InPlaceWrite.dom.test.tsx`. Present here so a callback that
  // reaches them does not crash on an undefined import.
  invalidateGameInfo: () => {},
  invalidateUnitDataset: () => {},
  useUnitsyncScan: () => ({
    data: mockScanError
      ? null
      : { games: [GAME, GAME_2, PACKED_GAME], maps: [] },
    loading: false,
    error: mockScanError,
    run: () => {},
  }),
  useUnitsyncUnitDataset: () => ({
    dataset: { units: mockDataset, errors: [] },
    status: "ready",
    reload: () => {},
    loading: false,
  }),
  // Read by the unit picker the build menu panel adds through, by the panel
  // itself to say which faction a row belongs to, and by the checks button
  // for the game's mod options (issue #2748).
  useUnitsyncGameInfo: () => ({
    info: { sides: mockSides, options: mockGameOptions },
    status: "ready",
    reload: () => {},
    loading: false,
  }),
  useUnitsyncUnitBuildpics: () => mockBuildpics,
  // The archive listing behind the Browse action on an asset field (#2648).
  useUnitsyncArchiveTree: () => ({
    tree: { files: mockArchiveFiles, errors: [] },
    loading: false,
  }),
  // Read by the picker's preview once a file in it is selected.
  useUnitsyncArchiveFile: () => ({ data: null, loading: false }),
  useUnitsyncUnitModel: () => ({ model: null, loading: false, failed: false }),
  // PlayLocallyButton's map picker (issue #3164): never opened in these
  // tests, so an empty map is enough.
  useUnitsyncThumbnails: () => ({ thumbs: new Map() }),
}));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));
// PlayLocallyButton (issue #1278) reaches usePlay() on every render, so a
// page that never opens its drawer still needs a provider to render under.
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => ({ running: false, launch: async () => ({ exitCode: 0 }) }),
}));

/** What `workshop_preflight` answers with. The checks verdict (issue #2748)
 *  reads this the moment a project exists rather than only once the Checks
 *  section is open, so a page under test needs an answer as soon as an edit
 *  starts one, not just in the tests that open Checks. Clean by default:
 *  most of this file is about the fields and stores, not the preflight
 *  check, which has its own coverage in `ProjectChecks.dom.test.tsx`. */
let mockPreflightReport = { blockers: [], review: [], passes: [] };
/** What the edit-in-place commands answer, for the tests of issue #3023.
 *  Empty elsewhere, where nothing presses them. */
let mockInPlace: Record<string, () => unknown> = {};
/** What the in-place dry run refuses, by field path (issue #2633). The page
 *  asks it for every field it shows on the loose `.sdd` these tests open, so
 *  it answers every test, and a field not named here can be written. */
let mockRefusals: Record<string, string> = {};
/** Every field the dry run was asked about, in order. */
let checkedFields: string[] = [];
/** What `workshop_change_ledger` answers with, for the Changes section (issue
 *  #3112). Empty by default, like `mockPreflightReport`: most of this file is
 *  about the editor's own fields and stores, and `changeLedger.test.ts` plus
 *  `ledger.rs`'s own Rust tests cover whether a trace is right. */
let mockChangeLedgerResponse: unknown = { units: [], notes: [] };
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand:
    (_plugin: string, command: string) => async (args: unknown) => {
      if (command === "workshop_preflight") return mockPreflightReport;
      if (Object.hasOwn(mockInPlace, command)) return mockInPlace[command]();
      if (command === "workshop_change_ledger") return mockChangeLedgerResponse;
      if (command === "workshop_check_in_place") {
        const { unit, fields } = args as {
          unit: string;
          fields: { field: string }[];
        };
        checkedFields.push(...fields.map((f) => f.field));
        return {
          file: `units/${unit}.lua`,
          fields: fields.map(({ field }) => ({
            field,
            refusal: mockRefusals[field]
              ? {
                  unit,
                  field,
                  file: `units/${unit}.lua`,
                  kind: "fieldComputed",
                  message: mockRefusals[field],
                  location: {
                    start: { line: 3, column: 2, byte: 20 },
                    end: { line: 3, column: 30, byte: 48 },
                  },
                }
              : null,
            excerpt: mockRefusals[field]
              ? {
                  firstLine: 1,
                  lines: [
                    "local hp = 1000",
                    "return { armcom = {",
                    "\thealth = hp * 3,",
                    "} }",
                  ],
                }
              : null,
          })),
        };
      }
      throw new Error(`unexpected command ${command}`);
    },
}));

/** The custom parameter consumer index, which most tests leave empty. */
let mockConsumers: CustomParamsResult | null = null;
/**
 * A per-game answer, for the one test that needs `useCustomParams` to switch
 * with the game the same way the real hook does (issue #2664 and #2661
 * composing): empty everywhere else, so every other test's single flat
 * `mockConsumers` still answers for whichever game is open.
 */
let mockConsumersByArchive: Record<string, CustomParamsResult | null> = {};

vi.mock("../config", () => ({
  useUnitDefs: (
    _enginePath?: string,
    _dataDir?: string,
    gameArchive?: string,
  ) => ({
    defs: mockDefs,
    defsFor: gameArchive ?? null,
    status: mockStatus,
    error: null,
    reload: () => {},
    loading: mockStatus === "loading",
  }),
  useCustomParams: (
    _enginePath?: string,
    _dataDir?: string,
    gameArchive?: string,
  ) => ({
    consumers:
      gameArchive && Object.hasOwn(mockConsumersByArchive, gameArchive)
        ? mockConsumersByArchive[gameArchive]
        : mockConsumers,
    loading: false,
  }),
}));

// A plain <select>, the same stand-in `BrowsePage.dom.test.tsx` uses: the real
// picker is a Radix popover with pointer-capture behaviour happy-dom does not
// implement, and the movement class rows below need to drive it.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
    ariaLabel,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    options: { value: string; label: string }[];
    ariaLabel?: string;
  }) => (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

/** The lego builder's saved units, which the page reads to find what has been
 *  exported into the open game's folder (issue #2651). */
let mockLegoProjects: LegoProject[] = [];
vi.mock("@/lego/projects", () => ({
  useLegoProjects: () => ({
    projects: mockLegoProjects,
    loading: false,
    error: null,
  }),
}));

const { default: UnitPage } = await import("./UnitPage");
const { PersistentStoreProvider } = await import("@picoframe/frame");
const { installSettingsStorage, memorySettingsStorage } = await import(
  "@/lib/storedSetting"
);
const { EMPTY_EDITS, PROJECTS_KEY } = await import("../project");
const { CHECKPOINTS_KEY, AUTOSAVE_INTERVAL_MS } = await import(
  "../checkpoints"
);
const { resetEditHistory } = await import("../history");
const { resetFollowGameSession } = await import("../followGame");
const { clearInPlaceChecks } = await import("../inPlaceCheck");
const { readStoredSetting } = await import("@/lib/storedSetting");

/**
 * The settings store the projects are saved in, replaced per test so one test's
 * projects are not another's. Both the frame's `useSetting` and the
 * read-modify-write helpers in `storedSetting.ts` have to see the same one.
 */
let storage = memorySettingsStorage();

const ARMCOM: Record<string, unknown> = {
  name: "armcom",
  humanName: "Commander",
  health: 3000,
  metalCost: 1200,
  canFly: false,
  objectName: "armcom.s3o",
  collisionVolume: { type: "b", scales: [30, 40, 30] },
  weapons: [{ name: "disintegrator" }],
  somethingOnlyThisGameReads: "yes",
};

/**
 * A unit as Beyond All Reason writes it: no `name`, no `humanName` and no
 * `description` anywhere in the def, so the only thing that can name it is the
 * curated dataset.
 */
const ARMAAK: Record<string, unknown> = {
  health: 1000,
  metalcost: 300,
  objectname: "Units/ARMAAK.s3o",
};

/** A factory, which is the only kind of unit a build menu belongs to. */
const ARMLAB: Record<string, unknown> = {
  name: "armlab",
  humanName: "Bot Lab",
  builder: true,
  buildoptions: ["armpw", "armrock", "armham"],
};

/**
 * The router's key for the entry the page is on, rendered where a test can read
 * it.
 *
 * For one thing only: proving a rename does not move the page. The frame reads
 * the crumb out of the store and follows a write on its own, so a fresh key here
 * would mean coilbox had gone back to forcing that render itself (issue #2739).
 */
function LocationKey() {
  const { key, pathname, search } = useLocation();
  return (
    <>
      <span data-testid="location-key">{key}</span>
      <span data-testid="location-path">{`${pathname}${search}`}</span>
    </>
  );
}

/** Where the page is, path and query, as the router has it. */
const location = () => screen.getByTestId("location-path").textContent;

/** One entry in the project's section bar (issue #3111). */
const sectionLink = (name: string | RegExp) =>
  within(
    screen.getByRole("navigation", { name: "Project sections" }),
  ).getByRole("link", { name });
const findSectionLink = async (name: string | RegExp) =>
  within(
    await screen.findByRole("navigation", { name: "Project sections" }),
  ).findByRole("link", { name });

function show(
  units: Record<string, Record<string, unknown>> = { armcom: ARMCOM },
  entry = `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom`,
  dataset: { name: string; fullName?: string; buildOptions?: string[] }[] = [
    { name: "armcom", fullName: "Commander" },
  ],
  unitErrors: string[] = [],
  /** Every `language/<code>/units.json` the game ships, for one that ships any. */
  language: Record<
    string,
    { names?: Record<string, string>; descriptions?: Record<string, string> }
  > = {},
  /** What unitsync makes of the game's archives, which a project records. */
  checksum = "abc",
) {
  mockDefs = {
    units,
    weaponDefs: mockWeaponDefs,
    armorDefs: {},
    moveDefs: [],
    unitErrors,
    errors: [],
    checksum,
    languageText: language,
    ...(mockBeforePost ? { beforePost: mockBeforePost } : {}),
  };
  mockDataset = dataset;
  return render(
    <PersistentStoreProvider storage={storage}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          {/* The list, which the editor's Projects button and its "no project"
              states link to. Only enough of it to be navigated to. */}
          <Route path="/workshop" element={<p>Tweak projects</p>} />
          <Route
            path="/workshop/:id/:section?"
            element={
              <>
                <UnitPage />
                <LocationKey />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
}

/** The editor on a game with no project yet, on `armcom`. */
const openNew = (
  game: string,
  units: Record<string, Record<string, unknown>> = { armcom: ARMCOM },
) => show(units, `/workshop/new?game=${encodeURIComponent(game)}&unit=armcom`);

/**
 * The editor on the project already saved for a game, on `armcom`. Opening a
 * project by its own id is what the list does, and what a link into a project
 * is. There is one project per game in the tests that use this.
 */
const openSaved = (
  game: string,
  units: Record<string, Record<string, unknown>> = { armcom: ARMCOM },
) => {
  const project = saved().find((p) => p.gameName === game);
  if (!project) throw new Error(`nothing saved for ${game}`);
  return show(units, `/workshop/${project.id}?unit=armcom`);
};

/** The health box, which most tests below drive. */
const healthBox = () => screen.getByLabelText("Health") as HTMLInputElement;

/** The saved projects, for a test that has to reopen one by its own id. */
const saved = () =>
  readStoredSetting<{ id: string; name: string; gameName: string }[]>(
    PROJECTS_KEY,
    [],
  );

/** Every checkpoint saved for a project, newest first (issue #2657). */
const checkpointsSaved = (projectId: string) =>
  readStoredSetting<
    Record<string, { id: string; name: string; kind: "manual" | "autosave" }[]>
  >(CHECKPOINTS_KEY, {})[projectId] ?? [];

const type = (input: HTMLInputElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

/**
 * Open the build menu card if it is shut.
 *
 * It starts shut on a builder whose menu the project has not touched (issue
 * #2700), so a test that drives the roster asks for it first. Found by the
 * heading rather than by accessible name, because the card's name carries its
 * summary and every row's remove button says "build menu" too. A no-op when it
 * is already open, so a test can call it after every navigation without
 * tracking which of them remounted the panel.
 */
/** The row of controls that act on the open unit, from the switch in it. */
const unitControls = () =>
  screen.getByLabelText(/^Disable /).closest("div") as HTMLElement;

/**
 * What decides where every control in the unit's row sits, and so what a test
 * of issue #2710's invariant has to pin: press a control and it must still be
 * under the mouse. Reading the rendered position instead would say nothing,
 * because happy-dom lays nothing out and answers 0 for every box.
 *
 * Two halves. `above` is everything laid out ahead of the row inside the header
 * block: the unit's name and key beside it, and any earlier row. A column only
 * moves what is under a change, so that is what can move the row down. `row` is
 * the text of each control in the row, in order, because a row moves what is
 * beside a control that changes width or comes and goes, whichever end the row
 * is anchored to. Neither changing means no control in the row moved.
 */
const rowPlacement = () => {
  const block = screen.getByRole("heading", { level: 2 }).parentElement
    ?.parentElement?.parentElement?.parentElement as HTMLElement;
  const above: string[] = [];
  for (
    let node: Element = unitControls();
    node !== block && node.parentElement;
  ) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node) break;
      above.push(sibling.textContent ?? "");
    }
    node = node.parentElement;
  }
  return {
    above: above.join("|"),
    row: [...unitControls().children].map((c) => c.textContent ?? "").join("|"),
  };
};

const openBuildMenu = () => {
  const trigger = screen
    .getAllByRole("button")
    .find((b) => b.querySelector("h3")?.textContent === "Build menu");
  if (trigger?.getAttribute("data-state") === "closed")
    fireEvent.click(trigger);
};

/**
 * Move a build menu row with the keyboard, which is what the drag handle is for
 * when there is no pointer (issue #2714).
 *
 * The keys are the unit list's own set next door: the arrows one place, Home
 * and End to either end. The whole point of putting them on the handle is that
 * a reorder is reachable without a mouse, so this is the path the tests drive.
 */
const reorder = (handle: RegExp, key: string) => {
  fireEvent.keyDown(screen.getByRole("button", { name: handle }), { key });
};

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  // Module state, shared by every mount since #2696, so one test's undo stack
  // would otherwise still be there for the next.
  resetEditHistory();
  clearInPlaceChecks();
});

afterEach(() => {
  cleanup();
  mockScanError = null;
  mockStatus = "ready";
  mockDataset = [];
  mockSides = [];
  mockGameOptions = [];
  mockBuildpics = null;
  mockArchiveFiles = [];
  mockWeaponDefs = {};
  mockBeforePost = undefined;
  mockConsumers = null;
  mockConsumersByArchive = {};
  mockLegoProjects = [];
  mockPreflightReport = { blockers: [], review: [], passes: [] };
  mockChangeLedgerResponse = { units: [], notes: [] };
  mockInPlace = {};
  mockRefusals = {};
  checkedFields = [];
});

describe("UnitPage", () => {
  it("lists the game's units and shows the picked one's fields", () => {
    show();
    expect(screen.getAllByText("Commander").length).toBeGreaterThan(0);
    expect(healthBox().value).toBe("3000");
    expect(screen.getByLabelText("Metal cost")).toHaveProperty("value", "1200");
  });

  /**
   * The header description used to spell out how edits are recorded on every
   * visit. Issue #3102 cuts it to the game and version, and moves the
   * explanation behind a help icon so a first-time user can still find it.
   */
  describe("the header description", () => {
    it("is just the game name with no project open", () => {
      openNew(GAME.name);
      expect(
        screen.getByText(`${GAME.name}. The first change starts a project.`),
      ).toBeTruthy();
      expect(
        screen.queryByText(/only the fields you change are recorded/i),
      ).toBeNull();
    });

    it("is just the game name once a project is open", () => {
      openNew(GAME.name);
      type(healthBox(), "5000");
      cleanup();

      openSaved(GAME.name);
      expect(screen.getByText(GAME.name)).toBeTruthy();
      expect(
        screen.queryByText(/only the fields you change are recorded/i),
      ).toBeNull();
    });

    it("still finds the recording explanation behind the help icon", () => {
      openNew(GAME.name);
      type(healthBox(), "5000");
      cleanup();

      openSaved(GAME.name);
      const help = screen.getByLabelText("How edits are recorded");
      fireEvent.focus(help);
      expect(
        screen.getByText(/only the fields you change are recorded/i),
      ).toBeTruthy();
    });
  });

  it("offers Reference, not a Batch edit drawer, for changing many units", () => {
    // Issue #3113 moved batch editing into the Reference table.
    openNew(GAME.name);
    type(healthBox(), "5000");
    cleanup();

    openSaved(GAME.name);
    expect(screen.queryByRole("button", { name: /Batch edit/ })).toBeNull();
    const reference = screen.getByRole("link", { name: /Reference/ });
    expect(reference.getAttribute("href")).toMatch(/\/reference$/);
  });

  /**
   * The change ledger's own link back to a field (issue #2653): `?field=`
   * scrolls to the row rather than leaving somebody to search the field
   * list for a path they were handed by name.
   */
  describe("a link naming a field", () => {
    let scrolled: Element[] = [];

    beforeEach(() => {
      scrolled = [];
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        function (this: Element) {
          scrolled.push(this);
        },
      );
    });

    it("scrolls to the row for the named field", () => {
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom&field=metalCost`,
      );
      const row = document.getElementById("field-metalCost");
      expect(row).not.toBeNull();
      expect(scrolled).toEqual([row]);
    });

    it("scrolls to nothing when the route names no field", () => {
      show();
      expect(scrolled).toEqual([]);
    });
  });

  /** Cmd+K (issue #3118), wired into the page itself: a real keydown opens it,
   *  only while a project is open, and picking a field result moves the page
   *  the same way a link into it already does. */
  describe("the command palette", () => {
    const openWithProject = () => {
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom`,
      );
      // Starts the project (issue #2696's own rule), so the palette, which
      // needs an id to link into, has one.
      type(healthBox(), "5000");
    };

    it("does nothing before a project exists", () => {
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom`,
      );
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      expect(screen.queryByPlaceholderText(/Jump to a unit/)).toBeNull();
    });

    it("opens on Cmd+K, closes on a second press, and reopens on Ctrl+K", () => {
      openWithProject();
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      expect(screen.getByPlaceholderText(/Jump to a unit/)).toBeTruthy();
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      expect(screen.queryByPlaceholderText(/Jump to a unit/)).toBeNull();
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      expect(screen.getByPlaceholderText(/Jump to a unit/)).toBeTruthy();
    });

    it("finds a field by its unit and field words together, and opens it", () => {
      openWithProject();
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      const dialog = screen.getByRole("dialog");
      const input = within(dialog).getByPlaceholderText(/Jump to a unit/);
      fireEvent.change(input, { target: { value: "commander metal cost" } });
      const [item] = within(dialog).getAllByText(/Metal cost/i);
      fireEvent.click(item);
      const path = screen.getByTestId("location-path").textContent ?? "";
      expect(path).toContain("unit=armcom");
      expect(path).toContain("field=metalCost");
    });

    /**
     * Issue #3176. Health carries the engine's own help text, so its row
     * draws a "?" button before the input in document order. A jump that
     * grabbed the row's first control rather than its value control left the
     * cursor on that button instead of in the field, and typing did nothing.
     */
    it("lands focus in the field's input, not its help button", () => {
      openWithProject();
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      const dialog = screen.getByRole("dialog");
      const input = within(dialog).getByPlaceholderText(/Jump to a unit/);
      fireEvent.change(input, { target: { value: "commander health" } });
      const [item] = within(dialog).getAllByText(/Health/i);
      fireEvent.click(item);
      expect(document.activeElement).toBe(healthBox());
    });

    it("jumps to a project section", () => {
      openWithProject();
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByText("Checks"));
      expect(screen.getByTestId("location-path").textContent).toMatch(
        /\/checks$/,
      );
    });
  });

  /**
   * The defect a screenshot of BAR caught: every row read `armaak` twice, once
   * as the title and once as the key beneath it. BAR writes no name of any kind
   * in a unit def, so the name has to come from the read that can answer for it.
   */
  describe("naming a unit whose def carries no name", () => {
    const entry = `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armaak`;

    it("takes the name from the curated dataset", () => {
      show({ armaak: ARMAAK }, entry, [
        { name: "armaak", fullName: "Archangel" },
      ]);
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "Archangel",
      );
      const row = screen
        .getAllByRole("button")
        .find((b) => b.textContent?.includes("armaak"));
      expect(row?.textContent).toBe("Archangelarmaak");
    });

    it("keeps the internal key on its own line rather than replacing it", () => {
      show({ armaak: ARMAAK }, entry, [
        { name: "armaak", fullName: "Archangel" },
      ]);
      // Both are on screen, and they are not the same line twice.
      expect(screen.getAllByText("armaak").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Archangel").length).toBeGreaterThan(0);
    });

    it("shows the key rather than inventing a name when nothing can name it", () => {
      show({ armaak: ARMAAK }, entry, []);
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "armaak",
      );
    });

    it("does not treat a dataset row that only repeats the key as a name", () => {
      show({ armaak: ARMAAK }, entry, [{ name: "armaak" }]);
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "armaak",
      );
    });

    it("falls back to the def for a game that does write a name there", () => {
      show({ armaak: { ...ARMAAK, humanname: "Archangel" } }, entry, []);
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "Archangel",
      );
    });
  });

  it("asks for a unit before showing any fields", () => {
    show(
      { armcom: ARMCOM },
      `/workshop/new?game=${encodeURIComponent(GAME.name)}`,
    );
    expect(screen.getByText("Pick a unit to see its fields.")).toBeTruthy();
  });

  /** `/workshop/new` with no game names nothing to edit. Since #2696 the way
   *  to pick one is to start a project, which happens on the list. */
  it("sends you to the list when the route names no game", () => {
    show({ armcom: ARMCOM }, "/workshop/new");
    expect(
      screen.getByText(
        "Start a project under Unit tweaks to edit a game's units.",
      ),
    ).toBeTruthy();
  });

  /** A link to a project that has been deleted, or one shared from a machine
   *  that has it and this one does not. Nothing is started in its place. */
  it("says so when the route names a project this machine has not got", () => {
    show({ armcom: ARMCOM }, "/workshop/2f0f5a2e-0000-4000-8000-000000000000");
    expect(
      screen.getByText(/That project is not on this machine/),
    ).toBeTruthy();
    expect(saved()).toEqual([]);
  });

  /** An imported project can name a game nobody here has installed. Its edits
   *  are kept, there is simply nothing to apply them against. */
  it("says when the project's game is not installed", () => {
    show(
      { armcom: ARMCOM },
      "/workshop/new?game=A+Game+Nobody+Has&unit=armcom",
    );
    expect(
      screen.getByText(/A Game Nobody Has is not installed here/),
    ).toBeTruthy();
  });

  it("says the scan failed once, and not that no games are installed", () => {
    mockScanError = "no space left on device";
    show();
    expect(screen.getAllByText(/no space left on device/)).toHaveLength(1);
    expect(screen.queryByText(/No games are installed/)).toBeNull();
  });

  it("says it is still reading while the defs load", () => {
    mockStatus = "loading";
    show();
    expect(screen.getByText(/Reading every unit definition/)).toBeTruthy();
  });

  /**
   * Issue #2667, folded into the single checks button by issue #2748.
   * Diagnostics used to be an amber panel below the two panes, on a page that
   * gives those panes the whole window height, so it never scrolled away.
   * Then it was its own button in the header, present in all three states the
   * read can be in for the reason the scenario editor's problems button is
   * (issue #2272). Then it was one section of the checks drawer, and now of
   * the project's Checks section (issue #3111), whose entry in the section
   * bar answers for delivery routes and preflight too, so a clean read only
   * shows a tick with no count.
   */
  describe("the Checks section's diagnostics", () => {
    const errors = [
      "could not read units/armcom.lua",
      "unknown key in units/armaak.lua",
    ];

    it("says Checking while the defs are still being read", () => {
      mockStatus = "loading";
      show();
      expect(
        sectionLink("Checks, Checking the project").getAttribute("href"),
      ).toBe(
        `/workshop/new/checks?${new URLSearchParams({ game: GAME.name })}`,
      );
    });

    it("is a quiet tick with no count once the read lands with nothing to report", () => {
      show();
      expect(sectionLink("Checks, No problems found").textContent).toBe(
        "Checks",
      );
    });

    it("counts what unitsync said, and lists it on the Checks page", async () => {
      show({ armcom: ARMCOM }, undefined, undefined, errors);
      expect(screen.queryByText(errors[0])).toBeNull();

      fireEvent.click(sectionLink(/Checks, 2 to review/));

      expect(await screen.findByText(errors[0])).toBeTruthy();
      expect(screen.getByText(errors[1])).toBeTruthy();
    });

    it("says nothing about a read that has not happened, with no game picked", () => {
      show({ armcom: ARMCOM }, "/workshop/new");
      expect(
        screen.queryByRole("navigation", { name: "Project sections" }),
      ).toBeNull();
    });
  });

  it("groups a field under the heading its section belongs to", () => {
    show();
    expect(screen.getByText("Economy and durability")).toBeTruthy();
    expect(screen.getByText("Movement and sensors")).toBeTruthy();
    expect(screen.getByText("Durability")).toBeTruthy();
  });

  it("shows a key only the game declares as a raw row", () => {
    show();
    expect(screen.getByText("Fields only this game declares")).toBeTruthy();
    expect(screen.getByLabelText("somethingOnlyThisGameReads")).toHaveProperty(
      "value",
      "yes",
    );
  });

  /**
   * Issue #2661. The engine ignores a custom parameter completely, so a row
   * reading `canareaattack: true` says nothing at all on its own. The file that
   * reads it is the whole answer, and the page has to reach the scan for it.
   */
  describe("custom parameters", () => {
    const withParams = () =>
      show({
        armcom: { ...ARMCOM, customParams: { canareaattack: "1" } },
      });

    it("names the one file that reads a parameter", () => {
      mockConsumers = {
        params: {
          canareaattack: {
            sites: [
              {
                file: "luarules/gadgets/unit_areaattack.lua",
                reads: 1,
                writes: 0,
              },
            ],
            files: 1,
          },
        },
        wholeTableFiles: 9,
        filesScanned: 957,
        truncated: false,
        errors: [],
      };
      withParams();
      const custom = screen.getByText("Custom parameters").closest("div");
      expect(custom?.textContent).toContain("Read by");
      expect(custom?.textContent).toContain(
        "luarules/gadgets/unit_areaattack.lua",
      );
    });

    /// A parameter nothing names is not the same as one nothing uses, and the
    /// difference is the files that read the table whole.
    it("says how many files read the table whole when nothing names the key", () => {
      mockConsumers = {
        params: {},
        wholeTableFiles: 9,
        filesScanned: 957,
        truncated: false,
        errors: [],
      };
      withParams();
      const custom = screen.getByText("Custom parameters").closest("div");
      expect(custom?.textContent).toContain(
        "No file in this game names this parameter.",
      );
      expect(custom?.textContent).toContain("9 files read the whole");
    });

    /// The scan runs alongside the defs and the page never waits on it, so a
    /// row before it lands is a row with no note rather than a spinner.
    it("draws the row with no note before the scan lands", () => {
      mockConsumers = null;
      withParams();
      expect(screen.getByLabelText("canareaattack")).toHaveProperty(
        "value",
        "1",
      );
      expect(screen.queryByText(/Read by/)).toBeNull();
    });
  });

  it("marks an edited field, keeps the game's value in view, and resets it", () => {
    show();
    // Inherited: no reset button and nothing counted as changed.
    expect(screen.queryByLabelText(/^Reset Health/)).toBeNull();
    expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();

    type(healthBox(), "5000");

    // Overridden: the user's value, the game's value alongside it, and a count.
    expect(healthBox().value).toBe("5000");
    expect(screen.getByText(/Game value: 3000/)).toBeTruthy();
    expect(screen.getByText("1 change")).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/^Reset Health/));

    // Reset: back to the game's value with the override gone, not the game's
    // value written in as the user's.
    expect(healthBox().value).toBe("3000");
    expect(screen.queryByText(/Game value: 3000/)).toBeNull();
    expect(screen.queryByLabelText(/^Reset Health/)).toBeNull();
    expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
  });

  /**
   * Issue #2650. Renaming a unit and rewriting its tooltip are one control on
   * the page and two different edits underneath, because the two games this was
   * measured against keep those words in different files.
   */
  describe("the name and the description", () => {
    /** A Balanced Annihilation unit: both words are in the def. */
    const AJUNO: Record<string, unknown> = {
      name: "Arm Juno",
      description: "Anti Radar/Jammer/Minefield/ScoutSpam Weapon",
      maxdamage: 2120,
    };
    const ba = (entryUnit = "ajuno") =>
      show(
        { ajuno: AJUNO },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=${entryUnit}`,
        [{ name: "ajuno", fullName: "Arm Juno" }],
      );

    /** A Beyond All Reason unit: neither word is anywhere in the def. */
    const bar = () =>
      show(
        { armaak: ARMAAK },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armaak`,
        [{ name: "armaak", fullName: "Archangel" }],
        [],
        {
          en: {
            names: { armaak: "Archangel" },
            descriptions: { armaak: "Anti-Air Turret" },
          },
        },
      );

    /** The same game with the five translations it actually ships alongside. */
    const barTranslated = () =>
      show(
        { armaak: ARMAAK },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armaak`,
        [{ name: "armaak", fullName: "Archangel" }],
        [],
        {
          en: {
            names: { armaak: "Archangel" },
            descriptions: { armaak: "Anti-Air Turret" },
          },
          de: { names: { armaak: "Erzengel" } },
          es: { names: { armaak: "Arcangel" } },
          fr: { names: { armaak: "Archange" } },
          ru: { names: { armaak: "Arkhangel" } },
          zh: { names: { armaak: "Da Tian Shi" } },
        },
      );

    const nameBox = () => screen.getByLabelText("Name") as HTMLInputElement;
    const descriptionBox = () =>
      screen.getByLabelText("Description") as HTMLInputElement;

    it("shows the def's own words for a game that writes them there", () => {
      ba();
      expect(nameBox().value).toBe("Arm Juno");
      expect(descriptionBox().value).toBe(
        "Anti Radar/Jammer/Minefield/ScoutSpam Weapon",
      );
      expect(screen.getByText(/Kept in the unit definition/)).toBeTruthy();
    });

    it("shows the language file's words for a game that writes them there", () => {
      bar();
      expect(nameBox().value).toBe("Archangel");
      expect(descriptionBox().value).toBe("Anti-Air Turret");
      expect(
        screen.getByText(/Kept in this game's language\/en\/units\.json/),
      ).toBeTruthy();
    });

    /** The rest of the page has to agree, or the list and the heading go on
     *  calling the unit something its owner has renamed. */
    it("renames the unit everywhere on the page, in either game", () => {
      for (const [open, typed] of [
        [ba, "Big Juno"],
        [bar, "Seraph"],
      ] as const) {
        open();
        type(nameBox(), typed);

        expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
          typed,
        );
        expect(
          screen
            .getAllByRole("button")
            .some((b) => b.textContent?.includes(typed)),
        ).toBe(true);
        expect(screen.getByText("1 change")).toBeTruthy();
        cleanup();
        // Both halves of the loop use the same game name, and edits are saved
        // now, so the second half would otherwise open the first half's project
        // and count two changes.
        storage = memorySettingsStorage();
        installSettingsStorage(storage);
      }
    });

    it("keeps the inherited words in view and resets to them", () => {
      bar();
      type(descriptionBox(), "Shoots things that fly");

      expect(screen.getByText(/Game value: Anti-Air Turret/)).toBeTruthy();

      fireEvent.click(screen.getByLabelText(/^Reset Description/));

      expect(descriptionBox().value).toBe("Anti-Air Turret");
      expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
    });

    // Issue #3163: the rounded left accent bar that used to mark an
    // overridden text field is now the same "edited" marker as everywhere
    // else the app marks a changed field.
    it("marks an overridden text field edited", () => {
      bar();
      expect(screen.queryByText("edited")).toBeNull();
      type(descriptionBox(), "Shoots things that fly");
      expect(screen.getByText("edited")).toBeTruthy();
    });

    it("records nothing when the game's own name is typed back in", () => {
      bar();
      type(nameBox(), "Archangel");
      expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
      expect(screen.queryByLabelText(/^Reset Name/)).toBeNull();
    });

    /**
     * Issue #2672. Beyond All Reason ships a `units.json` for six locales, and
     * a rename made against English alone leaves the other five saying the old
     * thing.
     */
    describe("a game that ships more than one translation", () => {
      // Scoped to the language list: the page's own Fields and Weapons tabs
      // are tabs as well (issue #2639).
      const languageList = () =>
        screen.queryByRole("tablist", { name: "Language" });
      const tabs = () =>
        within(languageList() as HTMLElement)
          .getAllByRole("tab")
          .map((t) => t.textContent);
      // Radix picks a tab on mouse down rather than on click, so a plain click
      // leaves the panel where it was.
      const pick = (code: string) =>
        fireEvent.mouseDown(screen.getByRole("tab", { name: code }));

      it("offers a tab per language, English first", () => {
        barTranslated();
        expect(tabs()).toEqual(["en", "de", "es", "fr", "ru", "zh"]);
      });

      /** A picker with one entry is a control that cannot be used. */
      it("offers no picker for a game that ships one", () => {
        bar();
        expect(languageList()).toBeNull();
      });

      it("offers none at all for a game that names its units in the def", () => {
        ba();
        expect(languageList()).toBeNull();
      });

      it("shows each language's own words", () => {
        barTranslated();
        pick("de");

        expect(nameBox().value).toBe("Erzengel");
        expect(
          screen.getByText(/Kept in this game's language\/de\/units\.json/),
        ).toBeTruthy();
      });

      /**
       * What the player reads. BAR's i18n module answers in English for a key
       * the chosen locale has no entry for, so an untranslated box shows the
       * English string and says where it came from.
       */
      it("shows the English value where a language says nothing", () => {
        barTranslated();
        pick("de");

        expect(descriptionBox().value).toBe("Anti-Air Turret");
        expect(screen.getByText(/falls back to English/)).toBeTruthy();
      });

      it("keeps one language's rename out of another's", () => {
        barTranslated();
        pick("de");
        type(nameBox(), "Racheengel");

        expect(screen.getByText("1 change")).toBeTruthy();

        pick("en");
        expect(nameBox().value).toBe("Archangel");

        pick("de");
        expect(nameBox().value).toBe("Racheengel");
      });

      /** Two languages of one field are two edits, and each resets on its own. */
      it("counts and resets each language apart", () => {
        barTranslated();
        type(nameBox(), "Seraph");
        pick("de");
        type(nameBox(), "Racheengel");

        expect(screen.getByText("2 changes")).toBeTruthy();

        fireEvent.click(screen.getByLabelText(/^Reset Name/));
        expect(screen.getByText("1 change")).toBeTruthy();
        // Back to the name the game ships in German, not to the English
        // rename: German has an entry of its own, so it never falls back.
        expect(nameBox().value).toBe("Erzengel");
      });
    });

    /** A def home writes an ordinary override, so the per-unit reset and the
     *  unit list mark it the same way they mark a changed number. */
    it("marks the unit in the list whichever store the edit landed in", () => {
      bar();
      type(nameBox(), "Seraph");
      const row = screen
        .getAllByRole("button")
        .find((b) => b.textContent?.includes("armaak"));
      expect(within(row as HTMLElement).getByTitle("1 change")).toBeTruthy();

      fireEvent.click(screen.getByText(/Reset 1 change/));
      expect(nameBox().value).toBe("Archangel");
    });

    /** Two boxes for one value is one too many, so the field list stops
     *  offering the keys the panel owns. */
    it("is the only place the page offers a name or a description", () => {
      ba();
      fireEvent.click(screen.getByText("All"));
      expect(screen.getAllByLabelText("Name")).toHaveLength(1);
      expect(screen.getAllByLabelText("Description")).toHaveLength(1);
      expect(screen.queryByLabelText("Human name")).toBeNull();
    });

    /** Nothing is recorded about a unit that was only looked at, which is the
     *  guarantee the whole override set rests on. */
    it("records nothing about a unit that is only opened", () => {
      bar();
      expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
      expect(
        screen.queryAllByLabelText(/^Reset .* to the inherited value$/),
      ).toHaveLength(0);
    });
  });

  it("records nothing when a field is typed back to the value it already had", () => {
    show();
    type(healthBox(), "3000");
    expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
    expect(screen.queryByLabelText(/^Reset Health/)).toBeNull();
  });

  it("counts one change per field the user touched, and no others", () => {
    show();
    type(healthBox(), "5000");
    type(screen.getByLabelText("Metal cost") as HTMLInputElement, "1");
    expect(screen.getByText("2 changes")).toBeTruthy();
    // Every other field on the page is still inherited, so only these two have
    // a reset button.
    expect(
      screen.getAllByLabelText(/^Reset .* to the inherited value$/),
    ).toHaveLength(2);
  });

  it("resets every change on a unit at once", () => {
    show();
    type(healthBox(), "5000");
    type(screen.getByLabelText("Metal cost") as HTMLInputElement, "1");
    fireEvent.click(screen.getByText(/Reset 2 changes/));
    expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
    expect(healthBox().value).toBe("3000");
  });

  it("defaults to the fields the unit declares and offers the rest", () => {
    show();
    const relevant = screen.getByText(/shown, .* hidden/).textContent ?? "";
    const shown = Number(relevant.match(/(\d+) shown/)?.[1]);
    const hidden = Number(relevant.match(/(\d+) hidden/)?.[1]);
    expect(hidden).toBeGreaterThan(shown);

    // A field this unit does not declare is out of the relevant view.
    expect(screen.queryByLabelText("Radar range")).toBeNull();

    fireEvent.click(screen.getByText("All"));
    expect(screen.getByLabelText("Radar range")).toBeTruthy();
    expect(screen.getByText(`${shown + hidden} shown`)).toBeTruthy();
  });

  /**
   * Issue #2710 again, for the other control whose press changes something
   * beside it: the count is a different width in each view, so it sits after
   * the toggle rather than before it or opposite it.
   */
  it("leaves the view toggle where it is when it is pressed", () => {
    show();
    const before = rowPlacement();

    fireEvent.click(screen.getByText("All"));

    expect(rowPlacement()).toEqual(before);
  });

  it("keeps a field the user overrode visible when it goes back to relevant", () => {
    show();
    fireEvent.click(screen.getByText("All"));
    type(screen.getByLabelText("Radar range") as HTMLInputElement, "1000");
    fireEvent.click(screen.getByText("Relevant"));
    expect(screen.getByLabelText("Radar range")).toHaveProperty(
      "value",
      "1000",
    );
    expect(screen.getByText(/Engine default: 0/)).toBeTruthy();
  });

  it("marks in the unit list which units have been changed", () => {
    show({ armcom: ARMCOM, corcom: { ...ARMCOM, humanName: "Other" } });
    type(healthBox(), "5000");
    const row = screen
      .getAllByRole("button")
      .find((b) => b.textContent?.includes("armcom"));
    expect(within(row as HTMLElement).getByTitle("1 change")).toBeTruthy();
  });

  /**
   * Issue #2664: an edit is a patch against one game's own unit table, so it
   * must say nothing about another game's unit of the same name. Since #2696
   * that is the routing rather than a picker inside the page: each game's edits
   * are a project of their own, and opening one is opening its game.
   */
  describe("two games", () => {
    it("does not carry an edit from one game onto another game's unit of the same name", () => {
      openNew(GAME.name);
      type(healthBox(), "5000");
      expect(screen.getByText("1 change")).toBeTruthy();
      cleanup();

      openNew(GAME_2.name);
      expect(healthBox().value).toBe("3000");
      expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
    });

    it("keeps the edit for when the first game's project is opened again", () => {
      openNew(GAME.name);
      type(healthBox(), "5000");
      cleanup();
      openNew(GAME_2.name);
      type(healthBox(), "1234");
      cleanup();

      openSaved(GAME.name);
      expect(healthBox().value).toBe("5000");
      expect(screen.getByText("1 change")).toBeTruthy();
    });

    /**
     * Issues #2664 and #2661 both scope a game's own read out of a flat map,
     * and neither could prove the other on its own: the consumer scan is keyed
     * per game the same way the edits are, so opening the other game's project
     * must move both rather than one lagging behind the other.
     */
    it("reads each project's own game for the custom parameter notes", () => {
      mockConsumersByArchive[GAME.primaryArchive.name] = {
        params: {
          canareaattack: {
            sites: [
              {
                file: "luarules/gadgets/unit_areaattack.lua",
                reads: 1,
                writes: 0,
              },
            ],
            files: 1,
          },
        },
        wholeTableFiles: 9,
        filesScanned: 957,
        truncated: false,
        errors: [],
      };
      mockConsumersByArchive[GAME_2.primaryArchive.name] = {
        params: {},
        wholeTableFiles: 3,
        filesScanned: 200,
        truncated: false,
        errors: [],
      };
      const withParam = {
        armcom: { ...ARMCOM, customParams: { canareaattack: "1" } },
      };
      openNew(GAME.name, withParam);
      type(healthBox(), "5000");
      expect(
        screen.getByText("Custom parameters").closest("div")?.textContent,
      ).toContain("luarules/gadgets/unit_areaattack.lua");
      cleanup();

      openNew(GAME_2.name, withParam);
      expect(healthBox().value).toBe("3000");
      const custom = screen.getByText("Custom parameters").closest("div");
      expect(custom?.textContent).not.toContain(
        "luarules/gadgets/unit_areaattack.lua",
      );
      expect(custom?.textContent).toContain("3 files read the whole");
      cleanup();

      openSaved(GAME.name, withParam);
      expect(healthBox().value).toBe("5000");
      expect(
        screen.getByText("Custom parameters").closest("div")?.textContent,
      ).toContain("luarules/gadgets/unit_areaattack.lua");
    });
  });

  /**
   * Issue #1272: the interesting tweak is a new unit rather than a changed
   * number, and a new unit is a copy of an old one.
   */
  describe("copying a unit", () => {
    const openForm = async () => {
      screen.getByRole("button", { name: /Copy unit/ }).click();
      return (await screen.findByLabelText(
        /Internal name/,
      )) as HTMLInputElement;
    };

    const copy = async (key: string, displayName: string) => {
      const keyBox = await openForm();
      fireEvent.change(keyBox, { target: { value: key } });
      fireEvent.change(screen.getByLabelText(/Name in game/), {
        target: { value: displayName },
      });
      fireEvent.click(
        screen.getByRole("button", { name: /^(Add unit|Replace )/ }),
      );
      await waitFor(() =>
        expect(screen.queryByLabelText(/Internal name/)).toBeNull(),
      );
    };

    const listRow = (key: string) =>
      screen
        .getAllByRole("button")
        .find((b) => b.textContent?.includes(key) && b.tagName === "BUTTON");

    it("adds the copy to the browser and opens it, with the source's values", async () => {
      show();
      await copy("armcom4", "Overlord");

      // Selected, named what it was called, and keyed by its new internal name.
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "Overlord",
      );
      expect(healthBox().value).toBe("3000");
      expect(screen.getByLabelText("Metal cost")).toHaveProperty(
        "value",
        "1200",
      );
      expect(screen.getByText("1 unit added")).toBeTruthy();

      // In the same list as the game's own units, marked as one of ours.
      const row = listRow("armcom4");
      expect(row?.textContent).toContain("Overlord");
      expect(
        within(row as HTMLElement).getByTitle(
          "A unit you added, copied from armcom",
        ),
      ).toBeTruthy();
    });

    /** Issue #3054, for a copied unit. */
    it("gives the copy what the game's post files changed in its source", async () => {
      mockBeforePost = {
        units: { armcom: { values: { "weapons.0.def": "DISINTEGRATOR" } } },
        weaponDefs: {},
      };
      show();
      await copy("armcom4", "Overlord");
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.clones
          .armcom4.beforePost,
      ).toEqual({
        values: { "weapons.0.def": "DISINTEGRATOR" },
      });
    });

    /**
     * A copy saved before issue #3054 has no record, and takes what still
     * applies of its source's the first time the game's read can say.
     */
    it("gives a copy saved before it could tell what still applies", () => {
      mockBeforePost = {
        units: { armcom: { values: { health: 2000, metalCost: 900 } } },
        weaponDefs: {},
      };
      const def = { ...structuredClone(ARMCOM), metalCost: 5 };
      const project = {
        id: "2f0f5a2e-0000-4000-8000-000000003054",
        name: "TEST saved copy (delete me)",
        gameName: GAME.name,
        authoredChecksum: "abc",
        edits: {
          overrides: {},
          clones: {
            armcom4: {
              key: "armcom4",
              source: "armcom",
              replacesGameUnit: false,
              def,
            },
          },
          menus: {},
          text: {},
          disabled: [],
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      show(undefined, `/workshop/${project.id}?unit=armcom4`);
      // The copy's metal cost is its own, so only the health goes back.
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.clones
          .armcom4.beforePost,
      ).toEqual({
        values: { health: 2000 },
      });
    });

    it("lets the copy be edited like any other unit", async () => {
      show();
      await copy("armcom4", "Overlord");
      type(healthBox(), "9000");
      expect(healthBox().value).toBe("9000");
      // The value it was copied with is still on screen, said as what it is.
      expect(screen.getByText(/Copied value: 3000/)).toBeTruthy();
      expect(screen.getByText("1 change, 1 unit added")).toBeTruthy();

      // And the unit it came from is untouched.
      fireEvent.click(listRow("armcom") as HTMLElement);
      expect(healthBox().value).toBe("3000");
    });

    /**
     * The property `overrides.test.ts` guards, from the page's end: a copy is a
     * whole definition and must not arrive as an override of every field.
     */
    it("records no changes at all for the copy itself", async () => {
      show();
      await copy("armcom4", "Overlord");
      expect(screen.queryByText(/\d+ changes?/)).toBeNull();
      expect(screen.queryByLabelText(/^Reset .* to the inherited value$/)) //
        .toBeNull();
    });

    /**
     * A copy carries the source's `customParams`, and the scan is keyed on the
     * parameter rather than on the unit, so a copy's parameters have the same
     * answer the original's did. Neither #1272 nor #2661 could test this on its
     * own, since one landed without the other.
     */
    it("keeps a copy's custom parameters one row each, with their notes", async () => {
      mockConsumers = {
        params: {
          canareaattack: {
            sites: [
              {
                file: "luarules/gadgets/unit_areaattack.lua",
                reads: 1,
                writes: 0,
              },
            ],
            files: 1,
          },
        },
        wholeTableFiles: 9,
        filesScanned: 957,
        truncated: false,
        errors: [],
      };
      show({ armcom: { ...ARMCOM, customParams: { canareaattack: "1" } } });
      await copy("armcom4", "Overlord");

      // On the copy, not on the unit it came from.
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "Overlord",
      );
      expect(screen.getByLabelText("canareaattack")).toHaveProperty(
        "value",
        "1",
      );
      const custom = screen.getByText("Custom parameters").closest("div");
      expect(custom?.textContent).toContain(
        "luarules/gadgets/unit_areaattack.lua",
      );
    });

    it("copies the unit as the project has it, edits included", async () => {
      show();
      type(healthBox(), "5000");
      await copy("armcom4", "Overlord");
      expect(healthBox().value).toBe("5000");
      // One change, against the game's armcom, and one unit added. The copy's
      // own 5000 is part of what it is rather than an edit to it.
      expect(screen.getByText("1 change, 1 unit added")).toBeTruthy();
    });

    it("says when a name would replace one of the game's units, before it does", async () => {
      show();
      const keyBox = await openForm();
      fireEvent.change(keyBox, { target: { value: "armcom" } });
      expect(screen.getByText(/is already the game's/).textContent).toContain(
        "Commander",
      );
      expect(
        screen.getByRole("button", { name: "Replace armcom" }),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Add unit" })).toBeNull();

      // And says the other thing for a name nothing is using.
      fireEvent.change(keyBox, { target: { value: "armcom4" } });
      expect(screen.getByText(/Adds armcom4 as a new unit/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Add unit" })).toBeTruthy();
    });

    it("refuses a name one of your own copies already has", async () => {
      show();
      await copy("armcom4", "Overlord");
      const keyBox = await openForm();
      fireEvent.change(keyBox, { target: { value: "armcom4" } });
      expect(
        screen.getByText(/You have already added a unit called armcom4/),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Add unit" })).toHaveProperty(
        "disabled",
        true,
      );
    });

    /**
     * A replacement is named by the person who made it, not by the game's own
     * name for the unit it stands in for. Beyond All Reason names no unit in
     * its defs, so that name comes from the curated dataset, and it must not
     * reach a unit the dataset has never seen.
     */
    it("names a replacement from what it was given", async () => {
      show({ armaak: ARMAAK }, `/workshop/new?game=${GAME.name}&unit=armaak`, [
        { name: "armaak", fullName: "Archangel" },
      ]);
      await copy("armaak", "Archangel II");
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
        "Archangel II",
      );
      const row = listRow("armaak");
      expect(row?.textContent).toContain("Archangel II");
      expect(
        within(row as HTMLElement).getByTitle(
          "Your copy of armaak, standing in for the game's own",
        ),
      ).toBeTruthy();
      // One unit in the list, not the game's and yours side by side.
      expect(screen.getByText("1 unit")).toBeTruthy();
    });

    it("takes one back out again", async () => {
      show();
      await copy("armcom4", "Overlord");
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
      const confirm = await waitFor(() => {
        const [, inPopover] = screen.getAllByRole("button", {
          name: /^Delete$/,
        });
        if (!inPopover) throw new Error("no delete confirmation");
        return inPopover;
      });
      fireEvent.click(confirm);
      await waitFor(() => expect(listRow("armcom4")).toBeUndefined());
      expect(screen.queryByText(/unit added/)).toBeNull();
      expect(screen.getByText("Pick a unit to see its fields.")).toBeTruthy();
    });

    /** Press Delete in the header, then Delete in the confirmation. */
    const deleteCopy = async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));
      const popover = await waitFor(() => {
        const found = document.querySelector('[data-slot="popover-content"]');
        if (!found) throw new Error("no delete confirmation");
        return found as HTMLElement;
      });
      const words = popover.textContent;
      fireEvent.click(within(popover).getByRole("button", { name: "Delete" }));
      return words;
    };

    /** Issue #6852. */
    it("says Undo brings a deleted copy back, and it does", async () => {
      show();
      await copy("armcom4", "Overlord");
      expect(await deleteCopy()).toContain("Undo puts it back.");
      await waitFor(() => expect(listRow("armcom4")).toBeUndefined());
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(listRow("armcom4")).toBeTruthy());
    });

    /** Issue #6789. */
    it.each([
      ["a new name", "armlab2", false],
      ["the name of the unit it replaces", "armlab", true],
    ])(
      "takes the build menu and armour class of a copy under %s with it",
      async (_, key, replacesGameUnit) => {
        const project = {
          id: "2f0f5a2e-0000-4000-8000-000000006789",
          name: "TEST deleted copy",
          gameName: GAME.name,
          authoredChecksum: "abc",
          edits: {
            ...EMPTY_EDITS,
            clones: {
              [key]: { key, source: "armlab", replacesGameUnit, def: ARMLAB },
            },
            menus: {
              [key]: [{ op: "add", unit: "armcom" }],
              armcom: [{ op: "add", unit: "armlab" }],
            },
            armorClasses: {
              base: { walls: ["armwall"] },
              moves: { [key]: "walls", armcom: "walls" },
            },
          },
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        };
        storage.set(PROJECTS_KEY, JSON.stringify([project]));
        show(
          { armcom: ARMCOM, armlab: ARMLAB },
          `/workshop/${project.id}?unit=${key}`,
        );
        const edits = () =>
          readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0].edits;
        const before = edits();

        await deleteCopy();

        await waitFor(() => expect(edits().clones).toEqual({}));
        // Another unit's changes stay.
        expect(edits().menus).toEqual({
          armcom: [{ op: "add", unit: "armlab" }],
        });
        expect(edits().armorClasses?.moves).toEqual({ armcom: "walls" });
        expect(
          screen.getByText(
            "1 build menu edit, 1 unit moved to a different armour class",
          ),
        ).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Undo" }));
        expect(edits()).toEqual(before);
      },
    );
  });

  /** Issue #6854. */
  it.each([
    [
      "an armour class",
      { armorClasses: { base: {}, moves: { armcom: "walls" } } },
      "1 unit moved to a different armour class",
    ],
    [
      "an explosion effect",
      {
        explosionGenerators: {
          boom: { key: "boom", spawns: [], useDefaultExplosions: true },
        },
      },
      "1 explosion effect",
    ],
    [
      "a collection",
      { collections: { c1: { id: "c1", name: "Bots", units: ["armcom"] } } },
      "1 collection",
    ],
  ])("lists %s in the header when it is the only change", (_, only, words) => {
    const project = {
      id: "2f0f5a2e-0000-4000-8000-000000006854",
      name: "TEST one change",
      gameName: GAME.name,
      authoredChecksum: "abc",
      edits: { ...EMPTY_EDITS, ...only },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    storage.set(PROJECTS_KEY, JSON.stringify([project]));
    show(undefined, `/workshop/${project.id}?unit=armcom`);
    expect(screen.getByText(words)).toBeTruthy();
  });

  /**
   * Issue #1274: a unit nothing can build is not in the game, so the roster of
   * what a factory offers is where a mod is actually made. This drives the panel
   * end to end, because the interesting part is the wiring: an edit here has to
   * reach the build menu store and stay out of the override set.
   */
  describe("editing a build menu", () => {
    const entry = `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armlab`;
    const DATASET = [
      { name: "armcom", fullName: "Commander", buildOptions: ["armlab"] },
      { name: "armlab", fullName: "Bot Lab", buildOptions: ["armpw"] },
      { name: "armpw", fullName: "Peewee" },
      { name: "armrock", fullName: "Rocko" },
      { name: "armham", fullName: "Hammer" },
      { name: "corcom", fullName: "Core Commander", buildOptions: ["corak"] },
      { name: "corak", fullName: "The Can" },
    ];
    const SIDES = [
      { name: "Arm", startUnit: "armcom" },
      { name: "Core", startUnit: "corcom" },
    ];

    const openLab = () => {
      mockSides = SIDES;
      const rendered = show({ armlab: ARMLAB, armcom: ARMCOM }, entry, DATASET);
      openBuildMenu();
      return rendered;
    };

    /**
     * Pick a unit out of the add picker's popover.
     *
     * Scoped to the popover on purpose: the browser on the left of the page
     * lists every unit too, so a name looked up across the whole document
     * finds two buttons and neither of them is the one being pressed.
     */
    const addFromPicker = async (name: RegExp) => {
      openBuildMenu();
      fireEvent.click(
        screen.getByRole("button", { name: /Add a unit to this menu/ }),
      );
      const popover = await waitFor(() => {
        const found = document.querySelector('[data-slot="popover-content"]');
        if (!found) throw new Error("the picker did not open");
        return found as HTMLElement;
      });
      fireEvent.click(within(popover).getByRole("button", { name }));
    };

    /** The build menu's rows, in the order they are drawn. */
    const rows = () =>
      screen
        .getAllByRole("listitem")
        .filter((li) => li.querySelector("button[aria-label^='Reorder ']"))
        .map((li) => li.textContent ?? "");

    it("shows the builder's list in the order the game declares it", () => {
      openLab();
      expect(rows().map((r) => r.replace(/\D+/g, "").slice(0, 1))).toEqual([
        "1",
        "2",
        "3",
      ]);
      expect(rows()[0]).toContain("Peewee");
      expect(rows()[1]).toContain("Rocko");
      expect(rows()[2]).toContain("Hammer");
    });

    /**
     * The raw JSON row this used to be. `buildoptions` has an editor of its own
     * now, and two ways to read the same list is one too many.
     */
    it("draws no raw buildoptions field alongside the roster", () => {
      openLab();
      expect(screen.queryByText("buildoptions")).toBeNull();
    });

    it("reorders from the keyboard, one place per press", () => {
      openLab();
      reorder(/^Reorder Peewee/, "ArrowDown");
      expect(rows()[0]).toContain("Rocko");
      expect(rows()[1]).toContain("Peewee");
      reorder(/^Reorder Hammer/, "ArrowUp");
      expect(rows()[1]).toContain("Hammer");
      expect(rows()[2]).toContain("Peewee");
    });

    it("sends a row to either end with Home and End", () => {
      openLab();
      reorder(/^Reorder Hammer/, "Home");
      expect(rows()[0]).toContain("Hammer");
      reorder(/^Reorder Hammer/, "End");
      expect(rows()[2]).toContain("Hammer");
    });

    /** The row at the end of the list has nowhere further to go, and a press
     *  that does nothing must not leave a no-op operation behind. */
    it("records nothing for a press at the end of the list", () => {
      openLab();
      reorder(/^Reorder Peewee/, "ArrowUp");
      reorder(/^Reorder Hammer/, "ArrowDown");
      expect(rows()[0]).toContain("Peewee");
      expect(rows()[2]).toContain("Hammer");
      expect(screen.queryByText(/build menu edit/)).toBeNull();
    });

    /**
     * The handle's other half. A drag ends as one anchored move, exactly like a
     * key press, so this drives the pointer path end to end and checks the row
     * landed where it was dropped.
     */
    it("reorders by dragging a row past another", () => {
      openLab();
      const handle = screen.getByRole("button", { name: /^Reorder Peewee/ });
      const list = handle.closest("ol") as HTMLOListElement;
      // happy-dom lays nothing out, so every row measures as a zero-height box
      // at the origin. The rows are given heights of their own here, which is
      // what the panel measures when the drag starts.
      list.querySelectorAll("li").forEach((row, i) => {
        row.getBoundingClientRect = () =>
          ({ top: i * 40, bottom: i * 40 + 40 }) as DOMRect;
      });
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0 });
      // Past the middle of the third row, so Peewee lands last.
      fireEvent.pointerMove(list, { pointerId: 1, clientY: 110 });
      expect(rows()[2]).toContain("Peewee");
      fireEvent.pointerUp(list, { pointerId: 1 });
      expect(rows()[2]).toContain("Peewee");
      expect(screen.getByText("1 build menu edit")).toBeTruthy();
    });

    /** A drag let go where it started is not an edit. */
    it("records nothing for a drag that lands where it started", () => {
      openLab();
      const handle = screen.getByRole("button", { name: /^Reorder Peewee/ });
      const list = handle.closest("ol") as HTMLOListElement;
      list.querySelectorAll("li").forEach((row, i) => {
        row.getBoundingClientRect = () =>
          ({ top: i * 40, bottom: i * 40 + 40 }) as DOMRect;
      });
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0 });
      fireEvent.pointerMove(list, { pointerId: 1, clientY: 5 });
      fireEvent.pointerUp(list, { pointerId: 1 });
      expect(rows()[0]).toContain("Peewee");
      expect(screen.queryByText(/build menu edit/)).toBeNull();
    });

    it("takes a unit off the menu and offers it back", () => {
      openLab();
      fireEvent.click(
        screen.getByLabelText("Remove Rocko from this build menu"),
      );
      expect(rows()).toHaveLength(2);
      expect(rows().join(" ")).not.toContain("Rocko");
      // Not gone from the game, and not disabled: it is offered back.
      const back = screen.getByTitle("Put Rocko back on this menu");
      fireEvent.click(back);
      expect(rows()).toHaveLength(3);
    });

    /**
     * The single most common real edit: give one side another side's unit. The
     * picker covers the whole game rather than this builder's own faction, and
     * the row that lands says which faction it came from.
     */
    it("adds another faction's unit and says whose it is", async () => {
      openLab();
      await addFromPicker(/The Can/);
      await waitFor(() => expect(rows()).toHaveLength(4));
      expect(rows()[3]).toContain("The Can");
      expect(rows()[3]).toContain("Core");
      expect(rows()[3]).toContain("added");
    });

    /** The join between #1272 and #1274: a copy is only a unit once something
     *  can build it. */
    it("adds a unit the project copied", async () => {
      openLab();
      screen.getByRole("button", { name: /Copy unit/ }).click();
      const keyBox = (await screen.findByLabelText(
        /Internal name/,
      )) as HTMLInputElement;
      fireEvent.change(keyBox, { target: { value: "armlab2" } });
      fireEvent.change(screen.getByLabelText(/Name in game/), {
        target: { value: "Bot Lab II" },
      });
      fireEvent.click(screen.getByRole("button", { name: /^Add unit/ }));
      await waitFor(() =>
        expect(screen.queryByLabelText(/Internal name/)).toBeNull(),
      );

      // The copy is open now, so go back to the lab and put the copy on it.
      fireEvent.click(
        screen.getAllByRole("button").find((b) => {
          const text = b.textContent ?? "";
          return text.includes("armlab") && !text.includes("armlab2");
        }) as HTMLElement,
      );
      await addFromPicker(/Bot Lab II/);
      await waitFor(() =>
        expect(rows().some((r) => r.includes("armlab2"))).toBe(true),
      );
      expect(rows().find((r) => r.includes("armlab2"))).toContain("yours");
    });

    /**
     * The point of holding these apart from the overrides. A build menu edit is
     * a change to a list the game still owns, so it is counted as one and it
     * writes nothing into the sparse override set the field rows read.
     */
    it("is counted as a build menu edit, not as a field change", () => {
      openLab();
      reorder(/^Reorder Peewee/, "ArrowDown");
      expect(screen.getByText("1 build menu edit")).toBeTruthy();
      expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();
      // The per-unit override reset is what the override set drives, and it is
      // still absent after a reorder.
      expect(screen.queryByRole("button", { name: /Reset \d+ change/ })).toBe(
        null,
      );
    });

    it("puts the menu back with one press", () => {
      openLab();
      fireEvent.click(
        screen.getByLabelText("Remove Rocko from this build menu"),
      );
      fireEvent.click(screen.getByRole("button", { name: /Reset menu/ }));
      expect(rows()).toHaveLength(3);
      expect(screen.queryByText(/build menu edit/)).toBeNull();
    });

    it("shows no build menu for a unit that builds nothing", () => {
      show();
      expect(screen.queryByText("Build menu")).toBeNull();
    });

    /**
     * Issue #2714. A roster with `builder` off is drawn by us and ignored by
     * the engine, and the four fields that default from `builder` mean the unit
     * has lost repair and reclaim with it. The panel says so and offers to put
     * it right, which is the one edit here that touches the unit's own def.
     */
    describe("a builder whose builder field is off", () => {
      const DEAD = { ...ARMLAB, builder: false };
      const openDead = () => {
        mockSides = SIDES;
        show({ armlab: DEAD, armcom: ARMCOM }, entry, DATASET);
        openBuildMenu();
      };

      it("says the menu will not reach the game, and what else went with it", () => {
        openDead();
        expect(
          screen.getByText(
            /cannot build, so none of this menu reaches the game/,
          ),
        ).toBeTruthy();
        const warning = screen.getByRole("alert");
        for (const field of [
          "canAssist",
          "canReclaim",
          "canRepair",
          "canRestore",
        ])
          expect(warning.textContent).toContain(field);
      });

      it("says nothing on a builder whose flag is on", () => {
        openLab();
        expect(screen.queryByRole("alert")).toBeNull();
      });

      it("switches the field back on and puts the warning away", () => {
        openDead();
        fireEvent.click(
          screen.getByRole("button", { name: /Switch builder on/ }),
        );
        expect(screen.queryByRole("alert")).toBeNull();
      });

      /** It is an edit to the def, so it counts as one. Writing it into the
       *  menu store would be the conflation this panel exists to avoid. */
      it("counts as a field change rather than as a build menu edit", () => {
        openDead();
        fireEvent.click(
          screen.getByRole("button", { name: /Switch builder on/ }),
        );
        expect(screen.queryByText(/build menu edit/)).toBeNull();
        expect(screen.getByText("1 change")).toBeTruthy();
      });
    });

    /** Otherwise the only way back to your own work is to remember where it
     *  was, which is the argument the browser's other marks were added on. */
    it("marks the builder in the browser", () => {
      openLab();
      const row = () =>
        screen
          .getAllByRole("button")
          .find((b) => b.textContent?.includes("armlab"));
      expect(row()?.textContent).not.toContain("menu");
      reorder(/^Reorder Peewee/, "ArrowDown");
      expect(row()?.textContent).toContain("menu");
    });
  });

  /**
   * Issue #2692. A person picking one unit out of Beyond All Reason's 564
   * recognises the picture long before the name, and the name on its own does
   * not even identify it there: four units are called "Advanced Aircraft
   * Plant", one per side.
   */
  describe("build pictures and factions", () => {
    const UNITS = {
      armcom: ARMCOM,
      armlab: ARMLAB,
      armpw: {
        name: "armpw",
        humanName: "Peewee",
        health: 100,
        buildpic: "ARMPW.DDS",
      },
      corcom: { name: "corcom", humanName: "Core Commander" },
      corak: { name: "corak", humanName: "The Can" },
      /** In the game's defs and on nobody's build menu, so no side reaches it. */
      armflea: { name: "armflea", humanName: "Flea" },
      /**
       * A builder no side reaches, which Beyond All Reason really has: neither
       * commander builds the underwater Advanced Aircraft Plants. Its own menu
       * spans both sides, so it is the case issue #2699 is about.
       */
      armhaapuw: {
        name: "armhaapuw",
        humanName: "Advanced Aircraft Plant",
        builder: true,
        buildoptions: ["armpw", "corak"],
      },
    };
    const DATASET = [
      { name: "armcom", fullName: "Commander", buildOptions: ["armlab"] },
      { name: "armlab", fullName: "Bot Lab", buildOptions: ["armpw"] },
      { name: "armpw", fullName: "Peewee" },
      { name: "corcom", fullName: "Core Commander", buildOptions: ["corak"] },
      { name: "corak", fullName: "The Can" },
      { name: "armflea", fullName: "Flea" },
      {
        name: "armhaapuw",
        fullName: "Advanced Aircraft Plant",
        buildOptions: ["armpw", "corak"],
      },
    ];
    const SIDES = [
      { name: "Arm", startUnit: "armcom" },
      { name: "Core", startUnit: "corcom" },
    ];
    const PEEWEE_PIC = "data:image/png;base64,peewee";

    const open = (unit = "armlab") => {
      mockBuildpics = {
        units: {
          armpw: { icon: PEEWEE_PIC },
          armlab: { icon: "data:image/png;base64,botlab" },
          corak: { iconSkipped: "no-source" },
        },
        errors: [],
      };
      return show(
        UNITS,
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=${unit}`,
        DATASET,
      );
    };

    /** One row of the left-hand list, by the key printed under its name. */
    const listRow = (key: string) =>
      screen
        .getAllByRole("button")
        .find((b) =>
          [...b.querySelectorAll("span")].some((s) => s.textContent === key),
        );

    it("draws each unit's build picture beside its name", () => {
      mockSides = SIDES;
      open();
      expect(listRow("armpw")?.querySelector("img")?.getAttribute("src")).toBe(
        PEEWEE_PIC,
      );
    });

    /**
     * The same answer `UnitPicker` has always given, out of the one component
     * that draws a build pic anywhere in coilbox: a box the size of the picture
     * saying which of "the game ships none" and "coilbox could not read it"
     * happened, so a half-empty list still lines up and still says why.
     */
    it("says so in the picture's place when the game ships none", () => {
      mockSides = SIDES;
      open();
      const row = listRow("corak");
      expect(row?.querySelector("img")).toBeNull();
      expect(row?.textContent).toContain("no pic");
    });

    it("claims nothing about a picture the read has not answered for yet", () => {
      mockSides = SIDES;
      show(
        UNITS,
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armlab`,
        DATASET,
      );
      const row = listRow("armpw");
      expect(row?.querySelector("img")).toBeNull();
      expect(row?.textContent).not.toContain("no pic");
    });

    /** The side leads the second line and the key follows it, so the row still
     *  carries the thing the rest of coilbox joins on. */
    it("names the side the game's build graph reaches each unit from", () => {
      mockSides = SIDES;
      open();
      expect(listRow("armpw")?.textContent).toBe("PeeweeArm·armpw");
      expect(listRow("corak")?.textContent).toBe("no picThe CanCore·corak");
    });

    /** Saying "Arm" on all of a one-sided game's rows tells nobody anything. */
    it("says nothing about a side for a game that declares one", () => {
      mockSides = [{ name: "Arm", startUnit: "armcom" }];
      open();
      expect(listRow("armpw")?.textContent).toBe("Peeweearmpw");
    });

    /** A unit no side's build graph reaches is one the game has no opinion
     *  about, so the row says nothing rather than guessing. */
    it("says nothing about a side for a unit no side builds", () => {
      mockSides = SIDES;
      open();
      expect(listRow("armflea")?.textContent).toBe("no picFleaarmflea");
    });

    /**
     * Issue #2699. The badge means "this row's unit is not on the builder's own
     * side", and a builder with no side of its own cannot make that comparison.
     * Marking every row instead says exactly as much as marking none of them,
     * and it hides the one thing the badge is for. So an unknown own side means
     * "cannot say" and nothing is badged.
     */
    it("badges nothing on a builder no side's build graph reaches", () => {
      mockSides = SIDES;
      open("armhaapuw");
      openBuildMenu();
      const menu = screen
        .getAllByRole("listitem")
        .filter((li) => li.querySelector("button[aria-label^='Reorder ']"));
      // Both rows are drawn: one Arm unit and one Core unit, on a menu whose
      // builder is neither.
      expect(menu).toHaveLength(2);
      expect(menu[0].textContent).toContain("Peewee");
      expect(menu[1].textContent).toContain("The Can");
      const badges = menu.flatMap((li) =>
        [...li.querySelectorAll("span")]
          .map((s) => s.textContent)
          .filter((text) => text === "Arm" || text === "Core"),
      );
      expect(badges).toEqual([]);
    });

    it("draws the pictures in a builder's roster too", () => {
      mockSides = SIDES;
      open();
      openBuildMenu();
      const row = screen
        .getAllByRole("listitem")
        .filter((li) => li.querySelector("button[aria-label^='Reorder ']"))
        .find((li) => li.textContent?.includes("Peewee"));
      expect(row?.querySelector("img")?.getAttribute("src")).toBe(PEEWEE_PIC);
    });

    /** A copy is in no archive, so unitsync has never heard of it. It carries
     *  its source's `buildpic` and draws that picture in the game, so it draws
     *  it here (`unitPics.ts`). */
    it("gives a copy the picture of the unit it was copied from", async () => {
      mockSides = SIDES;
      open("armpw");
      screen.getByRole("button", { name: /Copy unit/ }).click();
      const keyBox = (await screen.findByLabelText(
        /Internal name/,
      )) as HTMLInputElement;
      fireEvent.change(keyBox, { target: { value: "armpw2" } });
      fireEvent.change(screen.getByLabelText(/Name in game/), {
        target: { value: "Peewee II" },
      });
      fireEvent.click(screen.getByRole("button", { name: /^Add unit/ }));
      await waitFor(() => expect(listRow("armpw2")).toBeDefined());
      // The copy carries `armpw`'s `buildpic`, so that is the picture it will
      // draw in the game.
      expect(listRow("armpw2")?.querySelector("img")?.getAttribute("src")).toBe(
        PEEWEE_PIC,
      );
    });
  });

  /**
   * Issue #2649. Taking a unit out of one factory's list is a roster change and
   * taking it out of the game is not, so the two have separate controls, say
   * different things, and above all keep separate stores: the mark must write
   * nothing into the overrides, the copies or the build menu operations, or
   * switching a unit back on could not restore its placements exactly.
   */
  describe("switching a unit off", () => {
    const PEEWEE: Record<string, unknown> = {
      name: "armpw",
      humanName: "Peewee",
      health: 100,
    };
    const UNITS = { armcom: ARMCOM, armlab: ARMLAB, armpw: PEEWEE };
    const DATASET = [
      { name: "armcom", fullName: "Commander", buildOptions: ["armlab"] },
      { name: "armlab", fullName: "Bot Lab", buildOptions: ["armpw"] },
      { name: "armpw", fullName: "Peewee" },
      { name: "armrock", fullName: "Rocko" },
      { name: "armham", fullName: "Hammer" },
    ];

    const openAt = (unit: string) =>
      show(
        UNITS,
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=${unit}`,
        DATASET,
      );

    /**
     * A row in the browser on the left, found by the internal key printed under
     * the name. By key rather than by text, because a copy called `armcom2`
     * contains `armcom` and the two rows are both on screen at once.
     */
    const browserRow = (key: string) =>
      screen
        .getAllByRole("button")
        .find(
          (b) => b.querySelector("span.font-mono")?.textContent === key,
        ) as HTMLElement;

    /** The build menu's rows, in the order they are drawn. */
    const rows = () =>
      screen
        .getAllByRole("listitem")
        .filter((li) => li.querySelector("button[aria-label^='Reorder ']"))
        .map((li) => li.textContent ?? "");

    /** Whether the open unit's switch is on. Read off the attribute, because
     *  happy-dom does not reflect it onto the element as a property. */
    const isOff = (name: string) =>
      screen.getByLabelText(`Disable ${name}`).getAttribute("aria-checked") ===
      "true";

    it("switches a unit off and says what that will do", () => {
      openAt("armcom");
      expect(screen.queryByText(/unit disabled/)).toBeNull();

      fireEvent.click(screen.getByLabelText("Disable Commander"));

      expect(screen.getByText("1 unit disabled")).toBeTruthy();
      expect(
        screen.getByText(/comes off every build menu when this is compiled/),
      ).toBeTruthy();
    });

    /**
     * Issue #2710. The note used to go under the unit's internal name, in the
     * left half of a row the controls shared, so switching a unit off widened
     * that half, wrapped the controls onto a line of their own and left the
     * switch somewhere else. It goes below the controls now, which is the only
     * place it can appear without moving them.
     */
    it("leaves the switch where it is when it is pressed", () => {
      openAt("armcom");
      const toggle = () => screen.getByLabelText("Disable Commander");
      const before = rowPlacement();

      fireEvent.click(toggle());

      expect(rowPlacement()).toEqual(before);
      // And the note the press added is below it rather than above.
      const note = screen.getByText(
        /comes off every build menu when this is compiled/,
      );
      expect(
        toggle().compareDocumentPosition(note) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("switches it back on again, leaving nothing behind", () => {
      openAt("armcom");
      const toggle = () => screen.getByLabelText("Disable Commander");
      fireEvent.click(toggle());
      fireEvent.click(toggle());
      expect(screen.queryByText(/unit disabled/)).toBeNull();
      expect(
        screen.queryByText(/comes off every build menu when this is compiled/),
      ).toBeNull();
    });

    it("keeps the mark when another unit is picked and then this one again", () => {
      openAt("armcom");
      fireEvent.click(screen.getByLabelText("Disable Commander"));

      fireEvent.click(browserRow("armlab"));
      expect(isOff("Bot Lab")).toBe(false);

      fireEvent.click(browserRow("armcom"));
      expect(isOff("Commander")).toBe(true);
      expect(screen.getByText("1 unit disabled")).toBeTruthy();
    });

    /** The rule #2664 set for the overrides, which holds for this too: the
     *  mark names a unit in one game's table and says nothing about another. */
    it("does not carry the mark onto another game's unit of the same name", () => {
      openAt("armcom");
      fireEvent.click(screen.getByLabelText("Disable Commander"));
      cleanup();

      openNew(GAME_2.name, UNITS);
      expect(isOff("Commander")).toBe(false);
      expect(screen.queryByText(/unit disabled/)).toBeNull();
      cleanup();

      openSaved(GAME.name, UNITS);
      expect(isOff("Commander")).toBe(true);
    });

    /**
     * The whole point of the issue on screen: a disabled unit keeps its row and
     * its place in the order, marked, rather than vanishing into the list of
     * units somebody took off this menu on purpose.
     */
    it("shows a disabled unit in its place on the menu, not as one taken off", () => {
      mockSides = [];
      openAt("armpw");
      fireEvent.click(screen.getByLabelText("Disable Peewee"));
      fireEvent.click(browserRow("armlab"));
      openBuildMenu();

      expect(rows()).toHaveLength(3);
      expect(rows()[0]).toContain("Peewee");
      expect(rows()[0]).toContain("disabled");
      expect(rows()[1]).not.toContain("disabled");
      // Which is not the same thing as being taken off this menu, and the panel
      // must not offer to put back a unit nobody removed.
      expect(screen.queryByText(/Taken off this menu/)).toBeNull();
      expect(screen.getByText("3 units, in order, 1 disabled")).toBeTruthy();
    });

    /** It is not a menu edit, so it is not counted as one either. */
    it("is not counted as a build menu edit", () => {
      mockSides = [];
      openAt("armpw");
      fireEvent.click(screen.getByLabelText("Disable Peewee"));
      expect(screen.queryByText(/build menu edit/)).toBeNull();
    });

    /**
     * The guarantee the issue turns on, driven through the page rather than
     * over the stores: a project with a change of every other kind in it is
     * untouched by the switch, and comes back exactly as it was.
     */
    it("writes nothing into the changes, the copies or the build menus", async () => {
      mockSides = [];
      openAt("armcom");

      // A field change.
      type(healthBox(), "5000");
      // A copy.
      fireEvent.click(screen.getByRole("button", { name: /Copy unit/ }));
      fireEvent.change(await screen.findByLabelText(/Internal name/), {
        target: { value: "armcom2" },
      });
      fireEvent.change(screen.getByLabelText(/Name in game/), {
        target: { value: "Commander II" },
      });
      fireEvent.click(screen.getByRole("button", { name: /^Add unit/ }));
      await waitFor(() =>
        expect(screen.queryByLabelText(/Internal name/)).toBeNull(),
      );
      // A build menu edit.
      fireEvent.click(browserRow("armlab"));
      openBuildMenu();
      reorder(/^Reorder Peewee/, "ArrowDown");

      const SUMMARY = "1 change, 1 unit added, 1 build menu edit";
      expect(screen.getByText(SUMMARY)).toBeTruthy();
      const before = rows();

      fireEvent.click(screen.getByLabelText("Disable Bot Lab"));
      expect(screen.getByText(`${SUMMARY}, 1 unit disabled`)).toBeTruthy();
      expect(rows()).toEqual(before);

      fireEvent.click(screen.getByLabelText("Disable Bot Lab"));
      expect(screen.getByText(SUMMARY)).toBeTruthy();
      expect(rows()).toEqual(before);
      // And the copy and the field change are still exactly where they were.
      expect(browserRow("armcom2")).toBeTruthy();
      fireEvent.click(browserRow("armcom"));
      expect(healthBox().value).toBe("5000");
    });

    /** Design decision, stated in the code: the mark blocks nothing, because it
     *  is reversible and blocking would only mean switching on and off again. */
    it("still lets a disabled unit be edited and copied", () => {
      openAt("armcom");
      fireEvent.click(screen.getByLabelText("Disable Commander"));
      type(healthBox(), "5000");
      expect(healthBox().value).toBe("5000");
      expect(screen.getByText("1 change, 1 unit disabled")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Copy unit/ })).toHaveProperty(
        "disabled",
        false,
      );
    });

    it("marks a disabled unit in the browser", () => {
      openAt("armcom");
      expect(browserRow("armcom").textContent).not.toContain("off");
      fireEvent.click(screen.getByLabelText("Disable Commander"));
      expect(
        within(browserRow("armcom")).getByTitle(/^Disabled:/),
      ).toBeTruthy();
    });
  });

  /**
   * Issue #1282. The edits used to live in this component and die with it.
   * They now go into a saved project as they are made, so the page has to be
   * closable, and undo has to reach back over them.
   */
  /**
   * Issue #3023. A write puts the project's field changes into the game's own
   * files, and the page reads the game again (issue #2637). The project then
   * has to stop counting what the game now carries, and stop calling the game
   * it changed itself an updated one. Undo puts both back.
   */
  describe("writing the project into the game's own files", () => {
    const project = () =>
      readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0] as ModProject;

    it("stops counting the written field and keeps the game unmoved, and undo puts it back", async () => {
      let backups = 0;
      mockInPlace = {
        workshop_in_place_status: () => ({ backups, created: 0 }),
        workshop_write_in_place: () => {
          backups = 1;
          // The game as the write left it, which the page reads next.
          mockDefs = {
            ...mockDefs,
            units: { armcom: { ...ARMCOM, health: 5000 } },
            checksum: "written",
          };
          return {
            written: ["units/armcom.lua"],
            changed: 1,
            unchanged: 0,
            refused: [],
            notCarried: [],
            carried: [{ unit: "armcom", field: "health", undoable: true }],
            copies: [],
            equipped: [],
          };
        },
        workshop_undo_in_place: () => {
          backups = 0;
          mockDefs = {
            ...mockDefs,
            units: { armcom: ARMCOM },
            checksum: "abc",
          };
          return { restored: ["units/armcom.lua"], deleted: [] };
        },
      };
      show();
      type(healthBox(), "5000");
      expect(screen.getByText("1 change")).toBeTruthy();
      expect(project().authoredChecksum).toBe("abc");

      fireEvent.click(await findSectionLink("Checks, No problems found"));
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Write changes into the game",
        }),
      );
      expect(
        await screen.findByText("Wrote 1 change into units/armcom.lua."),
      ).toBeTruthy();

      await waitFor(() => expect(project().authoredChecksum).toBe("written"));
      expect(project().edits.overrides).toEqual({});
      expect(project().writtenInPlace).toEqual({ armcom: { health: 5000 } });
      expect(screen.queryByText("1 change")).toBeNull();
      expect(screen.queryByText(/has been updated since/)).toBeNull();

      // The in-place write's own undo, not the header's undo of the last
      // edit, which the Checks page shows beside it.
      const undoWrite = screen
        .getAllByRole("button", { name: "Undo" })
        .find((b) => b.getAttribute("title") !== "Undo the last change");
      fireEvent.click(undoWrite as HTMLElement);
      expect(
        await screen.findByText("Put 1 file back as it was."),
      ).toBeTruthy();
      // Back to Units, on the unit that was open before Checks.
      fireEvent.click(sectionLink("Units"));
      await waitFor(() => expect(project().authoredChecksum).toBe("abc"));
      expect(project().edits.overrides).toEqual({ armcom: { health: 5000 } });
      expect(project().writtenInPlace).toBeUndefined();
      expect(screen.getByText("1 change")).toBeTruthy();
      expect(screen.queryByText(/has been updated since/)).toBeNull();
      expect(location()).toBe(`/workshop/${project().id}?unit=armcom`);
      expect(healthBox().value).toBe("5000");
    });
  });

  /**
   * Issue #2633. A field the unit file works out in code cannot be patched
   * in place, so the page says so before the user edits it, shows why, and
   * offers the mutator route for that one change.
   */
  describe("a field the unit file computes", () => {
    const project = () =>
      readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0] as ModProject;

    it("is read only for edit in place until its change is sent to the mutator", async () => {
      mockRefusals = {
        health: "The value is worked out by code rather than written out.",
      };
      show();

      expect(
        await screen.findByText("Read only for edit in place."),
      ).toBeTruthy();
      expect(healthBox().disabled).toBe(true);
      expect(screen.getByLabelText("Metal cost")).toHaveProperty(
        "disabled",
        false,
      );
      // One ask for every field on screen, not one per field.
      expect(checkedFields).toContain("health");
      expect(checkedFields).toContain("metalCost");

      fireEvent.click(
        screen.getByRole("button", {
          name: "Why Health cannot be written in place",
        }),
      );
      expect(
        await screen.findByText(
          "The value is worked out by code rather than written out.",
        ),
      ).toBeTruthy();
      expect(screen.getByText("units/armcom.lua, line 3")).toBeTruthy();
      const marked = screen.getByText("health = hp * 3,").closest("div");
      expect(marked?.getAttribute("data-marked")).toBe("true");

      fireEvent.click(
        screen.getByRole("button", {
          name: "Send Health through the mutator route",
        }),
      );
      await waitFor(() =>
        expect(project().mutatorOnly).toEqual({ armcom: ["health"] }),
      );
      expect(healthBox().disabled).toBe(false);
      expect(
        screen.getByText(
          "Goes through the mutator route. Writing in place skips this field.",
        ),
      ).toBeTruthy();

      type(healthBox(), "5000");
      expect(project().edits.overrides).toEqual({ armcom: { health: 5000 } });

      // The Checks section says a mutator is still needed, and there is
      // nothing left for the in-place write to do.
      fireEvent.click(await findSectionLink("Checks, No problems found"));
      expect(
        await screen.findByText(/you still need a mutator for it/),
      ).toBeTruthy();
      expect(screen.getByText("armcom health")).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Write changes into the game" }),
      ).toHaveProperty("disabled", true);
    });

    it("asks nothing for a game the route cannot write", async () => {
      mockRefusals = { health: "Computed." };
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(PACKED_GAME.name)}&unit=armcom`,
      );
      expect(healthBox().disabled).toBe(false);
      // Give an ask that should not happen the chance to land.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(checkedFields).toEqual([]);
      expect(screen.queryByText("Read only for edit in place.")).toBeNull();
    });
  });

  /**
   * Issue #2639. A unit's weapons are edited one slot at a time, with the
   * slot's own fields and its definition's fields in two labelled groups, and
   * each edit landing where the engine reads it: `weapons.<n>` for the slot
   * and the unit's own `weapondefs` for the definition.
   */
  describe("the weapons tab", () => {
    /** A unit as Balanced Annihilation's def pipeline hands one over. */
    const GUNNER: Record<string, unknown> = {
      name: "gunner",
      humanName: "Gunner",
      maxdamage: 900,
      weapons: [
        { name: "gunner_laser", onlytargetcategory: "NOTSUB" },
        { name: "gunner_rocket" },
        { name: "SHAREDGUN" },
      ],
      weapondefs: {
        laser: {
          name: "Light Laser",
          range: 300,
          reloadtime: 1,
          damage: { default: 50, subs: 5 },
          mygamesflag: 1,
        },
        rocket: { name: "Rocket", range: 600 },
      },
    };
    const entry = (extra = "") =>
      `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=gunner${extra}`;
    const openGunner = (extra = "") => {
      mockWeaponDefs = {
        gunner_laser: { range: 300 },
        gunner_rocket: { range: 600 },
        sharedgun: { name: "Shared Gun", range: 450 },
      };
      return show(
        { gunner: GUNNER, other: { weapons: [{ name: "sharedgun" }] } },
        entry(extra),
        [{ name: "gunner", fullName: "Gunner" }],
      );
    };
    // Radix picks a tab on mouse down rather than on click.
    const openWeapons = () =>
      fireEvent.mouseDown(screen.getByRole("tab", { name: /Weapons/ }));
    const slotButton = (n: number) =>
      screen.getByRole("radio", { name: new RegExp(`^Weapon ${n},`) });
    const edits = () =>
      readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.overrides;

    it("lists the unit's slots by number and weapon name", () => {
      openGunner();
      expect(screen.getByRole("tab", { name: /Weapons/ }).textContent).toBe(
        "Weapons3",
      );
      openWeapons();
      expect(slotButton(1).textContent).toContain("Light Laser");
      expect(slotButton(2).textContent).toContain("Rocket");
      expect(slotButton(3).textContent).toContain("Shared Gun");
      // The first slot is the one open, with its mount and its definition.
      expect(screen.getByText("Weapon 1 mount")).toBeTruthy();
      expect(screen.getByText("Weapon definition laser")).toBeTruthy();
      expect(screen.getByLabelText("Range")).toHaveProperty("value", "300");
      // And none of it is on the fields tab any more.
      fireEvent.mouseDown(screen.getByRole("tab", { name: "Fields" }));
      expect(screen.queryByLabelText("Range")).toBeNull();
      expect(screen.queryByLabelText(/Only shoots at/)).toBeNull();
    });

    /**
     * Issue #3103. The Relevant/All toggle and its count used to sit above
     * every tab, so switching to Weapons left the Fields count on screen
     * describing a list you could no longer see. Each tab now draws its own,
     * so exactly one is ever on screen, and it changes to match whichever
     * list is open.
     */
    it("shows the Relevant/All filter and count only inside the open tab", () => {
      openGunner();
      expect(screen.getAllByText("Relevant")).toHaveLength(1);
      const fieldsCount = screen.getByText(/shown, .* hidden/).textContent;

      openWeapons();
      // Only the weapons tab's own filter and count are on screen: nothing
      // still describes the fields list, which is no longer showing.
      expect(screen.getAllByText("Relevant")).toHaveLength(1);
      expect(screen.getAllByText(/shown, .* hidden/)).toHaveLength(1);
      const weaponsCount = screen.getByText(/shown, .* hidden/).textContent;
      expect(weaponsCount).not.toBe(fieldsCount);

      fireEvent.mouseDown(screen.getByRole("tab", { name: "Fields" }));
      expect(screen.getAllByText("Relevant")).toHaveLength(1);
      expect(screen.getByText(/shown, .* hidden/).textContent).toBe(
        fieldsCount,
      );
    });

    it("writes a slot field to the slot and a definition field to the unit's own definition", () => {
      openGunner();
      openWeapons();
      type(
        screen.getByLabelText("Only shoots at") as HTMLInputElement,
        "SURFACE",
      );
      type(screen.getByLabelText("Range") as HTMLInputElement, "450");
      type(
        screen.getByLabelText("Damage against subs") as HTMLInputElement,
        "20",
      );
      expect(edits()).toEqual({
        gunner: {
          "weapons.0.onlytargetcategory": "SURFACE",
          "weapondefs.laser.range": 450,
          "weapondefs.laser.damage.subs": 20,
        },
      });
      expect(screen.getByText("3 changes")).toBeTruthy();
      expect(within(slotButton(1)).getByTitle("3 fields changed")).toBeTruthy();
      expect(screen.getByText(/Game value: 300/)).toBeTruthy();

      fireEvent.click(screen.getByLabelText(/^Reset Range/));
      expect(screen.getByLabelText("Range")).toHaveProperty("value", "300");
      expect(edits()?.gunner).not.toHaveProperty(["weapondefs.laser.range"]);
    });

    it("edits one slot at a time", () => {
      openGunner();
      openWeapons();
      fireEvent.click(slotButton(2));
      expect(screen.getByText("Weapon 2 mount")).toBeTruthy();
      expect(screen.getByText("Weapon definition rocket")).toBeTruthy();
      expect(screen.getByLabelText("Range")).toHaveProperty("value", "600");
      type(screen.getByLabelText("Range") as HTMLInputElement, "700");
      expect(edits()).toEqual({ gunner: { "weapondefs.rocket.range": 700 } });
      // The first slot's definition is its own and was not touched.
      fireEvent.click(slotButton(1));
      expect(screen.getByLabelText("Range")).toHaveProperty("value", "300");
    });

    it("shows only what the definition declares until every field is asked for", () => {
      openGunner();
      openWeapons();
      expect(screen.queryByLabelText("Shots per burst")).toBeNull();
      const relevant = screen.getByText(/shown, .* hidden/).textContent ?? "";
      const shown = Number(relevant.match(/(\d+) shown/)?.[1]);
      const hidden = Number(relevant.match(/(\d+) hidden/)?.[1]);
      expect(hidden).toBeGreaterThan(shown);

      fireEvent.click(screen.getByText("All"));
      expect(screen.getByLabelText("Shots per burst")).toBeTruthy();
      expect(screen.getByLabelText("Firing arc")).toBeTruthy();
      expect(screen.getByText(`${shown + hidden} shown`)).toBeTruthy();
    });

    /** Issue #3050: the same marks a unit field gets when coilbox has no
     *  label of its own for a key. */
    it("marks a definition key only the game reads", () => {
      openGunner();
      openWeapons();
      const row = document.getElementById(
        "field-weapondefs.laser.mygamesflag",
      ) as HTMLElement;
      expect(within(row).getByText("game")).toBeTruthy();
    });

    it("shows a shared definition and does not offer it", () => {
      openGunner();
      openWeapons();
      fireEvent.click(slotButton(3));
      expect(
        screen.getByText("Weapon definition sharedgun, shared"),
      ).toBeTruthy();
      expect(screen.getByText(/and 2 units mount it/)).toBeTruthy();
      expect(screen.getByLabelText("Range")).toHaveProperty("disabled", true);
      expect(screen.getByLabelText("Range")).toHaveProperty("value", "450");
    });

    /** The change ledger's link to a weapon field (issue #2653). */
    it("opens on the slot a link to one of its fields names", () => {
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        () => {},
      );
      openGunner("&field=weapondefs.rocket.range");
      expect(screen.getByText("Weapon 2 mount")).toBeTruthy();
      expect(
        document.getElementById("field-weapondefs.rocket.range"),
      ).not.toBeNull();
    });

    /** Issue #6794. The palette names the field by the unit's own weapon, and
     *  the slot shows the library weapon in its place. */
    it("puts the cursor in the library weapon's field for a link to the one it replaced", () => {
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        () => {},
      );
      const saved: ModProject = {
        id: "p1",
        name: "Longer lasers",
        gameName: GAME.name,
        edits: {
          ...EMPTY_EDITS,
          weapons: {
            heavy: {
              key: "heavy",
              source: "gunner_laser",
              def: { Range: 700 },
            },
          },
          equipped: { gunner: { "0": "heavy" } },
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      storage.set(PROJECTS_KEY, JSON.stringify([saved]));
      show(
        { gunner: GUNNER },
        "/workshop/p1?unit=gunner&field=weapondefs.laser.range",
        [{ name: "gunner", fullName: "Gunner" }],
      );
      expect(
        document.getElementById("field-weapondefs.laser.range"),
      ).toBeNull();
      const range = screen.getByLabelText("Range") as HTMLInputElement;
      expect(range.value).toBe("700");
      expect(document.activeElement).toBe(range);

      type(range, "800");
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.weapons
          ?.heavy.changes,
      ).toEqual({ Range: 800 });
    });

    /** A saved project open on the gunner, which the palette needs. */
    const openProject = () => {
      const saved: ModProject = {
        id: "p1",
        name: "Gunners",
        gameName: GAME.name,
        edits: EMPTY_EDITS,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      storage.set(PROJECTS_KEY, JSON.stringify([saved]));
      mockWeaponDefs = { sharedgun: { name: "Shared Gun", range: 450 } };
      show(
        { gunner: { ...GUNNER, health: 900, metalCost: 100 } },
        "/workshop/p1?unit=gunner",
        [{ name: "gunner", fullName: "Gunner" }],
      );
    };
    /** Choose a field in the palette, by what is typed and the row it finds. */
    const jumpTo = (query: string, row: RegExp) => {
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByPlaceholderText(/Jump to a unit/), {
        target: { value: query },
      });
      fireEvent.click(within(dialog).getAllByText(row)[0]);
    };
    const openTab = () =>
      screen.getByRole("tab", { selected: true }).textContent;

    /** Issue #7146. */
    it("puts the cursor in a field the palette found on another tab", async () => {
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        () => {},
      );
      openProject();
      jumpTo("gunner weapondefs.rocket.range", /range/i);
      expect(openTab()).toMatch(/^Weapons/);
      const range = screen.getByLabelText("Range");
      expect(range).toHaveProperty("value", "600");
      expect(document.activeElement).toBe(range);
      // The closing palette gives the focus back a moment later.
      await new Promise((done) => setTimeout(done, 0));
      expect(document.activeElement).toBe(range);

      jumpTo("gunner health", /health/i);
      expect(openTab()).toBe("Fields");
      expect(document.activeElement).toBe(healthBox());

      // An edit elsewhere on the page leaves the cursor where it is.
      const cost = screen.getByLabelText("Metal cost") as HTMLInputElement;
      cost.focus();
      type(cost, "200");
      expect(document.activeElement).toBe(cost);
      jumpTo("gunner health", /health/i);
      expect(document.activeElement).toBe(healthBox());
    });

    it("leaves the cursor alone when the tab is opened by hand after a link", () => {
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        () => {},
      );
      openGunner("&field=weapondefs.rocket.range");
      fireEvent.mouseDown(screen.getByRole("tab", { name: "Fields" }));
      (document.activeElement as HTMLElement | null)?.blur();
      openWeapons();
      expect(document.activeElement).not.toBe(
        document.querySelector("#field-weapondefs\\.rocket\\.range input"),
      );
    });

    /** Issue #7145. */
    it("opens the slot of a shared weapon the palette found", () => {
      const scrolled: string[] = [];
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        function (this: Element) {
          scrolled.push(this.id);
        },
      );
      openProject();
      jumpTo("gunner sharedgun.range", /range/i);
      expect(openTab()).toMatch(/^Weapons/);
      expect(screen.getByText("Weapon 3 mount")).toBeTruthy();
      expect(scrolled).toContain("field-WeaponDefs.sharedgun.range");
    });

    /** The same link followed from the Checks section, which is a page of
     *  its own now (issue #3111), back into the unit editor. */
    it("lands on the unit and the slot a change ledger link on Checks names", async () => {
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
        () => {},
      );
      mockInPlace = {
        workshop_change_ledger: () => ({
          units: [
            {
              unit: "gunner",
              changes: [
                {
                  description: "Field change: weapondefs.rocket.range",
                  fieldPath: "weapondefs.rocket.range",
                  files: ["gamedata/unitdefs_post.lua"],
                  tweakSlot: null,
                  tweakMiss: null,
                  uncompiledReason: null,
                },
              ],
            },
          ],
          notes: [],
        }),
      };
      openGunner();
      openWeapons();
      fireEvent.click(slotButton(2));
      type(screen.getByLabelText("Range") as HTMLInputElement, "650");
      fireEvent.mouseDown(screen.getByRole("tab", { name: "Fields" }));

      fireEvent.click(await findSectionLink(/^Checks/));
      fireEvent.click(
        await screen.findByRole("link", {
          name: "Field change: weapondefs.rocket.range",
        }),
      );

      const id = readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.id;
      expect(location()).toBe(
        `/workshop/${id}?unit=gunner&field=weapondefs.rocket.range`,
      );
      expect(
        screen
          .getByRole("tab", { name: /Weapons/ })
          .getAttribute("aria-selected"),
      ).toBe("true");
      expect(screen.getByText("Weapon 2 mount")).toBeTruthy();
      expect(screen.getByLabelText("Range")).toHaveProperty("value", "650");
    });

    /** Issue #2633's dry run covers weapon fields as it does unit fields. */
    it("asks the in-place route about the slot on screen and marks what it refuses", async () => {
      mockRefusals = {
        "weapondefs.laser.range": "The value is worked out by code.",
      };
      openGunner();
      openWeapons();
      expect(
        await screen.findByText("Read only for edit in place."),
      ).toBeTruthy();
      expect(screen.getByLabelText("Range")).toHaveProperty("disabled", true);
      expect(checkedFields).toContain("weapons.0.onlytargetcategory");
      expect(checkedFields).toContain("weapondefs.laser.range");
      // Nothing is asked about a definition the unit does not carry.
      fireEvent.click(slotButton(3));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(checkedFields.some((f) => f.startsWith("WeaponDefs."))).toBe(
        false,
      );
    });

    it("says so for a unit with no weapons", () => {
      show(
        { armaak: ARMAAK },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armaak`,
      );
      openWeapons();
      expect(screen.getByText("This unit has no weapons.")).toBeTruthy();
    });

    it("says when nothing in the game defines a slot's weapon", () => {
      show();
      openWeapons();
      expect(
        screen.getByText(
          /No weapon definition in this game is called disintegrator/,
        ),
      ).toBeTruthy();
    });

    const project = () => readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0];

    /**
     * Issue #3052. A slot naming a weapon out of the game's shared table gets
     * its own copy in the project's library, equipped into that slot, and
     * the copy's fields are then the ones on screen and editable.
     */
    it("gives a unit its own copy of a shared weapon and edits only the copy", async () => {
      openGunner();
      openWeapons();
      fireEvent.click(slotButton(3));
      fireEvent.click(
        screen.getByRole("button", { name: "Give Gunner its own copy" }),
      );
      const name = (await screen.findByLabelText(
        /^Weapon name/,
      )) as HTMLInputElement;
      expect(name.value).toBe("sharedgun_copy");
      fireEvent.click(screen.getByRole("button", { name: "Copy and equip" }));

      expect(project()?.edits.weapons).toEqual({
        sharedgun_copy: {
          key: "sharedgun_copy",
          source: "sharedgun",
          sourceChecksum: "abc",
          def: { name: "Shared Gun", range: 450 },
        },
      });
      expect(project()?.edits.equipped).toEqual({
        gunner: { "2": "sharedgun_copy" },
      });
      expect(screen.getByText("Library weapon sharedgun_copy")).toBeTruthy();
      expect(slotButton(3).textContent).toContain("sharedgun_copy");

      const range = screen.getByLabelText("Range") as HTMLInputElement;
      expect(range.disabled).toBe(false);
      type(range, "500");
      expect(project()?.edits.weapons?.sharedgun_copy.changes).toEqual({
        range: 500,
      });
      // Nothing was written against the unit itself or the shared weapon.
      expect(project()?.edits.overrides).toEqual({});
      expect(screen.getByText(/Copied value: 450/)).toBeTruthy();

      fireEvent.click(
        screen.getByRole("button", { name: "Put back SHAREDGUN" }),
      );
      expect(project()?.edits.equipped).toEqual({});
      expect(
        screen.getByText("Weapon definition sharedgun, shared"),
      ).toBeTruthy();
      // The weapon stays in the library for another slot to use.
      expect(project()?.edits.weapons).toHaveProperty("sharedgun_copy");
    });

    it("copies a weapon the unit carries with the project's changes, as one undo step", async () => {
      openGunner();
      openWeapons();
      type(screen.getByLabelText("Range") as HTMLInputElement, "450");
      fireEvent.click(
        screen.getByRole("button", { name: "Equip a library weapon" }),
      );
      const name = (await screen.findByLabelText(
        /^Weapon name/,
      )) as HTMLInputElement;
      expect(name.value).toBe("gunner_laser_copy");
      // A name the unit already carries a definition under is refused.
      type(name, "laser");
      expect(
        screen.getByText(/already carries a weapon definition called laser/),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Copy and equip" }),
      ).toHaveProperty("disabled", true);
      type(name, "biglaser");
      fireEvent.click(screen.getByRole("button", { name: "Copy and equip" }));

      const weapon = project()?.edits.weapons?.biglaser;
      expect(weapon?.source).toBe("gunner_laser");
      expect(weapon?.def).toMatchObject({ range: 450, reloadtime: 1 });
      expect(project()?.edits.equipped).toEqual({
        gunner: { "0": "biglaser" },
      });

      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(project()?.edits.weapons).toEqual({});
      expect(project()?.edits.equipped).toEqual({});
      expect(project()?.edits.overrides).toEqual({
        gunner: { "weapondefs.laser.range": 450 },
      });
    });

    /**
     * Issue #3054. A copy carries what the game's post files changed in the
     * weapon it came from, less anything the project had already changed, so
     * the compiler can put the game's own values back.
     */
    it("copies what the game's post files changed along with a weapon", async () => {
      mockBeforePost = {
        units: {
          gunner: {
            values: {
              "weapondefs.laser.cratermult": 1,
              "weapondefs.laser.range": 200,
            },
            added: ["weapons.0.name"],
          },
        },
        weaponDefs: { sharedgun: { values: { range: 300 } } },
      };
      openGunner();
      openWeapons();
      type(screen.getByLabelText("Range") as HTMLInputElement, "450");
      fireEvent.click(
        screen.getByRole("button", { name: "Equip a library weapon" }),
      );
      await screen.findByLabelText(/^Weapon name/);
      fireEvent.click(screen.getByRole("button", { name: "Copy and equip" }));
      expect(project()?.edits.weapons?.gunner_laser_copy.beforePost).toEqual({
        values: { cratermult: 1 },
      });

      fireEvent.click(slotButton(3));
      fireEvent.click(
        screen.getByRole("button", { name: "Give Gunner its own copy" }),
      );
      await screen.findByLabelText(/^Weapon name/);
      fireEvent.click(screen.getByRole("button", { name: "Copy and equip" }));
      expect(project()?.edits.weapons?.sharedgun_copy.beforePost).toEqual({
        values: { range: 300 },
      });
    });

    it("equips a weapon already in the library into another slot", async () => {
      openGunner();
      openWeapons();
      fireEvent.click(slotButton(3));
      fireEvent.click(
        screen.getByRole("button", { name: "Give Gunner its own copy" }),
      );
      await screen.findByLabelText(/^Weapon name/);
      fireEvent.click(screen.getByRole("button", { name: "Copy and equip" }));

      fireEvent.click(slotButton(2));
      fireEvent.click(
        screen.getByRole("button", { name: "Equip a library weapon" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /^sharedgun_copy/ }),
      );
      expect(project()?.edits.equipped).toEqual({
        gunner: { "1": "sharedgun_copy", "2": "sharedgun_copy" },
      });
      expect(
        screen.getByText(/it reaches the 1 other slot that fires it too/),
      ).toBeTruthy();
    });
  });

  /**
   * Issue #3105. Death explosions moved off the Weapons tab onto one of
   * their own, so picking one no longer shares a selection with a weapon
   * slot.
   */
  describe("the death explosions tab", () => {
    // Radix picks a tab on mouse down rather than on click.
    const openExplosions = () =>
      fireEvent.mouseDown(screen.getByRole("tab", { name: /Explosions/ }));
    const project = () => readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0];
    /**
     * The heading splits the identifier it names into its own `<span>`
     * (issue #3105), so its own text content is no longer one run
     * `getByText`'s default matcher can see (that only reads a node's direct
     * text-node children). A function matcher reads the whole heading.
     */
    const heading = (text: string) => (_: string, element: Element | null) =>
      element?.tagName === "H3" && element.textContent === text;

    /**
     * Issue #2642. A death explosion is a named weapon out of the game's
     * shared table. Its effect is on screen and editable, and the first edit
     * copies it into the library and makes the copy this unit's, as one undo
     * step, so the other unit that dies with it keeps the game's.
     */
    it("edits a death explosion by giving the unit its own copy of it", () => {
      mockWeaponDefs = {
        big_unitex: {
          areaofeffect: 64,
          impulsefactor: 0.123,
          damage: { default: 25 },
        },
      };
      show(
        {
          blaster: { humanName: "Blaster", explodeas: "BIG_UNITEX" },
          other: { explodeas: "big_unitex", selfdestructas: "big_unitex" },
        },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=blaster`,
        [{ name: "blaster", fullName: "Blaster" }],
      );
      openExplosions();
      // No tab param and no slots, so the first death explosion is on screen.
      expect(
        screen.getByText(heading("Death explosion: BIG_UNITEX")),
      ).toBeTruthy();
      expect(
        screen.getByText(
          "Shared with 1 other unit. Editing makes a copy for Blaster.",
        ),
      ).toBeTruthy();
      expect(screen.getByLabelText("Splash diameter")).toHaveProperty(
        "value",
        "64",
      );
      // Unset, so it shows what the engine falls back on: the default damage.
      expect(screen.getByLabelText("Camera shake strength")).toHaveProperty(
        "value",
        "25",
      );

      type(screen.getByLabelText("Splash diameter") as HTMLInputElement, "200");
      expect(project()?.edits.weapons).toEqual({
        big_unitex_copy: {
          key: "big_unitex_copy",
          source: "big_unitex",
          sourceChecksum: "abc",
          def: mockWeaponDefs.big_unitex,
          changes: { areaofeffect: 200 },
        },
      });
      expect(project()?.edits.equipped).toEqual({
        blaster: { explodeas: "big_unitex_copy" },
      });
      expect(project()?.edits.overrides).toEqual({});
      expect(
        screen.getByText(
          heading("Death explosion: library weapon big_unitex_copy"),
        ),
      ).toBeTruthy();
      expect(screen.getByText(/Copied value: 64/)).toBeTruthy();

      // It sets no self-destruct explosion, so that one follows.
      fireEvent.click(
        screen.getByRole("radio", { name: "Self-destruct explosion" }),
      );
      expect(
        screen.getByText(/sets no selfDestructAs, so the engine uses/),
      ).toBeTruthy();
      expect(screen.queryByLabelText("Splash diameter")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(project()?.edits.weapons).toEqual({});
      expect(project()?.edits.equipped).toEqual({});
    });

    /**
     * Issue #3097, and #3105's move of the tab derivation's `explosion`
     * fallback onto the Explosions tab rather than Weapons. Clicking Fields
     * cleared the `tab` URL parameter, but the `explosion` parameter stayed,
     * and the old derivation read a death explosion as reason to reopen the
     * weapons tab whenever `tab` was absent. Clicking Fields must win over
     * that, and clicking back to Explosions must restore the one that was
     * open rather than resetting to the first.
     */
    it("switches to Fields when a death explosion is open, and back restores it", () => {
      mockWeaponDefs = {
        big_unitex: {
          areaofeffect: 64,
          impulsefactor: 0.123,
          damage: { default: 25 },
        },
      };
      show(
        {
          blaster: { humanName: "Blaster", explodeas: "BIG_UNITEX" },
          other: { explodeas: "big_unitex", selfdestructas: "big_unitex" },
        },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=blaster`,
        [{ name: "blaster", fullName: "Blaster" }],
      );
      openExplosions();
      expect(
        screen.getByText(heading("Death explosion: BIG_UNITEX")),
      ).toBeTruthy();
      // Picking a death explosion by name puts it in the URL (`?explosion=`),
      // same as the self-destruct explosion here. That is issue #3097's
      // actual trigger. The first explosion opens on arrival with nothing in
      // the URL, and never reproduced the bug.
      fireEvent.click(
        screen.getByRole("radio", { name: "Self-destruct explosion" }),
      );
      expect(
        screen.getByText(/sets no selfDestructAs, so the engine uses/),
      ).toBeTruthy();

      fireEvent.mouseDown(screen.getByRole("tab", { name: "Fields" }));
      expect(screen.getByLabelText("Name")).toHaveProperty("value", "Blaster");
      expect(
        screen.queryByText(heading("Death explosion: BIG_UNITEX")),
      ).toBeNull();
      expect(screen.queryByLabelText("Splash diameter")).toBeNull();
      expect(
        screen
          .getByRole("tab", { name: "Fields" })
          .getAttribute("aria-selected"),
      ).toBe("true");

      // Back on Explosions, the self-destruct explosion is still the one
      // open, not the first one again.
      openExplosions();
      expect(
        screen.getByText(/sets no selfDestructAs, so the engine uses/),
      ).toBeTruthy();
      expect(
        screen.queryByText(heading("Death explosion: BIG_UNITEX")),
      ).toBeNull();
    });

    /**
     * The `explosion` URL parameter survives a switch to Weapons on purpose,
     * so coming back to Explosions restores it (the test above). But the
     * page's own `weaponView` used to be driven by that same lingering
     * parameter rather than by which tab was open, so a unit with both a
     * weapon and a death explosion showed the explosion's fields under the
     * weapon slot picker the moment the URL still named one.
     */
    it("shows the weapon's own fields on Weapons, not a death explosion left open in the URL", () => {
      mockWeaponDefs = {
        big_unitex: {
          areaofeffect: 64,
          impulsefactor: 0.123,
          damage: { default: 25 },
        },
      };
      show(
        {
          blaster: {
            humanName: "Blaster",
            explodeas: "BIG_UNITEX",
            selfdestructas: "BIG_UNITEX",
            weapons: [{ name: "disintegrator" }],
          },
          other: { explodeas: "big_unitex", selfdestructas: "big_unitex" },
        },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=blaster`,
        [{ name: "blaster", fullName: "Blaster" }],
      );
      openExplosions();
      // Picking a mount by name is what puts `explosion=` in the URL (the
      // first one opens on arrival with nothing there yet, same as the test
      // above), and that is what the old code kept reading regardless of
      // which tab was open.
      fireEvent.click(
        screen.getByRole("radio", { name: "Self-destruct explosion" }),
      );
      expect(screen.queryByLabelText("Splash diameter")).toBeTruthy();

      fireEvent.mouseDown(screen.getByRole("tab", { name: /Weapons/ }));
      expect(
        screen.queryByText(heading("Death explosion: BIG_UNITEX")),
      ).toBeNull();
      expect(screen.getByRole("radio", { name: /^Weapon 1,/ })).toBeTruthy();
      expect(screen.queryByLabelText("Splash diameter")).toBeNull();
    });
  });

  /**
   * Issue #2640. The weapon library is reached from the project page itself,
   * and holds a weapon copied out of the game before any unit fires it.
   */
  describe("the Weapons section", () => {
    it("copies a game weapon into the library and edits it there", async () => {
      mockWeaponDefs = {
        sharedgun: { name: "Shared Gun", range: 450 },
        other_cannon: { name: "Cannon", range: 700 },
      };
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom`,
      );
      fireEvent.click(sectionLink("Weapons"));
      expect(location()).toBe(
        `/workshop/new/weapons?${new URLSearchParams({ game: GAME.name })}`,
      );
      const search = await screen.findByLabelText(/^Find a weapon/);
      fireEvent.change(search, { target: { value: "cannon" } });
      const list = screen.getByRole("list", { name: "Weapons in the game" });
      expect(within(list).queryByText("sharedgun")).toBeNull();
      fireEvent.click(within(list).getByText("other_cannon"));
      expect(
        (screen.getByLabelText(/Name for the copy/) as HTMLInputElement).value,
      ).toBe("other_cannon_copy");
      fireEvent.click(screen.getByRole("button", { name: "Add to library" }));

      const saved = readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0];
      expect(saved?.edits.weapons?.other_cannon_copy).toMatchObject({
        source: "other_cannon",
        def: { name: "Cannon", range: 700 },
      });
      expect(screen.getByText("Not equipped anywhere.")).toBeTruthy();

      type(screen.getByLabelText("Range") as HTMLInputElement, "800");
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.weapons
          ?.other_cannon_copy.changes,
      ).toEqual({ range: 800 });

      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      await screen.findByText(/It goes out of the library/);
      const confirm = screen.getAllByRole("button", { name: "Delete" });
      fireEvent.click(confirm[confirm.length - 1]);
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.weapons,
      ).toEqual({});
    });
  });

  /**
   * Issue #3111. A project's sections are pages, each one click from the
   * section bar and each at its own URL, in place of the drawers the header
   * used to open over the unit editor.
   */
  describe("project sections", () => {
    const saved = () => readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0];

    it("offers no Package section until there is a project to package", () => {
      show();
      expect(() => sectionLink("Package")).toThrow();
      type(healthBox(), "5000");
      expect(sectionLink("Package")).toBeTruthy();
    });

    it("reaches each section in one click, at its own URL, and comes back to the unit", () => {
      show();
      type(healthBox(), "5000");
      const id = saved()?.id;

      const visits: [string | RegExp, string, () => unknown][] = [
        ["Weapons", "weapons", () => screen.getByLabelText(/^Find a weapon/)],
        [
          "Collections",
          "collections",
          () => screen.getByText("New collection"),
        ],
        [/^Checks/, "checks", () => screen.getByText("Game definitions")],
        [
          "Package",
          "package",
          () => screen.getByRole("heading", { name: "Generated Lua" }),
        ],
      ];
      for (const [name, path, landed] of visits) {
        fireEvent.click(sectionLink(name));
        expect(location()).toBe(`/workshop/${id}/${path}`);
        expect(landed()).toBeTruthy();
        expect(sectionLink(name).getAttribute("aria-current")).toBe("page");
        // The unit editor is not drawn under a section, as it was under a
        // drawer.
        expect(screen.queryByLabelText("Health")).toBeNull();
      }

      fireEvent.click(sectionLink("Units"));
      expect(location()).toBe(`/workshop/${id}?unit=armcom`);
      expect(healthBox().value).toBe("5000");
    });

    // Issue #3162: overflow-y-auto on this wrapper computes the other axis
    // as auto too, so a focus ring drawn outside a child's own box (the New
    // collection Name input, in this case) was clipped at the left edge.
    it("gives the section body left padding to match its right, so a focus ring is not clipped", () => {
      show();
      type(healthBox(), "5000");
      fireEvent.click(sectionLink("Collections"));
      const sectionBody = screen
        .getByText("New collection")
        .closest(".lg\\:overflow-y-auto");
      expect(sectionBody?.className).toContain("lg:pl-1");
      expect(sectionBody?.className).toContain("lg:pr-1");
    });

    it("keeps the section when the first edit made there starts the project", () => {
      mockWeaponDefs = { other_cannon: { name: "Cannon", range: 700 } };
      show();
      fireEvent.click(sectionLink("Weapons"));
      fireEvent.click(screen.getByText("other_cannon"));
      fireEvent.click(screen.getByRole("button", { name: "Add to library" }));

      expect(location()).toBe(`/workshop/${saved()?.id}/weapons`);
      fireEvent.click(sectionLink("Units"));
      expect(location()).toBe(`/workshop/${saved()?.id}?unit=armcom`);
    });

    it("keeps undo in the header on every section", () => {
      show();
      type(healthBox(), "5000");
      fireEvent.click(sectionLink("Collections"));
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(saved()?.edits.overrides).toEqual({});
    });
  });

  /**
   * The project's Changes section (issue #3112): every changed field,
   * grouped by unit, with the game's own value and the project's beside it,
   * so "what have I changed" does not mean opening one unit's fields at a
   * time to compare. Reads the same change ledger the Checks page traces
   * delivery from (`changeLedger.ts`, issue #2653), and `changeLedger.test.ts`
   * plus `ledger.rs`'s own Rust tests own whether a trace is right. This is
   * about what a person reading this page sees and can do from it.
   */
  /**
   * A change that follows the game (issue #3174), opened against a game whose
   * value has moved since the project last worked it out.
   */
  describe("a change that follows the game", () => {
    const project = {
      id: "3c1d8f2a-0000-4000-8000-0000000031f4",
      name: "Tougher commanders",
      gameName: GAME.name,
      authoredChecksum: "abc",
      edits: {
        overrides: { armcom: { health: 2300 } },
        clones: {},
        menus: {},
        text: {},
        disabled: [],
        relative: {
          armcom: {
            health: {
              factor: 1.15,
              offset: 0,
              rounding: { kind: "integer" },
              base: 2000,
            },
          },
        },
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const stored = () => readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0];

    it("shows the new number and its rule, lists it in checks, and undoes in one step", async () => {
      resetFollowGameSession();
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      show({ armcom: ARMCOM }, `/workshop/${project.id}?unit=armcom`);

      expect(healthBox().value).toBe("3450");
      expect(
        screen.getByText("Follows the game: +15% of 3000 = 3450"),
      ).toBeTruthy();
      expect(stored()?.edits.relative?.armcom?.health?.base).toBe(3000);

      fireEvent.click(sectionLink(/^Checks/));
      expect(
        await screen.findByText(
          "armcom health follows the game: game 2000 to 3000, project 2300 to 3450.",
        ),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(stored()?.edits.overrides).toEqual({ armcom: { health: 2300 } });
      expect(stored()?.edits.relative?.armcom?.health?.base).toBe(2000);
    });

    it("becomes a fixed number when one is typed in, and reset clears both", () => {
      resetFollowGameSession();
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      show({ armcom: ARMCOM }, `/workshop/${project.id}?unit=armcom`);

      type(healthBox(), "4000");
      expect(stored()?.edits.overrides).toEqual({ armcom: { health: 4000 } });
      expect(stored()?.edits.relative ?? {}).toEqual({});
      expect(screen.queryByText(/Follows the game/)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(stored()?.edits.relative?.armcom?.health).toBeDefined();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Reset Health to the inherited value",
        }),
      );
      expect(stored()?.edits.overrides).toEqual({});
      expect(stored()?.edits.relative ?? {}).toEqual({});
    });

    it("turns a fixed number into a rule through the field row toggle, and back (issue #3175)", () => {
      resetFollowGameSession();
      const fixedProject = {
        ...project,
        id: "3c1d8f2a-0000-4000-8000-0000000031f5",
        edits: {
          overrides: { armcom: { health: 3450 } },
          clones: {},
          menus: {},
          text: {},
          disabled: [],
        },
      };
      storage.set(PROJECTS_KEY, JSON.stringify([fixedProject]));
      show({ armcom: ARMCOM }, `/workshop/${fixedProject.id}?unit=armcom`);

      fireEvent.click(
        screen.getByRole("button", { name: "Make Health follow the game" }),
      );
      expect(stored()?.edits.relative?.armcom?.health).toEqual({
        factor: 3450 / 3000,
        offset: 0,
        rounding: { kind: "none" },
        base: 3000,
      });
      expect(healthBox().value).toBe("3450");

      fireEvent.click(
        screen.getByRole("button", { name: "Make Health a fixed number" }),
      );
      expect(stored()?.edits.relative ?? {}).toEqual({});
      expect(stored()?.edits.overrides).toEqual({ armcom: { health: 3450 } });
    });

    it("counts a rule whose result equals the game's value, and the unit's reset clears it (issue #3180)", () => {
      resetFollowGameSession();
      const equalProject = {
        ...project,
        id: "3c1d8f2a-0000-4000-8000-0000000031f6",
        edits: {
          overrides: {},
          clones: {},
          menus: {},
          text: {},
          disabled: [],
          relative: {
            armcom: {
              health: {
                factor: 1,
                offset: 0,
                rounding: { kind: "integer" },
                base: 3000,
              },
            },
          },
        },
      };
      storage.set(PROJECTS_KEY, JSON.stringify([equalProject]));
      show({ armcom: ARMCOM }, `/workshop/${equalProject.id}?unit=armcom`);

      fireEvent.click(screen.getByText(/Reset 1 change/));
      expect(stored()?.edits.relative ?? {}).toEqual({});
      expect(stored()?.edits.overrides ?? {}).toEqual({});
    });
  });

  describe("the Changes section", () => {
    const withOverrides = (
      overrides: Record<string, Record<string, unknown>>,
    ) => ({
      id: "3c1d8f2a-0000-4000-8000-000000000001",
      name: "Faster commanders",
      gameName: GAME.name,
      authoredChecksum: "abc",
      edits: { overrides, clones: {}, menus: {}, text: {}, disabled: [] },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    it("is where a project with edits opens", () => {
      const project = withOverrides({ armcom: { health: 5000 } });
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      show({ armcom: ARMCOM }, `/workshop/${project.id}`);
      expect(location()).toBe(`/workshop/${project.id}/changes`);
      expect(sectionLink(/^Changes/).getAttribute("aria-current")).toBe("page");
    });

    it("still opens Units for a deep link, even with edits already made", () => {
      const project = withOverrides({ armcom: { health: 5000 } });
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      show({ armcom: ARMCOM }, `/workshop/${project.id}?unit=armcom`);
      expect(location()).toBe(`/workshop/${project.id}?unit=armcom`);
      expect(healthBox().value).toBe("5000");
    });

    it("opens on Units for a project with no edits", () => {
      const project = withOverrides({});
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      show({ armcom: ARMCOM }, `/workshop/${project.id}`);
      expect(location()).toBe(`/workshop/${project.id}`);
      expect(sectionLink("Units").getAttribute("aria-current")).toBe("page");
    });

    it("shows a changed field's game and project values, links to it, and reverts through the normal edit path", async () => {
      const project = withOverrides({ armcom: { health: 5000 } });
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      mockChangeLedgerResponse = {
        units: [
          {
            unit: "armcom",
            changes: [
              {
                description: "Field change: health",
                fieldPath: "health",
                files: ["gamedata/unitdefs_post.lua"],
                tweakSlot: null,
                tweakMiss: null,
                uncompiledReason: null,
              },
            ],
          },
        ],
        notes: [],
      };
      show({ armcom: ARMCOM }, `/workshop/${project.id}?unit=armcom`);
      fireEvent.click(sectionLink(/^Changes/));

      const link = await screen.findByRole("link", { name: "health" });
      expect(link.getAttribute("href")).toBe(
        `/workshop/${project.id}?unit=armcom&field=health`,
      );
      expect(screen.getByText("Game: 3000")).toBeTruthy();
      expect(screen.getByText("Project: 5000")).toBeTruthy();
      // Issue #3163: the same "edited" marker the field and text rows use,
      // in place of the change ledger's own rounded left accent bar.
      expect(screen.getByText("edited")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /^Revert health/ }));
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.overrides,
      ).toEqual({});

      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(
        readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0]?.edits.overrides,
      ).toEqual({ armcom: { health: 5000 } });
    });

    it("shows an added unit as one added line rather than a row per field", async () => {
      const project = {
        id: "3c1d8f2a-0000-4000-8000-000000000002",
        name: "New commander",
        gameName: GAME.name,
        authoredChecksum: "abc",
        edits: {
          overrides: {},
          clones: {
            armcom2: {
              key: "armcom2",
              source: "armcom",
              replacesGameUnit: false,
              def: { ...structuredClone(ARMCOM), health: 4000 },
            },
          },
          menus: {},
          text: {},
          disabled: [],
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      // A clone's own overrides trace to a "Field change" entry too, the same
      // as any other unit's, which this page must fold into the one "added"
      // line rather than show as a field row. The whole unit is new, so
      // there is no game value for `health` to compare against.
      mockChangeLedgerResponse = {
        units: [
          {
            unit: "armcom2",
            changes: [
              {
                description: "Added as a new unit",
                fieldPath: null,
                files: ["units/armcom2.lua"],
                tweakSlot: null,
                tweakMiss: null,
                uncompiledReason: null,
              },
              {
                description: "Field change: health",
                fieldPath: "health",
                files: ["units/armcom2.lua"],
                tweakSlot: null,
                tweakMiss: null,
                uncompiledReason: null,
              },
            ],
          },
        ],
        notes: [],
      };
      show({ armcom: ARMCOM }, `/workshop/${project.id}?unit=armcom`);
      fireEvent.click(sectionLink(/^Changes/));

      await screen.findByText("Added as a new unit");
      expect(screen.queryByRole("link", { name: "health" })).toBeNull();
    });

    it("narrows the list with the search box and the faction filter", async () => {
      mockSides = [
        { name: "Arm", startUnit: "armcom" },
        { name: "Core", startUnit: "corcom" },
      ];
      const units = {
        armcom: ARMCOM,
        corcom: { name: "corcom", humanName: "Core Commander", health: 2000 },
      };
      const dataset = [
        { name: "armcom", fullName: "Commander" },
        { name: "corcom", fullName: "Core Commander" },
      ];
      const project = withOverrides({
        armcom: { health: 5000 },
        corcom: { health: 2500 },
      });
      storage.set(PROJECTS_KEY, JSON.stringify([project]));
      mockChangeLedgerResponse = {
        units: [
          {
            unit: "armcom",
            changes: [
              {
                description: "Field change: health",
                fieldPath: "health",
                files: [],
                tweakSlot: null,
                tweakMiss: null,
                uncompiledReason: null,
              },
            ],
          },
          {
            unit: "corcom",
            changes: [
              {
                description: "Field change: health",
                fieldPath: "health",
                files: [],
                tweakSlot: null,
                tweakMiss: null,
                uncompiledReason: null,
              },
            ],
          },
        ],
        notes: [],
      };
      show(units, `/workshop/${project.id}?unit=armcom`, dataset);
      fireEvent.click(sectionLink(/^Changes/));
      await screen.findByText("armcom");
      expect(screen.getByText("corcom")).toBeTruthy();

      fireEvent.change(screen.getByLabelText("Search changed units"), {
        target: { value: "core" },
      });
      expect(screen.queryByText("armcom")).toBeNull();
      expect(screen.getByText("corcom")).toBeTruthy();

      fireEvent.change(screen.getByLabelText("Search changed units"), {
        target: { value: "" },
      });
      fireEvent.change(screen.getByLabelText("Filter changes by faction"), {
        target: { value: "Arm" },
      });
      expect(screen.getByText("armcom")).toBeTruthy();
      expect(screen.queryByText("corcom")).toBeNull();
    });
  });

  describe("saving and undoing", () => {
    const units = { armcom: ARMCOM, armlab: ARMLAB };
    const dataset = [
      { name: "armcom", fullName: "Commander" },
      { name: "armlab", fullName: "Bot Lab" },
    ];
    const openAt = (unit: string, checksum = "abc") =>
      show(
        units,
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=${unit}`,
        dataset,
        [],
        {},
        checksum,
      );

    /** A row in the unit browser, found by the internal name it shows. */
    const browserRow = (key: string) =>
      screen
        .getAllByRole("button")
        .find(
          (b) => b.querySelector("span.font-mono")?.textContent === key,
        ) as HTMLElement;

    /**
     * The rule #2696 kept: someone who followed "Edit in Unit tweaks" from a
     * unit's page has chosen a unit and not a project, so looking at it leaves
     * nothing behind and the first edit is what starts the project.
     */
    it("starts a project on the first edit and says which one", () => {
      openAt("armcom");
      expect(saved()).toEqual([]);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Unit tweaks",
      );

      type(healthBox(), "5000");

      expect(saved()).toHaveLength(1);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        `${GAME.name} tweaks`,
      );
    });

    /** And the URL becomes the project's own, so reloading or sharing the page
     *  lands back in what was started rather than starting a second one. */
    it("moves the page onto the project it started", () => {
      openAt("armcom");
      type(healthBox(), "5000");
      cleanup();

      openSaved(GAME.name, units);
      expect(healthBox().value).toBe("5000");
      expect(screen.getByText("1 change")).toBeTruthy();
    });

    it("still has the edits after the page is closed and reopened", () => {
      openAt("armcom");
      type(healthBox(), "5000");
      fireEvent.click(screen.getByLabelText("Disable Commander"));
      cleanup();

      // The same storage, a brand new page: what reopening the app and picking
      // the project off the list does.
      openSaved(GAME.name, units);
      expect(healthBox().value).toBe("5000");
      expect(screen.getByText("1 change, 1 unit disabled")).toBeTruthy();
      expect(screen.getByLabelText("Disable Commander")).toHaveProperty(
        "dataset.state",
        "checked",
      );
    });

    it("undoes and redoes the last change", () => {
      openAt("armcom");
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", true);

      type(healthBox(), "5000");
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", false);

      fireEvent.click(screen.getByLabelText("Undo"));
      expect(healthBox().value).toBe("3000");
      expect(screen.queryByText(/^\d+ changes?$/)).toBeNull();

      fireEvent.click(screen.getByLabelText("Redo"));
      expect(healthBox().value).toBe("5000");
      expect(screen.getByText("1 change")).toBeTruthy();
    });

    it("walks back through several changes, in order", () => {
      openAt("armcom");
      type(healthBox(), "5000");
      fireEvent.click(screen.getByLabelText("Disable Commander"));
      expect(screen.getByText("1 change, 1 unit disabled")).toBeTruthy();

      fireEvent.click(screen.getByLabelText("Undo"));
      expect(screen.getByText("1 change")).toBeTruthy();
      expect(healthBox().value).toBe("5000");

      fireEvent.click(screen.getByLabelText("Undo"));
      expect(screen.queryByText(/^\d+ changes?/)).toBeNull();
      expect(healthBox().value).toBe("3000");
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", true);
    });

    /** One press, whatever it took to make the change. Four stores are cleared
     *  when a copy is deleted, and all four have to come back together. */
    it("brings a deleted copy back with its own edits", async () => {
      openAt("armcom");
      fireEvent.click(screen.getByRole("button", { name: /Copy unit/ }));
      fireEvent.change(await screen.findByLabelText(/Internal name/), {
        target: { value: "armcom2" },
      });
      fireEvent.change(screen.getByLabelText(/Name in game/), {
        target: { value: "Commander II" },
      });
      fireEvent.click(screen.getByRole("button", { name: /^Add unit/ }));
      await waitFor(() =>
        expect(screen.queryByLabelText(/Internal name/)).toBeNull(),
      );
      type(healthBox(), "9000");
      fireEvent.click(screen.getByLabelText("Disable Commander II"));
      expect(screen.getByText("1 change, 1 unit added, 1 unit disabled"));

      fireEvent.click(screen.getByRole("button", { name: /^Delete/ }));
      const confirm = await waitFor(() => {
        const [, inPopover] = screen.getAllByRole("button", {
          name: /^Delete$/,
        });
        if (!inPopover) throw new Error("no delete confirmation");
        return inPopover;
      });
      fireEvent.click(confirm);
      await waitFor(() => expect(screen.queryByText(/unit added/)).toBeNull());

      fireEvent.click(screen.getByLabelText("Undo"));
      expect(
        screen.getByText("1 change, 1 unit added, 1 unit disabled"),
      ).toBeTruthy();
      fireEvent.click(browserRow("armcom2"));
      expect(healthBox().value).toBe("9000");
      expect(screen.getByLabelText("Disable Commander II")).toHaveProperty(
        "dataset.state",
        "checked",
      );
    });

    /**
     * Issue #2664 again, from the project's side: a game's project is its own
     * and so is its history. Since #2696 the history has to survive the editor
     * being unmounted for that to hold, which is why the stacks live in the
     * module rather than in the page (`history.ts`).
     */
    it("keeps two games' projects and undo stacks apart", () => {
      openNew(GAME.name, units);
      type(healthBox(), "5000");
      cleanup();

      openNew(GAME_2.name, units);
      expect(healthBox().value).toBe("3000");
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", true);
      type(healthBox(), "1234");
      fireEvent.click(screen.getByLabelText("Undo"));
      expect(healthBox().value).toBe("3000");
      cleanup();

      openSaved(GAME.name, units);
      // The first game's edit is untouched by anything done in the second, and
      // its own undo step is still there.
      expect(healthBox().value).toBe("5000");
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", false);
    });

    /**
     * The checksum a project records is a fact about what it was written
     * against, and issue #1281 is what to do with it. Reopening the project
     * against a moved game runs the comparison in `compatibility.ts` over the
     * definitions the page has already read, so the page has something to say
     * or says nothing at all.
     *
     * `reopen` is the same project, opened by its own id, against whatever the
     * game looks like now.
     */
    const reopen = (
      now: Record<string, Record<string, unknown>>,
      checksum: string,
    ) => {
      const project = saved().find((p) => p.gameName === GAME.name);
      return show(
        now,
        `/workshop/${project?.id}?unit=armcom`,
        dataset,
        [],
        {},
        checksum,
      );
    };

    it("stays quiet when the game moved and every edit still fits", () => {
      openAt("armcom");
      type(healthBox(), "5000");
      cleanup();

      reopen(units, "moved on");
      // This used to warn on any checksum change at all, which after a routine
      // game update is a banner that never goes away and never says anything.
      expect(screen.queryByText(/no longer fit/)).toBeNull();
      expect(healthBox().value).toBe("5000");
    });

    it("says how many edits no longer fit when the game drops a unit", async () => {
      openAt("armcom");
      type(healthBox(), "5000");
      cleanup();

      reopen({ armlab: ARMLAB }, "moved on");
      expect(
        screen.getByText(`One edit no longer fits ${GAME.name}`),
      ).toBeTruthy();
      // And the verdict on Checks counts it, so the tick cannot claim a
      // project whose edits land on nothing is clean.
      expect(await findSectionLink("Checks, 1 blocker found")).toBeTruthy();
    });

    it("keeps the banner sentence and its Checks link in one paragraph", () => {
      openAt("armcom");
      type(healthBox(), "5000");
      cleanup();

      reopen({ armlab: ARMLAB }, "moved on");
      const description = document.querySelector(
        '[data-slot="alert-description"]',
      ) as HTMLElement;
      const link = description.querySelector("a") as HTMLElement;
      // The description is a grid, so loose text and a link would each be a
      // row of their own.
      expect(link.textContent).toBe("Checks");
      expect(link.parentElement?.tagName).toBe("P");
      expect(link.parentElement?.parentElement).toBe(description);
      expect(link.parentElement?.textContent).toContain("has been updated");
    });

    /**
     * Issue #2965. What the Projects page leaves behind for a hub import made
     * against an older build: the author's checksum, and the build installed
     * here. Opening it has to say which edits no longer apply on the page
     * itself, so nobody has to know to open Checks.
     */
    it("names the edits that no longer fit in the banner, as for a hub import from an older build", () => {
      const imported = {
        id: "9a1c5e2b-0000-4000-8000-000000000000",
        name: "Borrowed tanks",
        gameName: GAME.name,
        authoredChecksum: "author",
        edits: {
          overrides: { armcom: { maxdamage: 5000 } },
          clones: {},
          menus: {},
          text: {},
          disabled: [],
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      storage.set(PROJECTS_KEY, JSON.stringify([imported]));

      show(
        { armlab: ARMLAB },
        `/workshop/${imported.id}?unit=armlab`,
        dataset,
        [],
        {},
        "moved on",
      );

      expect(
        screen.getByText(`One edit no longer fits ${GAME.name}`),
      ).toBeTruthy();
      expect(
        screen.getByText(
          `${GAME.name} has no unit called armcom any more, so 1 change here changes nothing.`,
        ),
      ).toBeTruthy();
    });

    it("takes a dead reference out as one undoable step", async () => {
      openAt("armcom");
      type(healthBox(), "5000");
      cleanup();

      reopen({ armlab: ARMLAB }, "moved on");
      fireEvent.click(await findSectionLink("Checks, 1 blocker found"));
      expect(screen.getByText("Loses 1 field you set on armcom")).toBeTruthy();
      fireEvent.click(
        screen.getByRole("button", { name: "Remove these changes" }),
      );
      expect(screen.queryByText(/no longer fit/)).toBeNull();
      // One press of undo puts the edit back, the same as any other change on
      // this page. Nothing a fix does is one way.
      fireEvent.click(screen.getByLabelText("Undo"));
      expect(
        screen.getByText(`One edit no longer fits ${GAME.name}`),
      ).toBeTruthy();
    });

    /**
     * A project started from the list names a game nobody had read, so it has
     * no checksum to compare against. The first open that can read the game
     * fills it in rather than leaving #1281 with nothing to work from.
     */
    it("records what the game checksummed to for a project started without one", () => {
      const project = {
        id: "2f0f5a2e-0000-4000-8000-000000000000",
        name: "Started from the list",
        gameName: GAME.name,
        edits: { overrides: {}, clones: {}, menus: {}, text: {}, disabled: [] },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      storage.set(PROJECTS_KEY, JSON.stringify([project]));

      show(units, `/workshop/${project.id}?unit=armcom`, dataset);

      expect(saved()[0]).toHaveProperty("authoredChecksum", "abc");
      // Not an edit to the project, so it does not restamp when it changed.
      expect(saved()[0]).toHaveProperty("updatedAt", project.updatedAt);
      expect(screen.queryByText(/has changed since/)).toBeNull();
    });
  });

  /**
   * Renaming from inside the editor (issue #2711). Until this the only way was
   * to go back to the list and find the card, which is the wrong way round: you
   * find out a name is wrong while you are working under it.
   *
   * What is worth proving is that it reaches the store rather than only the
   * heading, because the list and the breadcrumb read the store and a rename
   * that only redrew this page would look right and be lost.
   */
  describe("renaming the open project", () => {
    const units = { armcom: ARMCOM };

    /** Open the drawer from the header, which is the only way in. */
    const openRename = () =>
      fireEvent.click(screen.getByRole("button", { name: /Rename/ }));

    it("offers nothing to rename before the first edit has started one", () => {
      openNew(GAME.name, units);
      expect(screen.queryByRole("button", { name: /Rename/ })).toBeNull();
    });

    it("writes the new name to the heading and to the store", async () => {
      openNew(GAME.name, units);
      type(healthBox(), "5000");
      expect(saved()[0].name).toBe(`${GAME.name} tweaks`);

      openRename();
      fireEvent.change(await screen.findByLabelText("Project name"), {
        target: { value: "Slower tanks" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(saved()[0].name).toBe("Slower tanks");
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Slower tanks",
      );
    });

    it("changes what the project says it is for at the same time", async () => {
      openNew(GAME.name, units);
      type(healthBox(), "5000");

      openRename();
      fireEvent.change(
        await screen.findByLabelText("What the project is for"),
        {
          target: { value: "Everything on tracks costs more." },
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(saved()[0]).toMatchObject({
        name: `${GAME.name} tweaks`,
        description: "Everything on tracks costs more.",
      });
    });

    /** The game is the one thing a rename may not touch: every edit in the
     *  project is a patch against this game's own units (issue #2664). */
    it("shows the game it is against and does not offer to change it", async () => {
      openNew(GAME.name, units);
      type(healthBox(), "5000");

      openRename();
      // Scoped to the drawer's own "Game" field, since the shortened header
      // description (issue #3102) now also names the game on its own.
      const gameField = (await screen.findByText("Game")).closest(
        "label",
      ) as HTMLElement;
      expect(within(gameField).getByText(GAME.name)).toBeTruthy();
      expect(screen.queryByLabelText("Game for the new project")).toBeNull();
    });

    /**
     * The crumb above the heading is the project's name too, and it comes from
     * the store rather than from this page. This page used to re-navigate to the
     * URL it was already on to force the frame's top bar to read the name again
     * (issue #2739). picoframe 0.9.1 re-resolves a crumb when the store is
     * written, so the rename writes and stops there.
     */
    it("stays on the url it is on, leaving the crumb to the frame", async () => {
      openNew(GAME.name, units);
      type(healthBox(), "5000");
      const before = screen.getByTestId("location-key").textContent;

      openRename();
      fireEvent.change(await screen.findByLabelText("Project name"), {
        target: { value: "Slower tanks" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(screen.getByTestId("location-key").textContent).toBe(before);
    });

    /** Renaming is not an edit, so it costs no undo step and does not change
     *  what the header says is in the project. */
    it("leaves the edits and the undo stack alone", async () => {
      openNew(GAME.name, units);
      type(healthBox(), "5000");

      openRename();
      fireEvent.change(await screen.findByLabelText("Project name"), {
        target: { value: "Slower tanks" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(screen.getByText("1 change")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(healthBox().value).toBe("3000");
      expect(saved()[0].name).toBe("Slower tanks");
    });
  });

  /** Named, described snapshots of the whole project, restorable in one
   *  action, and autosaved on a timer (issue #2657). */
  describe("checkpoints", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** An icon button beside undo and redo (issue #3100), not a labelled one,
     *  so its accessible name and its badge count are the only way to tell
     *  there is anything saved. */
    it("names itself Checkpoints with no count until one is saved, then carries the count", async () => {
      openNew(GAME.name);
      type(healthBox(), "5000");

      const button = screen.getByRole("button", { name: "Checkpoints" });
      expect(within(button).queryByText("1")).toBeNull();

      fireEvent.click(button);
      fireEvent.change(
        await screen.findByPlaceholderText("Before the health rebalance"),
        { target: { value: "Health at 5000" } },
      );
      fireEvent.click(screen.getByRole("button", { name: /Save checkpoint/ }));

      // Close the drawer: while it is open, Radix marks the rest of the page
      // aria-hidden, which would hide the header button from this query too.
      fireEvent.keyDown(document.body, { key: "Escape" });

      const updated = await screen.findByRole("button", {
        name: "Checkpoints, 1 saved",
      });
      expect(within(updated).getByText("1")).toBeTruthy();
    });

    it("saves a named checkpoint from the drawer and lists it", async () => {
      openNew(GAME.name);
      type(healthBox(), "5000");

      fireEvent.click(screen.getByRole("button", { name: /^Checkpoints/ }));
      fireEvent.change(
        await screen.findByPlaceholderText("Before the health rebalance"),
        { target: { value: "Health at 5000" } },
      );
      fireEvent.click(screen.getByRole("button", { name: /Save checkpoint/ }));

      expect(screen.getByText("Health at 5000")).toBeTruthy();
      const list = checkpointsSaved(saved()[0].id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ name: "Health at 5000", kind: "manual" });
    });

    it("restores a checkpoint's edits as one undo step", async () => {
      openNew(GAME.name);
      type(healthBox(), "5000");

      fireEvent.click(screen.getByRole("button", { name: /^Checkpoints/ }));
      fireEvent.change(
        await screen.findByPlaceholderText("Before the health rebalance"),
        { target: { value: "At 5000" } },
      );
      fireEvent.click(screen.getByRole("button", { name: /Save checkpoint/ }));

      // Keep editing past the checkpoint. The drawer stays open, which does
      // not stop the field underneath it from taking a change.
      type(healthBox(), "6000");
      expect(healthBox().value).toBe("6000");

      fireEvent.click(screen.getByRole("button", { name: "Restore At 5000" }));
      expect(healthBox().value).toBe("5000");

      // One undo step takes the restore back, not the health field alone.
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(healthBox().value).toBe("6000");
    });

    it("autosaves on a timer and skips a tick where nothing changed", async () => {
      vi.useFakeTimers();
      await act(async () => {
        openNew(GAME.name);
      });
      await act(async () => {
        type(healthBox(), "5000");
      });
      const id = saved()[0].id;
      expect(checkpointsSaved(id)).toHaveLength(0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
      });
      expect(checkpointsSaved(id)).toHaveLength(1);
      expect(checkpointsSaved(id)[0].kind).toBe("autosave");

      // Nothing changed since, so the next tick takes no new autosave.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
      });
      expect(checkpointsSaved(id)).toHaveLength(1);

      // A further edit gives the next tick something new to keep.
      await act(async () => {
        type(healthBox(), "7000");
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
      });
      expect(checkpointsSaved(id)).toHaveLength(2);
    });
  });

  /**
   * Picking a file instead of typing a path (issue #2648). The point of these is
   * the wiring: that a lowercased def key still finds the note describing it,
   * that the picker offers the archive's real members, and that taking one
   * writes an ordinary override which resets like any other.
   */
  describe("picking an asset out of the game's archive", () => {
    const ARCHIVE = [
      { path: "objects3d/Units/ARMAAK.s3o", size: 2048 },
      { path: "objects3d/Units/ARMAAP.s3o", size: 4096 },
      { path: "scripts/Units/ARMAAK.cob", size: 512 },
      { path: "unitpics/ARMAAK.DDS", size: 256 },
      { path: "gamedata/icontypes.lua", size: 64 },
    ];

    const openArmaak = () => {
      mockArchiveFiles = ARCHIVE;
      show(
        { armaak: ARMAAK },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armaak`,
        [{ name: "armaak", fullName: "Anti-Air Turret" }],
      );
    };

    const modelBox = () => screen.getByLabelText("Model") as HTMLInputElement;

    it("offers Browse on a model field and not on a field that is not a path", () => {
      openArmaak();
      expect(screen.getByLabelText("Browse for Model")).toBeTruthy();
      expect(screen.queryByLabelText("Browse for Health")).toBeNull();
    });

    it("offers nothing while the archive listing has not landed", () => {
      mockArchiveFiles = [];
      show(
        { armaak: ARMAAK },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armaak`,
        [{ name: "armaak", fullName: "Anti-Air Turret" }],
      );
      expect(screen.queryByLabelText("Browse for Model")).toBeNull();
    });

    it("lists the archive's models, named as the definition would write them", async () => {
      openArmaak();
      fireEvent.click(screen.getByLabelText("Browse for Model"));
      const drawer = await screen.findByRole("dialog");
      // Relative to objects3d/, which is what the engine reads the field under,
      // and only the models: the script and the picture are other fields.
      expect(within(drawer).getByText("Units/ARMAAP.s3o")).toBeTruthy();
      expect(within(drawer).queryByText(/ARMAAK\.cob/)).toBeNull();
      expect(within(drawer).queryByText(/ARMAAK\.DDS/)).toBeNull();
    });

    it("writes the picked file as an ordinary override that resets", async () => {
      openArmaak();
      expect(modelBox().value).toBe("Units/ARMAAK.s3o");

      fireEvent.click(screen.getByLabelText("Browse for Model"));
      const drawer = await screen.findByRole("dialog");
      fireEvent.click(within(drawer).getByText("Units/ARMAAP.s3o"));
      fireEvent.click(within(drawer).getByRole("button", { name: /Use this/ }));

      await waitFor(() => expect(modelBox().value).toBe("Units/ARMAAP.s3o"));
      expect(screen.getByText("1 change")).toBeTruthy();

      fireEvent.click(screen.getByLabelText(/^Reset Model/));
      expect(modelBox().value).toBe("Units/ARMAAK.s3o");
      expect(screen.queryByText("1 change")).toBeNull();
    });

    /** The typo the issue is about, said beside the field rather than left for
     *  the game to refuse the unit over. */
    it("says when a value points at nothing in the archive", async () => {
      openArmaak();
      expect(screen.queryByText(/has no model at this path/)).toBeNull();
      type(modelBox(), "Units/ARMAAQ.s3o");
      await waitFor(() =>
        expect(
          screen.getByText(/Test Game has no model at this path/),
        ).toBeTruthy(),
      );
    });
  });

  /**
   * Issue #2651, and the answer #663 closed without. A unit built in the lego
   * builder and exported into a game folder is a definition the game will read
   * and nothing could build, because no part of coilbox looked at the folder
   * afterwards. This is that look: the unit turns up in the list, edits through
   * the ordinary field rows, and goes on a factory's menu through the ordinary
   * build menu editor.
   */
  describe("a unit built in the lego builder", () => {
    /** The definition `legoUnitDef` writes, as the export receipt holds it. */
    const SKYFORT: Record<string, unknown> = {
      name: "Sky Fortress",
      description: "Sky Fortress, built with coilbox's unit builder.",
      objectname: "skyfort",
      script: "skyfort.lua",
      footprintx: 4,
      footprintz: 4,
      maxdamage: 1000,
      canmove: false,
    };

    function legoProject(over: Partial<LegoProject> = {}): LegoProject {
      return {
        schemaVersion: LEGO_SCHEMA_VERSION,
        id: "proj-1",
        name: "Sky Fortress",
        unitName: "skyfort",
        packId: "lego",
        packVersion: "1",
        createdAt: "",
        updatedAt: "",
        rootPieceId: "root",
        pieces: [],
        exported: {
          dir: GAME.primaryArchive.path,
          at: "2026-09-07T12:00:00.000Z",
          unitName: "skyfort",
          files: [],
          def: SKYFORT,
        },
        ...over,
      };
    }

    const openBuilt = (projects: LegoProject[] = [legoProject()]) => {
      mockLegoProjects = projects;
      return show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=skyfort`,
        [{ name: "armcom", fullName: "Commander" }],
      );
    };

    it("appears in the game's unit list", () => {
      openBuilt();
      expect(screen.getAllByText("Sky Fortress").length).toBeGreaterThan(0);
      expect(screen.getByText("1 built unit")).toBeTruthy();
    });

    it("says which project built it rather than a unit it was copied from", () => {
      openBuilt();
      expect(
        screen.getByText(
          /Built in the unit builder as Sky Fortress and exported into Test Game/,
        ),
      ).toBeTruthy();
    });

    it("edits through the ordinary field rows", () => {
      openBuilt();
      // The builder writes the Total Annihilation spelling of health, which is
      // the field the page draws for it.
      const health = screen.getByLabelText(
        "Health (old name)",
      ) as HTMLInputElement;
      expect(health.value).toBe("1000");
      type(health, "4000");
      expect(health.value).toBe("4000");
      expect(screen.getAllByText(/1 change/).length).toBeGreaterThan(0);
      // Against the definition the export wrote, not against the game.
      expect(screen.getByText(/Exported value: 1000/)).toBeTruthy();
    });

    /**
     * A built unit is already a file in the game folder, so it is not work this
     * page is holding and it is not an edit anybody made here. Since #1282 that
     * has a sharper consequence than a banner: nothing about it may reach the
     * saved project, or the project would claim work the user never did and go
     * stale the moment the file is edited by hand.
     */
    it("is not counted as a change to the project", () => {
      openBuilt();
      expect(screen.getByText("1 built unit")).toBeTruthy();
      expect(screen.queryByText(/unit added/)).toBeNull();
      expect(screen.queryByText(/\d+ changes?/)).toBeNull();
    });

    it("starts no project, so undo has nothing to take back", () => {
      openBuilt();
      expect(screen.queryByText(/^Saving to/)).toBeNull();
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", true);
      expect(screen.getByLabelText("Redo")).toHaveProperty("disabled", true);
      expect(storage.get(PROJECTS_KEY)).toBeNull();
    });

    /** The project holds the units copied on this page and nothing else, so
     *  editing a built unit saves the edit without adopting the unit. */
    it("keeps the built unit out of a project an edit does start", () => {
      openBuilt();
      type(
        screen.getByLabelText("Health (old name)") as HTMLInputElement,
        "4321",
      );

      const projects = JSON.parse(storage.get(PROJECTS_KEY) ?? "[]");
      expect(projects).toHaveLength(1);
      expect(projects[0].edits.clones).toEqual({});
      expect(projects[0].edits.overrides).toEqual({
        skyfort: { maxdamage: 4321 },
      });
      // One step, and it is the field. Undoing does not remove the unit.
      fireEvent.click(screen.getByLabelText("Undo"));
      expect(screen.getAllByText("Sky Fortress").length).toBeGreaterThan(0);
      expect(screen.getByText("1 built unit")).toBeTruthy();
      expect(screen.getByLabelText("Undo")).toHaveProperty("disabled", true);
    });

    it("cannot be deleted from here, since the file is the builder's", () => {
      openBuilt();
      expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    });

    it("stays out of a game it was not exported into", () => {
      mockLegoProjects = [legoProject()];
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME_2.name)}&unit=armcom`,
        [{ name: "armcom", fullName: "Commander" }],
      );
      expect(screen.queryByText("Sky Fortress")).toBeNull();
    });

    /**
     * The usual case once the game's read catches up. `units/<name>.lua` is a
     * file in the game, so the engine reads it and the def table already has
     * the unit. It is still attributed, and the definition on the page is the
     * game's own, because the export writes that file once and then leaves it
     * alone for hand editing.
     */
    it("attributes a unit the game's own read already has", () => {
      mockLegoProjects = [legoProject()];
      show(
        { armcom: ARMCOM, skyfort: { ...SKYFORT, maxdamage: 9000 } },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=skyfort`,
        [{ name: "armcom", fullName: "Commander" }],
      );
      expect(
        screen.getByText(
          /Built in the unit builder as Sky Fortress and exported into Test Game/,
        ),
      ).toBeTruthy();
      expect(
        (screen.getByLabelText("Health (old name)") as HTMLInputElement).value,
      ).toBe("9000");
      // It is the game's unit, not one this page put up, so nothing calls it a
      // copy and nothing offers to delete it.
      expect(screen.queryByText(/copied from/)).toBeNull();
      expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    });

    /**
     * The export never overwrites a `units/<name>.lua` that is already there,
     * so a name the game uses leaves the game's own definition in place. The
     * page must show that definition rather than the one the export generated.
     */
    it("does not stand its definition in front of the game's own", () => {
      mockLegoProjects = [
        legoProject({
          exported: {
            dir: GAME.primaryArchive.path,
            at: "",
            unitName: "armcom",
            files: [],
            def: SKYFORT,
          },
        }),
      ];
      show(
        { armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom`,
        [{ name: "armcom", fullName: "Commander" }],
      );
      expect((healthBox() as HTMLInputElement).value).toBe("3000");
      expect(screen.queryByText(/in place of the game's own/)).toBeNull();
    });

    /**
     * Issue #4242. The builder keeps some fields of a built unit up to date,
     * and the page says which, so changing one there is not a surprise.
     */
    describe("the fields the builder keeps up to date", () => {
      const written = legoProject({
        exported: {
          dir: GAME.primaryArchive.path,
          at: "2026-09-07T12:00:00.000Z",
          unitName: "skyfort",
          files: [
            {
              path: `${GAME.primaryArchive.path}/units/skyfort.lua`,
              sha256: "abc",
            },
          ],
          def: SKYFORT,
        },
      });

      /** The row for a field, found whatever case the page spells its path. */
      const rowOf = (path: string): HTMLElement => {
        const row = [
          ...document.querySelectorAll<HTMLElement>("[id^=field-]"),
        ].find((el) => el.id.toLowerCase() === `field-${path}`);
        if (!row) throw new Error(`no row for ${path}`);
        return row;
      };

      const openFile = (file: Record<string, unknown>) => {
        mockLegoProjects = [written];
        show(
          { armcom: ARMCOM, skyfort: file },
          `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=skyfort`,
          [{ name: "armcom", fullName: "Commander" }],
        );
      };

      it("marks a field the file still holds as the last export wrote it", () => {
        openFile({ ...SKYFORT, sightdistance: 400 });
        expect(
          within(rowOf("maxdamage")).getByText("Set by the unit builder"),
        ).toBeTruthy();
      });

      it("marks a field the file holds differently as kept by hand", () => {
        openFile({ ...SKYFORT, maxdamage: 9000, sightdistance: 400 });
        const row = rowOf("maxdamage");
        expect(within(row).getByText("Kept by hand")).toBeTruthy();
        expect(within(row).queryByText("Set by the unit builder")).toBeNull();
      });

      it("leaves a field the builder does not write unmarked", () => {
        openFile({ ...SKYFORT, sightdistance: 400 });
        const row = rowOf("sightdistance");
        expect(within(row).queryByText("Set by the unit builder")).toBeNull();
        expect(within(row).queryByText("Kept by hand")).toBeNull();
      });

      it("links the mark to the unit in the builder", () => {
        openFile({ ...SKYFORT, sightdistance: 400 });
        const link = within(rowOf("maxdamage")).getByRole("link", {
          name: /Open Sky Fortress in the unit builder/,
        });
        expect(link.getAttribute("href")).toBe("/lego/proj-1");
      });

      it("marks nothing when no export is recorded as writing the file", () => {
        mockLegoProjects = [legoProject()];
        show(
          { armcom: ARMCOM, skyfort: SKYFORT },
          `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=skyfort`,
          [{ name: "armcom", fullName: "Commander" }],
        );
        expect(screen.queryByText("Set by the unit builder")).toBeNull();
        expect(screen.queryByText("Kept by hand")).toBeNull();
      });

      it("marks nothing on a unit the game owns", () => {
        mockLegoProjects = [written];
        show(
          { armcom: ARMCOM },
          `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armcom`,
          [{ name: "armcom", fullName: "Commander" }],
        );
        expect(screen.queryByText("Set by the unit builder")).toBeNull();
      });
    });

    it("goes on a factory's build menu like any other unit", async () => {
      mockLegoProjects = [legoProject()];
      mockSides = [{ name: "Arm", startUnit: "armcom" }];
      show(
        { armlab: ARMLAB, armcom: ARMCOM },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armlab`,
        [
          { name: "armcom", fullName: "Commander", buildOptions: ["armlab"] },
          { name: "armlab", fullName: "Bot Lab", buildOptions: ["armpw"] },
          { name: "armpw", fullName: "Peewee" },
          { name: "armrock", fullName: "Rocko" },
          { name: "armham", fullName: "Hammer" },
        ],
      );

      openBuildMenu();
      fireEvent.click(
        screen.getByRole("button", { name: /Add a unit to this menu/ }),
      );
      const popover = await waitFor(() => {
        const found = document.querySelector('[data-slot="popover-content"]');
        if (!found) throw new Error("the picker did not open");
        return found as HTMLElement;
      });
      fireEvent.click(
        within(popover).getByRole("button", { name: /Sky Fortress/ }),
      );

      expect(screen.getByText(/1 build menu edit/)).toBeTruthy();
      expect(
        screen.getByLabelText("Remove Sky Fortress from this build menu"),
      ).toBeTruthy();
    });
  });

  /**
   * Issue #2651's other half. A movement class names an entry in the game's own
   * move definitions, so it is picked out of what this game's units already
   * move on rather than typed against a file nobody has open.
   */
  describe("the movement class", () => {
    /**
     * Keyed the way Balanced Annihilation writes them, all lower case, which
     * is not how the engine's registry spells the same field. The two must
     * resolve to one row reading the game's own value: keying this picker off
     * the registry's spelling drew an empty box over a unit that had a class.
     */
    const GROUND: Record<string, Record<string, unknown>> = {
      armcom: ARMCOM,
      armpw: { name: "armpw", canmove: true, movementclass: "ARMCOMKBOT" },
      armstump: { name: "armstump", canmove: true, movementclass: "TANKSMALL" },
      armrock: { name: "armrock", canmove: true, movementclass: "ARMCOMKBOT" },
    };

    const openPeewee = () =>
      show(
        GROUND,
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armpw`,
        [{ name: "armpw", fullName: "Peewee" }],
      );

    it("is picked from the classes this game's units move on", () => {
      openPeewee();
      const picker = screen.getByLabelText(
        "Movement class",
      ) as HTMLSelectElement;
      expect([...picker.options].map((o) => o.value)).toEqual([
        "ARMCOMKBOT",
        "TANKSMALL",
      ]);
      expect(picker.value).toBe("ARMCOMKBOT");
    });

    it("writes a pick as an ordinary override that resets", () => {
      openPeewee();
      const picker = screen.getByLabelText(
        "Movement class",
      ) as HTMLSelectElement;
      fireEvent.change(picker, { target: { value: "TANKSMALL" } });
      expect(screen.getByText("1 change")).toBeTruthy();

      fireEvent.click(screen.getByLabelText(/^Reset Movement class/));
      expect(
        (screen.getByLabelText("Movement class") as HTMLSelectElement).value,
      ).toBe("ARMCOMKBOT");
      expect(screen.queryByText("1 change")).toBeNull();
    });

    /**
     * The failure #663 recorded, said where the class is picked instead of
     * leaving the user with a unit that is silently not in the game.
     */
    it("says nothing about a unit whose two halves agree", () => {
      openPeewee();
      expect(screen.queryByText(/drops it at load/)).toBeNull();
      expect(screen.queryByText(/no effect until Can move is on/)).toBeNull();
    });

    it("warns that a moving unit with no class is dropped at load", () => {
      show(
        { ...GROUND, armflea: { name: "armflea", canMove: true } },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armflea`,
        [{ name: "armflea", fullName: "Flea" }],
      );
      expect(screen.getByText(/drops it at load/)).toBeTruthy();
    });

    /** The quieter half: a class nothing will ever read. */
    it("warns that a class on a unit that does not move has no effect", () => {
      show(
        { ...GROUND, armtl: { name: "armtl", movementClass: "TANKSMALL" } },
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armtl`,
        [{ name: "armtl", fullName: "Torpedo Launcher" }],
      );
      expect(screen.getByText(/no effect until Can move is on/)).toBeTruthy();
    });

    /**
     * A built unit is why this matters. It arrives static, because the builder
     * has no game to name a class out of, and picking one here is the edit that
     * turns it into a unit somebody can drive (issues #663 and #2651).
     */
    it("is the field a built unit arrives without", () => {
      mockLegoProjects = [
        {
          schemaVersion: LEGO_SCHEMA_VERSION,
          id: "proj-1",
          name: "Sky Fortress",
          unitName: "skyfort",
          packId: "lego",
          packVersion: "1",
          createdAt: "",
          updatedAt: "",
          rootPieceId: "root",
          pieces: [],
          exported: {
            dir: GAME.primaryArchive.path,
            at: "",
            unitName: "skyfort",
            files: [],
            def: { name: "Sky Fortress", maxdamage: 1000, canmove: false },
          },
        },
      ];
      show(
        GROUND,
        `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=skyfort`,
        [{ name: "armpw", fullName: "Peewee" }],
      );

      // The definition names no class, so without this the relevant view would
      // hide the row and the fix with it.
      const picker = screen.getByLabelText(
        "Movement class",
      ) as HTMLSelectElement;
      expect([...picker.options].map((o) => o.value)).toEqual([
        "ARMCOMKBOT",
        "TANKSMALL",
      ]);

      fireEvent.change(picker, { target: { value: "TANKSMALL" } });
      expect(screen.getByText(/no effect until Can move is on/)).toBeTruthy();
      fireEvent.click(screen.getByLabelText("Can move"));
      expect(screen.queryByText(/no effect until Can move is on/)).toBeNull();
      expect(screen.queryByText(/drops it at load/)).toBeNull();
    });
  });
});

/**
 * Issue #3057. A value typed into a field the game's post files change is
 * changed too as the game loads, so the row says so, with what the game does
 * to its own value. Balanced Annihilation V15.9.8's shape: its post files cut
 * the Big Bertha's crater multiplier from 0.1 to 0.009.
 */
describe("a field the game's post files change", () => {
  const BERTHA: Record<string, unknown> = {
    name: "armbrtha",
    humanName: "Big Bertha",
    weapons: [{ name: "armbrtha_arm_berthacannon" }],
    weapondefs: { arm_berthacannon: { cratermult: 0.009, range: 4650 } },
  };
  const NOTE = /Its files say 0\.1 and it loads as 0\.009\./;
  const crater = () =>
    screen.getByLabelText("Crater strength multiplier") as HTMLInputElement;
  const openWeapons = () =>
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Weapons/ }));
  const project = () => readStoredSetting<ModProject[]>(PROJECTS_KEY, [])[0];

  beforeEach(() => {
    mockWeaponDefs = {
      armbrtha_arm_berthacannon: { cratermult: 0.009, range: 4650 },
    };
    mockBeforePost = {
      units: {
        armbrtha: {
          values: { "weapondefs.arm_berthacannon.cratermult": 0.1 },
        },
      },
      weaponDefs: {
        armbrtha_arm_berthacannon: { values: { cratermult: 0.1 } },
      },
    };
  });

  /** A saved project holding `edits`, opened on `unit`. */
  const openProject = (edits: Record<string, unknown>, unit: string) => {
    const saved = {
      id: "2f0f5a2e-0000-4000-8000-000000003057",
      name: "TEST post-processed field (delete me)",
      gameName: GAME.name,
      authoredChecksum: "abc",
      edits: {
        overrides: {},
        clones: {},
        menus: {},
        text: {},
        disabled: [],
        ...edits,
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    storage.set(PROJECTS_KEY, JSON.stringify([saved]));
    show({ armbrtha: BERTHA }, `/workshop/${saved.id}?unit=${unit}`, [
      { name: "armbrtha", fullName: "Big Bertha" },
    ]);
    openWeapons();
  };

  it("says so on one of the game's own units, and keeps the typed value", () => {
    show(
      { armbrtha: BERTHA },
      `/workshop/new?game=${encodeURIComponent(GAME.name)}&unit=armbrtha`,
      [{ name: "armbrtha", fullName: "Big Bertha" }],
    );
    openWeapons();
    const row = () =>
      document.getElementById(
        "field-weapondefs.arm_berthacannon.cratermult",
      ) as HTMLElement;
    expect(within(row()).getByText(NOTE)).toBeTruthy();
    expect(
      within(row()).getByText(/may change a value typed here/),
    ).toBeTruthy();
    // The range is the game's own, so it says nothing.
    expect(
      document.getElementById("field-weapondefs.arm_berthacannon.range")
        ?.textContent,
    ).not.toMatch(/loads as/);

    type(crater(), "0.5");
    expect(project()?.edits.overrides).toEqual({
      armbrtha: { "weapondefs.arm_berthacannon.cratermult": 0.5 },
    });
    expect(within(row()).getByText(NOTE)).toBeTruthy();
  });

  it("says so on a copied unit", () => {
    openProject(
      {
        clones: {
          armbrtha2: {
            key: "armbrtha2",
            source: "armbrtha",
            replacesGameUnit: false,
            def: { ...structuredClone(BERTHA), humanName: "Bertha copy" },
            beforePost: {
              values: { "weapondefs.arm_berthacannon.cratermult": 0.1 },
            },
          },
        },
        overrides: {
          armbrtha2: { "weapondefs.arm_berthacannon.cratermult": 0.5 },
        },
      },
      "armbrtha2",
    );
    expect(crater().value).toBe("0.5");
    expect(screen.getByText(NOTE)).toBeTruthy();
  });

  it("says so on a weapon out of the project's library", () => {
    openProject(
      {
        weapons: {
          bertha_copy: {
            key: "bertha_copy",
            source: "armbrtha_arm_berthacannon",
            def: { cratermult: 0.009, range: 4650 },
            changes: { cratermult: 0.5 },
            beforePost: { values: { cratermult: 0.1 } },
          },
        },
        equipped: { armbrtha: { "0": "bertha_copy" } },
      },
      "armbrtha",
    );
    expect(crater().value).toBe("0.5");
    expect(screen.getByText(NOTE)).toBeTruthy();
  });
});
