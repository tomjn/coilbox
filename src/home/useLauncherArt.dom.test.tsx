// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  hub: "https://hub.example" as string | null,
  games: null as { shortname: string; card: string | null }[] | null,
  matcher: null as ((name: string) => boolean) | null,
  contentLaunchers: vi.fn(),
  fetched: [] as string[],
}));
vi.mock("../content/bindings", () => ({
  contentLaunchers: state.contentLaunchers,
}));
vi.mock("../content/branding", () => ({
  useBrandingImage: (urls?: string[]) => {
    if (!urls) return undefined;
    state.fetched.push(...urls);
    return `cache://${urls[0]}`;
  },
}));
vi.mock("../hub/config", () => ({ useTrustedHubUrl: () => state.hub }));
vi.mock("../hub/assets/tier", () => ({
  assetCdnBase: () => "https://assets.example/coilbox-assets/",
}));
vi.mock("../hub/gameIcons", async (importOriginal) => ({
  hubIconUrl: (await importOriginal<typeof import("../hub/gameIcons")>())
    .hubIconUrl,
  useHubGames: () => state.games,
}));
vi.mock("../profile/profile", () => ({ getGameMatcher: () => state.matcher }));

import { forgetLaunchers, useInstalledLaunchers } from "./installedLaunchers";
import { useLauncherArt } from "./useLauncherArt";

const BAR = "https://assets.example/coilbox-assets/games/BYAR/card.webp";
const ZK = "https://assets.example/coilbox-assets/games/ZK/card.webp";

async function art() {
  const { result } = renderHook(() => useLauncherArt());
  await act(async () => {});
  return [...result.current];
}

beforeEach(() => {
  state.hub = "https://hub.example";
  state.games = [
    { shortname: "BYAR", card: BAR },
    { shortname: "ZK", card: ZK },
  ];
  state.matcher = null;
  state.fetched = [];
  state.contentLaunchers
    .mockReset()
    .mockResolvedValue({ launchers: ["bar", "zerok"] });
  forgetLaunchers();
});
afterEach(cleanup);

it("is the hub's card picture for each launcher", async () => {
  expect(await art()).toEqual([
    ["launchers.bar", `cache://${BAR}`],
    ["launchers.zerok", `cache://${ZK}`],
  ]);
});

it("fetches nothing for a launcher that is not installed", async () => {
  state.contentLaunchers.mockResolvedValue({ launchers: ["zerok"] });
  expect(await art()).toEqual([["launchers.zerok", `cache://${ZK}`]]);
  expect(state.fetched).not.toContain(BAR);
});

it.each([
  ["the hub's list has not arrived", () => (state.games = null)],
  ["the hub is switched off", () => (state.hub = null)],
  [
    "the hub has no card picture",
    () => (state.games = [{ shortname: "BYAR", card: null }]),
  ],
  [
    "the address is not one the hub may use",
    () =>
      (state.games = [
        { shortname: "BYAR", card: "https://elsewhere.example/card.webp" },
      ]),
  ],
])("is empty when %s", async (_, given) => {
  given();
  expect(await art()).toEqual([]);
  expect(state.fetched).toEqual([]);
});

it("looks for nothing under a profile's game filter", async () => {
  state.matcher = () => true;
  expect(await art()).toEqual([]);
  expect(state.contentLaunchers).not.toHaveBeenCalled();
});

it("shares one look between everything on the page that asks", async () => {
  renderHook(() => [useInstalledLaunchers(), useLauncherArt()]);
  await act(async () => {});
  expect(state.contentLaunchers).toHaveBeenCalledOnce();
});
