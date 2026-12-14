// @vitest-environment happy-dom

/**
 * A picker tile offers a newer version of its game, and the host form says
 * when the battle would run on an old one (issue #5998). The skirmish and
 * battle room game cards offer the same update.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameItem } from "@/content/bindings";
import type { LibraryGame } from "@/content/library";

const enqueue = vi.fn();
let libraryGames: LibraryGame[] = [];

vi.mock("@/game-updates/GameUpdatesProvider", () => ({
  useGameUpdatesIfAny: () => ({
    libraryGames,
    updateAvailable: false,
    installing: false,
    release: null,
    installError: null,
    install: vi.fn(),
  }),
}));
vi.mock("@/downloads/DownloadQueueProvider", () => ({
  useDownloadQueue: () => ({ enqueue }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRootPath: () => "/downloads",
}));
vi.mock("@/content/libraryGames", () => ({
  updateRequest: async (g: LibraryGame) => ({ kind: "file", label: g.title }),
}));

vi.mock("@/content/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/content/config")>()),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
}));

const { GamePickerGrid } = await import("./GamePickerGrid");
const { GameSelectCard } = await import("./GameSelectCard");
const { BattleGameCard } = await import("@/multiplayer/battle/BattleGameCard");
const { GameVersionNotice } = await import(
  "@/multiplayer/battles/GameVersionNotice"
);

afterEach(cleanup);
beforeEach(() => {
  enqueue.mockReset();
  libraryGames = [];
});

const game = (name: string, version: string): GameItem => ({
  name,
  primaryArchive: { name: `${name}.sdz` } as GameItem["primaryArchive"],
  dependencyArchives: [],
  info: { shortname: name.split(" ")[0], version },
});

const alpha = game("Alpha 2.0", "2.0");
const beta = game("Beta 5", "5");

const record = (installed: GameItem, version: string): LibraryGame => ({
  id: installed.info.shortname,
  title: installed.info.shortname,
  state: "update",
  installed: [installed],
  sources: [],
  update: { version } as LibraryGame["update"],
});

function renderGrid() {
  render(
    <GamePickerGrid
      games={[alpha, beta]}
      headers={new Map()}
      selectedName=""
      onSelect={() => {}}
    />,
  );
}

describe("GamePickerGrid updates", () => {
  it("offers an update on the tile of a game that has one", () => {
    libraryGames = [record(alpha, "3.0")];
    renderGrid();
    expect(
      screen.getAllByRole("button", { name: /Update to v3\.0/ }),
    ).toHaveLength(1);
  });

  it("offers nothing when no game has an update", () => {
    renderGrid();
    expect(screen.queryByRole("button", { name: /Update/ })).toBeNull();
  });

  it("puts the update on the download queue", async () => {
    libraryGames = [record(alpha, "3.0")];
    renderGrid();
    fireEvent.click(screen.getByRole("button", { name: /Update to v3\.0/ }));
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue).toHaveBeenCalledWith({ kind: "file", label: "Alpha" });
  });

  it("shows the update as running while it downloads", () => {
    libraryGames = [{ ...record(alpha, "3.0"), state: "downloading" }];
    renderGrid();
    const button = screen.getByRole("button", { name: /Updating/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("GameVersionNotice", () => {
  it("offers the update for the chosen game", () => {
    libraryGames = [record(alpha, "3.0")];
    render(
      <GameVersionNotice
        games={[alpha]}
        gameName="Alpha 2.0"
        onPick={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Update to v3\.0/ }),
    ).toBeTruthy();
  });

  it("switches to the newest installed version", () => {
    const onPick = vi.fn();
    const newer = game("Alpha 3.0", "3.0");
    render(
      <GameVersionNotice
        games={[alpha, newer]}
        gameName="Alpha 2.0"
        onPick={onPick}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use v3.0" }));
    expect(onPick).toHaveBeenCalledWith("Alpha 3.0");
  });

  it("says nothing on the newest version with no update", () => {
    const { container } = render(
      <GameVersionNotice
        games={[alpha]}
        gameName="Alpha 2.0"
        onPick={() => {}}
      />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("game cards in setup and battle rooms", () => {
  it("offers the update on the skirmish game card", async () => {
    libraryGames = [record(alpha, "3.0")];
    render(
      <GameSelectCard
        game={alpha}
        games={[alpha]}
        headers={new Map()}
        onSelectGame={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Update to v3\.0/ }));
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
  });

  it("offers the update on the battle room game card", () => {
    libraryGames = [record(alpha, "3.0")];
    render(
      <BattleGameCard
        enginePath={undefined}
        dataDir={undefined}
        game={alpha}
        gameName="Alpha 2.0"
      />,
    );
    expect(
      screen.getByRole("button", { name: /Update to v3\.0/ }),
    ).toBeTruthy();
  });

  it("offers nothing on a battle game that is not installed", () => {
    libraryGames = [record(alpha, "3.0")];
    render(
      <BattleGameCard
        enginePath={undefined}
        dataDir={undefined}
        game={undefined}
        gameName="Alpha 2.0"
      />,
    );
    expect(screen.queryByRole("button", { name: /Update/ })).toBeNull();
  });
});
