// @vitest-environment happy-dom

/** The welcome page's Launchers group, drawn where the grid draws it. */

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const content = vi.hoisted(() => ({
  contentLaunchers: vi.fn(),
  contentLauncherStart: vi.fn(),
}));
vi.mock("../content/bindings", () => content);
vi.mock("../play/bindings", () => ({ playOaLaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const state = vi.hoisted(() => ({
  matcher: null as ((name: string) => boolean) | null,
  groups: [] as string[],
}));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (_key: string, initial: unknown) => [initial, () => {}],
  useFrame: () => ({
    nav: state.groups.map((id) => ({
      id,
      label: id,
      items: [{ id: `${id}.page`, label: `${id} page`, to: `/${id}` }],
    })),
  }),
  useTheme: () => ({ resolved: "dark", accent: "default" }),
}));
vi.mock("../profile/profile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/profile")>()),
  getGameMatcher: () => state.matcher,
}));

import { publishArtOverrides, resetArtOverrides } from "./artOverride";
import { forgetLaunchers } from "./installedLaunchers";
import ToolCards from "./zones/ToolCards";

async function show() {
  await act(async () => {
    render(
      <I18nProvider i18n={i18n}>
        <MemoryRouter>
          <ToolCards />
        </MemoryRouter>
      </I18nProvider>,
    );
  });
}

const bar = () => screen.queryByRole("button", { name: /beyond all reason/i });
const zerok = () => screen.queryByRole("button", { name: /zero-k/i });
const headings = () =>
  screen.getAllByRole("heading").map((heading) => heading.textContent);

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  state.matcher = null;
  state.groups = ["home", "play", "library"];
  content.contentLaunchers
    .mockReset()
    .mockResolvedValue({ launchers: ["bar", "zerok"] });
  content.contentLauncherStart.mockReset().mockResolvedValue({});
  forgetLaunchers();
});
afterEach(() => {
  cleanup();
  resetArtOverrides();
});

it("follows the Play group", async () => {
  await show();
  expect(headings()).toEqual(["home", "play", "Launchers", "library"]);
});

it("is still drawn when a distribution has hidden Play", async () => {
  state.groups = ["library", "settings"];
  await show();
  expect(headings()).toEqual(["library", "Launchers", "settings"]);
});

it("has a card for each launcher installed, and none for the others", async () => {
  content.contentLaunchers.mockResolvedValue({ launchers: ["zerok"] });
  await show();
  expect(zerok()).not.toBeNull();
  expect(bar()).toBeNull();
});

it("starts the launcher whose card is pressed", async () => {
  await show();
  fireEvent.click(bar() as HTMLElement);
  await waitFor(() =>
    expect(content.contentLauncherStart).toHaveBeenCalledExactlyOnceWith({
      launcher: "bar",
    }),
  );
});

it("shows why a launcher did not start, until the next press", async () => {
  content.contentLauncherStart.mockRejectedValueOnce(
    new Error(
      JSON.stringify({
        code: "content.launcher.not_installed",
        params: {},
        fallback: "It is no longer installed.",
      }),
    ),
  );
  await show();
  fireEvent.click(zerok() as HTMLElement);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "It is no longer installed.",
  );
  fireEvent.click(zerok() as HTMLElement);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("keeps the other cards when the search fails", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  content.contentLaunchers.mockRejectedValue(new Error("no"));
  await show();
  expect(headings()).toContain("Launchers");
  expect(bar()).toBeNull();
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});

it("is hidden, and looks for nothing, under a profile's game filter", async () => {
  state.matcher = (name) => name === "Splinter Faction";
  await show();
  expect(headings()).toEqual(["home", "play", "library"]);
  expect(content.contentLaunchers).not.toHaveBeenCalled();
});

it("draws a short row only when no card in it has a picture", async () => {
  publishArtOverrides(new Map([["launchers.bar", false]]));
  await show();
  expect(bar()?.innerHTML).toContain("min-h-28");
  cleanup();
  publishArtOverrides(
    new Map([
      ["launchers.bar", false],
      ["launchers.zerok", false],
    ]),
  );
  await show();
  expect(bar()?.innerHTML).not.toContain("min-h-28");
});
