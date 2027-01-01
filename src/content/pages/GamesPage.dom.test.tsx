// @vitest-environment happy-dom
/**
 * Issue #4579: Library > Games is one grid of the library record, filtered by
 * chips. With no hub to read it still lists what is installed, and says why
 * the rest is missing in one line.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_GAMES_INPUT } from "../fixtures/libraryGames";
import { buildLibrary, type LibraryInput } from "../library";
import type { CatalogueFailure } from "../useLibrary";

const SELECTED = {
  enginePath: "/engines/105",
  rootPath: "/data",
  engineId: "105",
  engineVersion: "105",
};

const hoisted = vi.hoisted(() => ({
  input: null as LibraryInput | null,
  hubFailure: null as string | null,
  catalogueFailures: [] as CatalogueFailure[],
  cataloguesRead: true,
  enqueue: vi.fn(),
  cancel: vi.fn(),
  refreshReleases: vi.fn(async () => {}),
}));

vi.mock("../config", () => ({
  useScanTargetSelection: () => ({
    targets: [SELECTED],
    selected: SELECTED,
    selectedKey: "k",
    setSelectedKey: () => {},
  }),
  useUnitsyncGameHeaders: () => ({ headers: new Map(), loading: false }),
}));
vi.mock("../lastKnownScan", () => ({
  useScanWithLastKnown: () => ({
    data: hoisted.input?.scan,
    result: hoisted.input?.scan,
    unvouched: null,
    unchecked: false,
    status: "checked",
    loading: false,
    error: null,
    cancelled: false,
    run: () => {},
    cancel: () => {},
  }),
}));
vi.mock("../useLibrary", () => ({
  useLibrary: () => ({
    ...buildLibrary(hoisted.input as LibraryInput),
    refreshReleases: hoisted.refreshReleases,
    catalogueFailures: hoisted.catalogueFailures,
    cataloguesRead: hoisted.cataloguesRead,
  }),
}));
vi.mock("../branding", () => ({
  filterUninstalledGames: () => [],
  useBrandingCatalog: () => [],
  useBrandingEntry: () => null,
  useBrandingEntryState: () => ({ entry: null, loading: false }),
  useBrandingImage: () => undefined,
  useBrandingImageState: () => ({ src: undefined, loading: false }),
  useCachedImage: () => undefined,
  useGithubGameRepos: () => [],
  useSuggestedGames: () => [],
}));
vi.mock("../usePlayGame", () => ({ usePlayGame: () => () => {} }));
// The update sources read the download history and the rapid indexes.
const UPDATE_SOURCES = { catalogues: [], rapidVersions: {} };
vi.mock("../useUpdates", () => ({ useUpdateSources: () => UPDATE_SOURCES }));
vi.mock("../../downloads/config", () => ({
  useWriteRoot: () => ({ path: "/data", loading: false }),
}));
vi.mock("../../downloads/DownloadQueueProvider", () => ({
  useDownloadQueue: () => ({
    enqueue: hoisted.enqueue,
    cancel: hoisted.cancel,
    itemFor: () => null,
  }),
}));
vi.mock("../../downloads/githubReleases", () => ({
  loadGithubReleases: async () => {
    throw new Error("no network in tests");
  },
  refreshGithubReleases: async () => {},
  useGithubReleasesAutoRefresh: () => {},
  useGithubReleasesVersion: () => 0,
}));
vi.mock("../../hub/gameIcons", async (original) => ({
  ...(await original<typeof import("../../hub/gameIcons")>()),
  useHubGames: () => [],
  useHubGamesFailure: () => hoisted.hubFailure,
}));
vi.mock("../../hub/config", () => ({ useTrustedHubUrl: () => null }));
vi.mock("./components/BrowserToolbar", () => ({
  BrowserToolbar: () => null,
  NoEngines: () => null,
  RescanButton: ({ onRescan }: { onRescan: () => void }) => (
    <button type="button" onClick={onRescan}>
      Rescan
    </button>
  ),
}));

import GamesPage from "./GamesPage";

beforeEach(() => {
  hoisted.input = LIBRARY_GAMES_INPUT;
  hoisted.hubFailure = null;
  hoisted.catalogueFailures = [];
  hoisted.cataloguesRead = true;
  hoisted.enqueue.mockReset();
  hoisted.cancel.mockReset();
  hoisted.refreshReleases.mockClear();
});
afterEach(cleanup);

function renderPage(path = "/library/games") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <GamesPage />
    </MemoryRouter>,
  );
}

const cardTitles = () =>
  screen
    .getAllByRole("listitem")
    .map((li) => li.querySelector("p[title]")?.getAttribute("title"));

describe("Games page", () => {
  it("splits the games between My games and New games, featured first", () => {
    renderPage();
    expect(cardTitles()).toEqual([
      "SplinterFaction",
      "Balanced Annihilation",
      "My Test Game",
    ]);
    fireEvent.click(screen.getByRole("radio", { name: /New games/ }));
    expect(cardTitles()).toEqual([
      "Zero-K",
      "Evolution RTS",
      "Metal Factions",
      "Tech Annihilation",
    ]);
  });

  it("shows installed and new games together under All", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /^All/ }));
    expect(cardTitles()).toHaveLength(7);
  });

  it("opens on the player's own games", () => {
    renderPage();
    expect(
      screen
        .getByRole("radio", { name: /My games/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(cardTitles()).toHaveLength(3);
  });

  it("opens on New games when the player has none", () => {
    hoisted.input = {
      ...LIBRARY_GAMES_INPUT,
      scan: { games: [], maps: [] },
      files: { games: [], maps: [] },
    };
    renderPage();
    expect(
      screen
        .getByRole("radio", { name: /New games/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("gives each chip its count and filters by it", () => {
    renderPage();
    const chips = screen.getByRole("radiogroup", { name: "Show" });
    expect(
      within(chips)
        .getAllByRole("radio")
        .map((c) => c.textContent),
    ).toEqual(["All7", "My games3", "New games4", "Updates1", "Featured2"]);
    fireEvent.click(within(chips).getByRole("radio", { name: /Updates/ }));
    expect(cardTitles()).toEqual(["SplinterFaction"]);
  });

  it("opens on the chip the link names", () => {
    renderPage("/library/games?filter=updates");
    expect(
      screen
        .getByRole("radio", { name: /Updates/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(cardTitles()).toEqual(["SplinterFaction"]);
    expect(hoisted.refreshReleases).toHaveBeenCalledTimes(1);
  });

  it("asks GitHub for new releases when the page is rescanned", () => {
    renderPage();
    expect(hoisted.refreshReleases).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Rescan" }));
    expect(hoisted.refreshReleases).toHaveBeenCalledTimes(1);
  });

  it("hides the Updates chip when nothing has an update", () => {
    hoisted.input = { ...LIBRARY_GAMES_INPUT, catalogues: [] };
    renderPage();
    expect(screen.queryByRole("radio", { name: /Updates/ })).toBeNull();
  });

  it("says when a chip has nothing in it", () => {
    hoisted.input = {
      ...LIBRARY_GAMES_INPUT,
      catalogues: [],
    };
    renderPage("/library/games?filter=updates");
    expect(
      screen.getByText("Every installed game is up to date."),
    ).toBeTruthy();
  });

  it("does not say every game is up to date when GitHub refused the check", () => {
    hoisted.input = { ...LIBRARY_GAMES_INPUT, catalogues: [] };
    const reason = "GitHub is limiting requests from this computer.";
    hoisted.catalogueFailures = ["o/one", "o/two"].map((repo) => ({
      request: { source: "github", kind: "game", repo },
      reason,
    }));
    renderPage("/library/games?filter=updates");
    expect(
      screen.queryByText("Every installed game is up to date."),
    ).toBeNull();
    expect(
      screen.getByText("Could not check every game for updates."),
    ).toBeTruthy();
    // One line for both repos.
    expect(screen.getByText(`GitHub: ${reason}`)).toBeTruthy();
  });

  it("does not say every game is up to date before the check has finished", () => {
    hoisted.input = { ...LIBRARY_GAMES_INPUT, catalogues: [] };
    hoisted.cataloguesRead = false;
    renderPage("/library/games?filter=updates");
    expect(
      screen.queryByText("Every installed game is up to date."),
    ).toBeNull();
    expect(screen.getByText("Loading…")).toBeTruthy();
  });

  it("queues the hub's sources, in the hub's order, when Install is pressed", async () => {
    renderPage("/library/games?filter=notInstalled");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Install" }));
    });
    expect(hoisted.enqueue).toHaveBeenCalledWith({
      kind: "hubGame",
      label: "Metal Factions",
      args: {
        downloads: [
          { kind: "rapid", value: "mf:stable" },
          { kind: "github", value: "metalfactions/mf" },
        ],
        destDir: "/data/games",
        shortname: "MF",
        // For when they all fail (issue #7023).
        mirrored: expect.objectContaining({ source: "springfiles" }),
      },
    });
  });

  it("cancels the running download", () => {
    renderPage("/library/games?filter=notInstalled");
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
    expect(hoisted.cancel).toHaveBeenCalledWith("q1");
  });
});

describe("Games page with no hub", () => {
  it("still lists the installed games, with the hub's reason in one line", () => {
    hoisted.input = { ...LIBRARY_GAMES_INPUT, hubGames: [], queue: [] };
    hoisted.hubFailure =
      "Could not reach the hub at hub.example. Check your connection.";
    renderPage();
    expect(screen.getByRole("status").textContent).toBe(hoisted.hubFailure);
    // The hub was not read, so nothing can be said to be missing from it.
    expect(screen.queryByText(/not on the hub/)).toBeNull();
    expect(cardTitles()).toEqual([
      "Balanced Annihilation",
      "My Test Game",
      "SplinterFaction",
    ]);
  });

  it("shows no notice when the hub was read", () => {
    renderPage();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("v1.0 · not on the hub")).toBeTruthy();
  });
});
