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
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_GAMES_INPUT } from "../../fixtures/libraryGames";
import { buildLibrary } from "../../library";

const state = vi.hoisted(() => ({
  hubGames: [] as unknown[] | null,
  enqueue: vi.fn(),
  openUrl: vi.fn(() => Promise.resolve()),
  installRequest: vi.fn(() => Promise.resolve({ request: "mf" })),
}));

const { games } = buildLibrary(LIBRARY_GAMES_INPUT);

vi.mock("../../useLibrary", () => ({ useLibrary: () => ({ games }) }));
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
});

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
