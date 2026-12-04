// @vitest-environment happy-dom
/**
 * A game the player does not have opens a preview built from the hub's record,
 * with Install and a link to the game's hub page.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_GAMES_INPUT } from "../../fixtures/libraryGames";
import { buildLibrary } from "../../library";

const state = vi.hoisted(() => ({
  hubGames: [] as unknown[] | null,
  enqueue: vi.fn(),
  openUrl: vi.fn(() => Promise.resolve()),
  installRequest: vi.fn(() => Promise.resolve({ request: "mf" })),
  fetchFactions: vi.fn(),
}));

const { games } = buildLibrary(LIBRARY_GAMES_INPUT);

/** Metal Factions as the hub might describe it once it lists links. */
const withHubExtras = games.map((g) =>
  g.id === "mf" && g.hub
    ? {
        ...g,
        hub: {
          ...g.hub,
          faction_count: 2,
          links: [
            { label: "Discord", url: "https://discord.test/mf" },
            { label: "Script", url: "javascript:alert(1)" },
          ],
        },
      }
    : g,
);

vi.mock("../../useLibrary", () => ({
  useLibrary: () => ({ games: withHubExtras }),
}));
vi.mock("@/hub/api", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/api")),
  fetchHubGameFactions: state.fetchFactions,
}));
vi.mock("../../useUpdates", () => ({
  useUpdateSources: () => ({ catalogues: [], rapidVersions: undefined }),
}));
vi.mock("@/downloads/DownloadQueueProvider", () => ({
  useDownloadQueue: () => ({
    enqueue: state.enqueue,
    cancel: vi.fn(),
    itemFor: () => null,
  }),
}));
vi.mock("@/downloads/config", () => ({ useWriteRootPath: () => "/dl" }));
vi.mock("@/hub/config", () => ({
  useTrustedHubUrl: () => "https://hub.test",
}));
vi.mock("@/hub/gameIcons", () => ({
  hubIconUrl: () => null,
  useHubGames: () => state.hubGames,
}));
vi.mock("@/hub/assets/tier", () => ({ assetCdnBase: () => null }));
vi.mock("../../branding", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../branding")),
  useBrandingImageState: () => ({ src: undefined, loading: false }),
}));
vi.mock("../../libraryGames", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../libraryGames")),
  installRequest: state.installRequest,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: state.openUrl }));

import { HubGamePreview } from "./HubGamePreview";

afterEach(() => {
  cleanup();
  state.hubGames = [];
  state.enqueue.mockClear();
  state.openUrl.mockClear();
  state.installRequest.mockClear();
  state.fetchFactions.mockReset();
});

beforeEach(() => {
  state.fetchFactions.mockResolvedValue({
    ok: true,
    value: [
      { key: "arm", name: "Arm", tagline: "Robots", description: null },
      { key: "core", name: "Core", tagline: null, description: "Tanks" },
    ],
  });
});

/** Shows where the router is, to see a redirect land. */
function Where() {
  return <p>at {useLocation().pathname}</p>;
}

function renderPreview(shortname: string) {
  render(
    <MemoryRouter>
      <HubGamePreview shortname={shortname} scan={null} />
    </MemoryRouter>,
  );
}

describe("HubGamePreview", () => {
  it("shows the hub's record with Install, which queues the download", async () => {
    renderPreview("MF");
    expect(
      screen.getByRole("heading", { name: "Metal Factions" }),
    ).toBeTruthy();
    expect(screen.getByText("rapid · github · springfiles")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() =>
      expect(state.enqueue).toHaveBeenCalledWith({ request: "mf" }),
    );
  });

  it("opens the game's page on the hub", () => {
    renderPreview("MF");
    fireEvent.click(screen.getByRole("button", { name: "View on hub" }));
    expect(state.openUrl).toHaveBeenCalledWith("https://hub.test/games/MF");
  });

  it("lists the factions the hub describes", async () => {
    renderPreview("MF");
    expect(await screen.findByText("Arm")).toBeTruthy();
    expect(screen.getByText("Robots")).toBeTruthy();
    expect(screen.getByText("Tanks")).toBeTruthy();
    expect(state.fetchFactions).toHaveBeenCalledWith(
      "https://hub.test",
      "MF",
      expect.anything(),
    );
  });

  it("says why the factions could not be read", async () => {
    state.fetchFactions.mockResolvedValue({ ok: false, reason: "Hub down." });
    renderPreview("MF");
    expect(await screen.findByText("Hub down.")).toBeTruthy();
  });

  it("opens the owner's links, leaving out any that are not web addresses", () => {
    renderPreview("MF");
    fireEvent.click(screen.getByRole("button", { name: "Discord" }));
    expect(state.openUrl).toHaveBeenCalledWith("https://discord.test/mf");
    expect(screen.queryByRole("button", { name: "Script" })).toBeNull();
  });

  it("hands over to the full page under the scanned name once installed", () => {
    const ba = games.find((g) => g.id === "ba");
    const name = ba?.installed[0]?.name ?? "";
    expect(name).not.toBe("");
    render(
      <MemoryRouter>
        <HubGamePreview shortname="BA" scan={null} />
        <Where />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(`at /library/games/${encodeURIComponent(name)}`),
    ).toBeTruthy();
  });

  it("waits for the hub's list before saying a game is missing", () => {
    state.hubGames = null;
    renderPreview("nope");
    expect(screen.queryByText(/isn't in the current scan/)).toBeNull();
  });

  it("reports a shortname the hub does not list", () => {
    renderPreview("nope");
    expect(screen.getByText(/isn't in the current scan/)).toBeTruthy();
  });
});
