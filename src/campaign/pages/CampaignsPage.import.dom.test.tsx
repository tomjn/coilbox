// @vitest-environment happy-dom
/**
 * Scenario links and imports on the Campaigns page (issue #6241). The page and
 * `useImportParam` both edit the address, so these run the real hook and the
 * app's own router, in strict mode as the app does.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  type ComponentType,
  type ReactNode,
  StrictMode,
  useSyncExternalStore,
} from "react";
import {
  HashRouter,
  MemoryRouter,
  type NavigateFunction,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import type { Scenario } from "../../scenario/model";
import type { LoadedScenario } from "../../scenario/storage";
import type { LoadedCampaign } from "../campaigns";
import { readProgressFile } from "../progress";

const h = vi.hoisted(() => ({
  campaigns: [] as unknown[],
  loading: false,
  builderOn: false,
  scenarios: [] as unknown[],
  listeners: new Set<() => void>(),
  open: vi.fn(),
  close: vi.fn(),
  notify: vi.fn(),
  record: vi.fn(),
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: h.campaigns,
    loading: h.loading,
    error: null,
  }),
  useCampaignProgress: () => ({
    progress: readProgressFile("{}"),
    loading: false,
    error: null,
    update: async () => {},
  }),
}));
vi.mock("../../scenario/scenarios", async (importActual) => ({
  ...(await importActual<object>()),
  useScenarios: () => ({
    scenarios: useSyncExternalStore(
      (onChange) => {
        h.listeners.add(onChange);
        return () => h.listeners.delete(onChange);
      },
      () => h.scenarios,
    ),
    loading: false,
    error: null,
  }),
}));
vi.mock("../../scenario/wins", () => ({
  useScenarioWins: () => ({ wins: {} }),
}));
vi.mock("../../scenario/useMapArt", () => ({
  useMapArt: () => ({ onError: () => {} }),
  useMapShapes: (maps: string[]) => maps.map(() => 1),
}));
vi.mock("../../scenario/useScenarioPlay", () => ({
  useScenarioPlay: () => ({
    check: () => ({ blocker: null, download: null, missing: false }),
    openPlay: () => {},
  }),
}));
vi.mock("../run", () => ({ useCampaignLaunching: () => false }));
vi.mock("../useCampaignArt", () => ({ useCampaignArt: () => undefined }));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("../../general/features", async (importActual) => ({
  ...(await importActual<object>()),
  useFeature: () => h.builderOn,
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => h.record }));
vi.mock("../../notify/notify", () => ({ notify: h.notify }));
vi.mock("@/components/GameIcon", () => ({ GameIcon: () => null }));
vi.mock("../../scenario/pages/components/ImportScenarioForm", () => ({
  ImportScenarioForm: () => null,
}));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useDrawer: () => ({ open: h.open, close: h.close }),
}));

import scenarioPlugin from "../../scenario";
import CampaignsPage from "./CampaignsPage";

const GAME = "SplinterFaction 0.2.08";

function scenario(name: string, more: Partial<Scenario> = {}): Scenario {
  return {
    id: name.toLowerCase(),
    name,
    description: "",
    objectives: [],
    setup: { gameName: GAME, mapName: "Tumult" },
    ...more,
  } as unknown as Scenario;
}

const stored = (...scenarios: Scenario[]): LoadedScenario[] =>
  scenarios.map((s) => ({ source: "local", scenario: s }));

const campaign = (title: string) =>
  ({
    source: "local",
    campaign: {
      schemaVersion: 1,
      id: title.toLowerCase(),
      type: "ta",
      title,
      description: "",
      missions: [
        {
          id: "m1",
          title: "Landfall",
          snapshot: { gameName: GAME, mapName: "Tumult" },
        },
      ],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  }) as unknown as LoadedCampaign;

let navigate: NavigateFunction;
function Address() {
  const { pathname, search } = useLocation();
  navigate = useNavigate();
  return <output data-testid="address">{pathname + search}</output>;
}

/** The old page's component, from the route the plugin registers. */
async function oldPage(): Promise<ComponentType> {
  const route = scenarioPlugin.routes?.find((r) => r.path === "scenarios");
  const module = await route?.lazy?.();
  if (!module) throw new Error("no route for /scenarios");
  return (module as { default: ComponentType }).default;
}

/** Every edit of the address since the page opened. */
let writes: MockInstance<History["replaceState"]>;

/** The app's router, or one whose Back works in this DOM. */
type Router = (props: { children: ReactNode }) => ReactNode;

async function open(at: string, Router: Router = HashRouter) {
  const OldPage = await oldPage();
  window.history.replaceState(null, "", `/#${at}`);
  writes = vi.spyOn(window.history, "replaceState");
  const app = () => (
    <StrictMode>
      <Router>
        <Address />
        <Routes>
          <Route path="/campaign" element={<CampaignsPage />} />
          <Route path="/scenarios" element={<OldPage />} />
          <Route path="*" element={null} />
        </Routes>
      </Router>
    </StrictMode>
  );
  const view = render(app());
  await act(async () => {});
  return { again: () => view.rerender(app()) };
}

const follow = (to: string) => act(async () => navigate(to));
const address = () => screen.getByTestId("address").textContent;
const title = () => screen.queryByRole("heading", { level: 2 })?.textContent;
const tile = (name: string) =>
  within(screen.getByRole("list", { name: "Standalone scenarios" })).getByRole(
    "button",
    { name },
  );
const importButton = () => screen.getByRole("button", { name: "Import" });
const pressImport = () =>
  act(async () => {
    fireEvent.click(importButton());
  });

/** The codes the drawer was opened with. Undefined for one opened by hand. */
const codes = () =>
  h.open.mock.calls.map(([drawer]) => drawer.content.props.initialCode);
const said = () =>
  h.notify.mock.calls.map(([message]) => [message.title, message.level]);

/** What the last drawer does when its import finishes. */
const finishImport = (imported: Scenario) =>
  act(async () => {
    h.scenarios = [...h.scenarios, ...stored(imported)];
    for (const listener of h.listeners) listener();
    h.open.mock.lastCall?.[0].content.props.onImported(imported);
  });

beforeEach(() => {
  h.campaigns = [campaign("Beachhead"), campaign("Last")];
  h.scenarios = stored(scenario("Alpha"), scenario("Bravo"));
  h.loading = false;
  h.builderOn = false;
  for (const mock of [h.open, h.close, h.notify, h.record]) mock.mockReset();
});
afterEach(() => {
  cleanup();
  writes.mockRestore();
});

function emptyPage() {
  h.campaigns = [];
  h.scenarios = [];
}

describe("an import link", () => {
  it.each([
    ["a campaign", "/campaign?import=CODE", "Beachhead", "selected=beachhead"],
    [
      "the campaign it names",
      "/campaign?selected=last&import=CODE&hub=item",
      "Last",
      "selected=last",
    ],
    [
      "the scenario it names",
      "/campaign?import=CODE&scenario=bravo",
      "Bravo",
      "scenario=bravo",
    ],
    [
      "an address with another parameter",
      "/campaign?from=home&import=CODE",
      "Beachhead",
      "from=home&selected=beachhead",
    ],
  ])("opens the drawer once over %s", async (_, at, shown, left) => {
    await open(at);
    expect(codes()).toEqual(["CODE"]);
    expect(title()).toBe(shown);
    expect(address()).toBe(`/campaign?${left}`);
    // Neither edit of the address was made from one that still had the code.
    const urls = writes.mock.calls.map(([, , url]) => String(url ?? ""));
    expect(urls.filter((url) => url.includes("CODE"))).toEqual([]);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("opens the drawer while the page is waiting, and not again after", async () => {
    h.loading = true;
    const page = await open("/campaign?import=CODE&scenario=bravo");
    expect(title()).toBeUndefined();
    expect(codes()).toEqual(["CODE"]);

    h.loading = false;
    page.again();
    expect(title()).toBe("Bravo");
    expect(codes()).toEqual(["CODE"]);
  });

  it("opens the drawer with nothing installed", async () => {
    emptyPage();
    await open("/campaign?import=CODE");
    expect(screen.getByText("No campaigns yet.")).toBeTruthy();
    expect(codes()).toEqual(["CODE"]);
    expect(address()).toBe("/campaign");
  });

  it("opens the drawer each time it is followed", async () => {
    await open("/campaign?scenario=alpha");
    expect(codes()).toEqual([]);
    await follow("/campaign?import=CODE");
    await follow("/campaign?import=CODE");
    expect(codes()).toEqual(["CODE", "CODE"]);
  });

  it("leaves the address alone when it holds no code", async () => {
    await open("/campaign?import=&scenario=alpha");
    fireEvent.click(tile("Bravo"));
    expect(title()).toBe("Bravo");
    expect(codes()).toEqual([]);
  });
});

describe("an imported scenario", () => {
  it("is selected, and the code does not come back", async () => {
    await open("/campaign?import=CODE");
    fireEvent.click(screen.getByRole("button", { name: /^Last,/ }));
    expect(title()).toBe("Last");

    await finishImport(scenario("Charlie"));
    expect(title()).toBe("Charlie");
    expect(address()).toBe("/campaign?scenario=charlie");
    expect(codes()).toEqual(["CODE"]);
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(said()).toEqual([["Charlie is ready to play.", "success"]]);
  });

  it("is selected on a page that had nothing on it", async () => {
    emptyPage();
    await open("/campaign");
    await pressImport();
    expect(codes()).toEqual([undefined]);

    await finishImport(scenario("Charlie"));
    expect(title()).toBe("Charlie");
    expect(address()).toBe("/campaign?scenario=charlie");
  });

  it("does not pull the player back once they have left the page", async () => {
    await open("/campaign?import=CODE");
    await follow("/conquest");
    await finishImport(scenario("Charlie"));
    expect(address()).toBe("/conquest");
    expect(said()).toEqual([["Charlie is ready to play.", "success"]]);
    expect(h.record).toHaveBeenCalledTimes(1);
  });

  it("is not selected with no game and map, and gives one message", async () => {
    await open("/campaign?import=CODE");
    await finishImport(
      scenario("Charlie", {
        setup: { gameName: "", mapName: "" } as Scenario["setup"],
      }),
    );
    expect(title()).toBe("Beachhead");
    expect(said()).toEqual([
      [
        "Charlie was imported, but it names no game and map, so there is nothing to play yet.",
        "warning",
      ],
    ]);
  });

  it.each([
    ["a player", false, "locked", "Beachhead"],
    ["its author", true, "locked", "Charlie"],
    ["its author, when it is Hidden,", true, "hidden", "Beachhead"],
  ] as const)(
    "says once that it is not released, to %s",
    async (_, builderOn, players, shown) => {
      h.builderOn = builderOn;
      await open("/campaign?import=CODE");
      await finishImport(
        scenario("Charlie", { release: { status: "soon", players } }),
      );
      expect(title()).toBe(shown);
      expect(said()).toEqual([
        ["Charlie was imported, but it is not released yet.", "warning"],
      ]);
    },
  );

  it("is recorded against its own hub item and no other", async () => {
    await open("/campaign?import=CODE&hub=item-1");
    await finishImport(scenario("Charlie"));
    await pressImport();
    await finishImport(scenario("Delta"));
    expect(h.record.mock.calls).toEqual([
      ["item-1", ["charlie"], "/campaign?scenario=charlie"],
      [undefined, ["delta"], "/campaign?scenario=delta"],
    ]);
  });
});

describe("the Import button", () => {
  it("is in the wall's heading row and not beside a campaign", async () => {
    await open("/campaign");
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();

    await follow("/campaign?scenario=alpha");
    const heading = screen.getByRole("heading", {
      name: "Standalone scenarios",
      level: 3,
    });
    expect(heading.parentElement?.contains(importButton())).toBe(true);
    await pressImport();
    expect(codes()).toEqual([undefined]);
  });
});

describe("a link to a scenario that is not there", () => {
  const GONE = [
    "That scenario isn't here any more. It may have been deleted.",
    "warning",
  ];

  it.each([
    ["with campaigns", () => {}],
    ["with nothing installed", emptyPage],
  ])("warns each time it is followed, %s", async (_, set) => {
    set();
    await open("/campaign?scenario=gone");
    expect(said()).toEqual([GONE]);
    await follow("/campaign?scenario=gone");
    expect(said()).toEqual([GONE, GONE]);
  });

  it("warns once when it carries an import code too", async () => {
    emptyPage();
    await open("/campaign?scenario=gone&import=CODE");
    expect(said()).toEqual([GONE]);
    expect(codes()).toEqual(["CODE"]);
  });
});

describe("the old Scenarios page's address", () => {
  it.each([
    ["/scenarios", "Beachhead", "/campaign?selected=beachhead", []],
    ["/scenarios?scenario=bravo", "Bravo", "/campaign?scenario=bravo", []],
    [
      "/scenarios?import=CODE",
      "Beachhead",
      "/campaign?selected=beachhead",
      ["CODE"],
    ],
  ])("%s goes to the Campaigns page", async (at, shown, ends, opened) => {
    await open(at);
    expect(title()).toBe(shown);
    expect(address()).toBe(ends);
    expect(codes()).toEqual(opened);
  });

  it("is not gone back to", async () => {
    await open("/elsewhere", ({ children }) => (
      <MemoryRouter initialEntries={["/elsewhere"]}>{children}</MemoryRouter>
    ));
    await follow("/scenarios?scenario=bravo");
    expect(title()).toBe("Bravo");
    await act(async () => navigate(-1));
    expect(address()).toBe("/elsewhere");
  });
});
