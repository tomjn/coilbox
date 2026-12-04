// @vitest-environment happy-dom
/**
 * Issue #4579: each library state draws a distinct Games card, with its own
 * badge, caption line and action.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_GAMES_INPUT } from "../../fixtures/libraryGames";
import { buildLibrary, type LibraryGame } from "../../library";

// What each picture URL resolves to. A URL missing from the map is still
// loading, and the cached-image hook hands a render's URL straight back.
const pictures = vi.hoisted(() => ({
  hubUrl: null as string | null,
  brandLoading: false,
  resolved: new Map<string, string | undefined>(),
}));
vi.mock("../../branding", () => ({
  useBrandingEntryState: () => ({
    entry: null,
    loading: pictures.brandLoading,
  }),
  useBrandingImageState: (urls?: string[]) => {
    const url = urls?.[0];
    if (!url) return { src: undefined, loading: false };
    return pictures.resolved.has(url)
      ? { src: pictures.resolved.get(url), loading: false }
      : { src: undefined, loading: true };
  },
  useCachedImage: (urls?: string[]) => urls?.[0],
}));
vi.mock("@/hub/config", () => ({
  useTrustedHubUrl: () => pictures.hubUrl,
}));

import { GameCard } from "./GameCard";

afterEach(() => {
  cleanup();
  pictures.hubUrl = null;
  pictures.brandLoading = false;
  pictures.resolved.clear();
});

const { games } = buildLibrary(LIBRARY_GAMES_INPUT);
const byId = (id: string): LibraryGame => {
  const g = games.find((r) => r.id === id);
  if (!g) throw new Error(`no record for ${id}`);
  return g;
};

function renderCard(
  game: LibraryGame,
  extra: Partial<Parameters<typeof GameCard>[0]> = {},
) {
  const handlers = {
    onPlay: vi.fn(),
    onInstall: vi.fn(),
    onUpdate: vi.fn(),
    onCancel: vi.fn(),
  };
  render(
    <MemoryRouter>
      <GameCard game={game} canDownload {...handlers} {...extra} />
    </MemoryRouter>,
  );
  return handlers;
}

const buttons = () =>
  screen.getAllByRole("button").map((b) => b.textContent?.trim());

describe("Games card per state", () => {
  it("installed: Installed badge, version and sources, Play", () => {
    const { onPlay } = renderCard(byId("ba"));
    expect(screen.getByText("Installed")).toBeTruthy();
    expect(screen.getByText("v15.9.8 · rapid")).toBeTruthy();
    expect(buttons()).toEqual(["Play"]);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(onPlay).toHaveBeenCalledOnce();
    expect(screen.getByRole("link")).toBeTruthy();
  });

  it("update: the new version on the badge, Update and Play", () => {
    const { onUpdate } = renderCard(byId("sf"));
    expect(screen.getByText("Update 0.1.87")).toBeTruthy();
    expect(screen.getByText("v0.1.86 installed")).toBeTruthy();
    expect(buttons()).toEqual(["Update", "Play"]);
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it("downloading: Downloading badge, a progress bar and Cancel", () => {
    const { onCancel } = renderCard(byId("zk"));
    expect(screen.getByText("Downloading")).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(buttons()).toEqual(["Cancel"]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("queued: Queued badge and Cancel, with no progress bar", () => {
    renderCard(byId("evo"));
    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(buttons()).toEqual(["Cancel"]);
  });

  it("available: no badge, the source kinds and Install", () => {
    const { onInstall } = renderCard(byId("mf"));
    expect(screen.getByText("rapid · github · springfiles")).toBeTruthy();
    expect(buttons()).toEqual(["Install"]);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    expect(onInstall).toHaveBeenCalledOnce();
    // Not installed, so the card opens the hub preview by shortname.
    expect(
      screen.getByRole("link", { name: "Metal Factions" }).getAttribute("href"),
    ).toBe("/library/games/MF");
  });

  it("local: Local badge, not on the hub, Play", () => {
    renderCard(byId("my test game"));
    expect(screen.getByText("Local")).toBeTruthy();
    expect(screen.getByText("v1.0 · not on the hub")).toBeTruthy();
    expect(buttons()).toEqual(["Play"]);
  });

  it("no source: says so in the destructive colour and offers nothing", () => {
    renderCard(byId("ta"));
    const line = screen.getByText("no download source");
    expect(line.className).toContain("text-destructive");
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

describe("Games card actions", () => {
  it("disables Install with no download folder", () => {
    renderCard(byId("mf"), { canDownload: false });
    expect(
      (screen.getByRole("button", { name: "Install" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows why the last attempt failed", () => {
    renderCard(byId("mf"), { failure: "No usable download source" });
    expect(screen.getByText("No usable download source")).toBeTruthy();
  });

  it("disables Play on a list that has not been checked", () => {
    renderCard(byId("ba"), { playDisabled: true });
    expect(
      (screen.getByRole("button", { name: "Play" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("Games card unit renders", () => {
  const HUB = "https://hub.example";
  const render3 = ["a", "b", "c"].map((n) => ({
    url: `/assets/units/${n}.webp`,
    width: 256,
    height: 256,
    label: n,
  }));
  const withHub = (hub: Partial<NonNullable<LibraryGame["hub"]>>) => {
    const game = byId("mf");
    return {
      ...game,
      hub: { ...(game.hub as NonNullable<LibraryGame["hub"]>), ...hub },
    };
  };
  const renders = () =>
    [...document.querySelectorAll("[data-card-renders] img")].map((i) =>
      i.getAttribute("src"),
    );

  it("draws the renders on a game with no art, the front one last", () => {
    pictures.hubUrl = HUB;
    renderCard(withHub({ card: null, banner: null, card_renders: render3 }));
    expect(renders()).toEqual([
      `${HUB}/assets/units/b.webp`,
      `${HUB}/assets/units/c.webp`,
      `${HUB}/assets/units/a.webp`,
    ]);
  });

  it("prefers the hub banner over the renders", () => {
    pictures.hubUrl = HUB;
    pictures.resolved.set(`${HUB}/banner.webp`, "data:banner");
    renderCard(
      withHub({ card: null, banner: "/banner.webp", card_renders: render3 }),
    );
    expect(renders()).toEqual([]);
    expect(screen.getByRole("img").getAttribute("src")).toBe("data:banner");
  });

  it("waits for a loading banner rather than flashing the renders", () => {
    pictures.hubUrl = HUB;
    renderCard(
      withHub({ card: null, banner: "/banner.webp", card_renders: render3 }),
    );
    expect(renders()).toEqual([]);
  });

  it("waits for the loading screen batch rather than flashing the renders", () => {
    pictures.hubUrl = HUB;
    renderCard(withHub({ card: null, banner: null, card_renders: render3 }), {
      loading: true,
    });
    expect(renders()).toEqual([]);
  });

  it("waits for the branding catalog rather than flashing the renders", () => {
    pictures.hubUrl = HUB;
    pictures.brandLoading = true;
    renderCard(withHub({ card: null, banner: null, card_renders: render3 }));
    expect(renders()).toEqual([]);
  });

  it("falls back to the renders when the banner fails to load", () => {
    pictures.hubUrl = HUB;
    pictures.resolved.set(`${HUB}/banner.webp`, undefined);
    renderCard(
      withHub({ card: null, banner: "/banner.webp", card_renders: render3 }),
    );
    expect(renders()).toHaveLength(3);
  });

  it("drops a render the hub sent without a usable address", () => {
    pictures.hubUrl = HUB;
    renderCard(
      withHub({
        card: null,
        banner: null,
        card_renders: [
          {
            url: "http://evil.example/x.webp",
            width: 1,
            height: 1,
            label: null,
          },
          render3[0],
        ],
      }),
    );
    expect(renders()).toEqual([`${HUB}/assets/units/a.webp`]);
  });
});
