// @vitest-environment happy-dom

/**
 * The Open Annihilation welcome card (issues #4945 and #4966), drawn where the
 * home page draws it: in the Launchers group of the tool grid.
 */

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const MAC_OA = {
  path: "/Applications/Open Annihilation.app/Contents/MacOS/open-annihilation",
  version: "Open Annihilation 0.8.9 (macos-universal arm64, 9eb18ad4)",
};

const bindings = vi.hoisted(() => ({ playOaLaunch: vi.fn() }));
vi.mock("../play/bindings", () => bindings);
vi.mock("../content/bindings", () => ({
  contentLaunchers: async () => ({ launchers: [] }),
}));

const opener = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => opener);

// The real Channel needs the Tauri bridge, which a test has no window for.
const channels = vi.hoisted(() => ({ made: 0 }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor() {
      channels.made += 1;
    }
  },
}));

const state = vi.hoisted(() => ({
  program: null as { path: string; version: string } | null,
  matcher: null as ((name: string) => boolean) | null,
}));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (_key: string, initial: unknown) => [
    state.program ?? initial,
    () => {},
  ],
  useFrame: () => ({
    nav: [
      {
        id: "play",
        label: "Play",
        items: [{ id: "play.skirmish", label: "Skirmish", to: "/play" }],
      },
      {
        id: "multiplayer",
        label: "Multiplayer",
        items: [
          { id: "multiplayer.battles", label: "Battles", to: "/battles" },
        ],
      },
    ],
  }),
  useTheme: () => ({ resolved: "dark", accent: "default" }),
}));
vi.mock("../profile/profile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/profile")>()),
  getGameMatcher: () => state.matcher,
}));

import { publishArtOverrides, resetArtOverrides } from "./artOverride";
import oaPicture from "./images/open-annihilation.webp";
import { OA_CARD_ID } from "./openAnnihilationArt";
import ToolCards from "./zones/ToolCards";

/** What a Rust `UiError` looks like once it reaches a rejected promise. */
const refusal = (text: string) =>
  new Error(JSON.stringify({ code: "oa.refused", params: {}, fallback: text }));

function show() {
  return render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <ToolCards />
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  state.program = null;
  state.matcher = null;
  channels.made = 0;
  bindings.playOaLaunch.mockReset().mockResolvedValue({});
  opener.openUrl.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  resetArtOverrides();
});

/** The group a heading belongs to: its section. */
const groupOf = (name: string) =>
  screen.getByRole("heading", { name }).parentElement
    ?.parentElement as HTMLElement;

it("starts Open Annihilation with no arguments of its own when the program is set", async () => {
  state.program = MAC_OA;
  show();
  fireEvent.click(
    screen.getByRole("button", { name: /play open annihilation/i }),
  );
  await waitFor(() => expect(bindings.playOaLaunch).toHaveBeenCalledOnce());
  const call = bindings.playOaLaunch.mock.calls[0][0];
  expect(call.executable).toBe(MAC_OA.path);
  expect(call.args).toEqual([]);
  expect(call.runId).toEqual(expect.any(String));
  expect(opener.openUrl).not.toHaveBeenCalled();
});

it("gives each launch its own channel and run id", async () => {
  state.program = MAC_OA;
  show();
  const card = screen.getByRole("button", { name: /play open annihilation/i });
  fireEvent.click(card);
  fireEvent.click(card);
  await waitFor(() => expect(bindings.playOaLaunch).toHaveBeenCalledTimes(2));
  const [first, second] = bindings.playOaLaunch.mock.calls.map((c) => c[0]);
  expect(channels.made).toBe(2);
  expect(first.onEvent).not.toBe(second.onEvent);
  expect(first.runId).not.toBe(second.runId);
});

it("opens Core Prime in the browser when no program is set", async () => {
  show();
  fireEvent.click(
    screen.getByRole("button", { name: /get open annihilation/i }),
  );
  await waitFor(() =>
    expect(opener.openUrl).toHaveBeenCalledWith("https://play.coreprime.net"),
  );
  expect(bindings.playOaLaunch).not.toHaveBeenCalled();
});

it("shows the message when the launch is refused, and clears it on the next press", async () => {
  state.program = MAC_OA;
  bindings.playOaLaunch.mockRejectedValueOnce(
    refusal("Open Annihilation is already running."),
  );
  show();
  const card = screen.getByRole("button", { name: /play open annihilation/i });
  fireEvent.click(card);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("Open Annihilation is already running.");

  fireEvent.click(card);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(bindings.playOaLaunch).toHaveBeenCalledTimes(2);
});

it.each([
  ["set", MAC_OA],
  ["not set", null],
])(
  "is hidden by a profile narrowed to a game when the program is %s",
  (_, program) => {
    state.program = program;
    state.matcher = (name) => name === "Splinter Faction";
    show();
    expect(screen.getByText("Battles")).toBeTruthy();
    expect(screen.queryByText(/open annihilation/i)).toBeNull();
  },
);

it("is a link chip in the links card, with no card or picture, when the program is not set", () => {
  show();
  const chip = screen.getByRole("button", { name: /get open annihilation/i });
  expect(chip.closest("[data-link-card]")).not.toBeNull();
  expect(chip.closest("[data-tool-card]")).toBeNull();
  expect(chip.querySelector("img")).toBeNull();
  expect(
    groupOf("Launchers").querySelector(`img[src="${oaPicture}"]`),
  ).toBeNull();
});

it("is a card with no link chip when the program is set", () => {
  state.program = MAC_OA;
  show();
  const card = screen.getByRole("button", { name: /play open annihilation/i });
  expect(card.hasAttribute("data-tool-card")).toBe(true);
  expect(
    screen.queryByRole("button", { name: /get open annihilation/i }),
  ).toBeNull();
  expect(groupOf("Launchers").querySelector("[data-link-card]")).toBeNull();
});

it("switches between the link and the card when the program is set or cleared", () => {
  const view = show();
  expect(
    screen.queryByRole("button", { name: /get open annihilation/i }),
  ).not.toBeNull();

  state.program = MAC_OA;
  view.rerender(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <ToolCards />
      </MemoryRouter>
    </I18nProvider>,
  );
  expect(
    screen.queryByRole("button", { name: /get open annihilation/i }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: /play open annihilation/i }),
  ).not.toBeNull();

  state.program = null;
  view.rerender(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <ToolCards />
      </MemoryRouter>
    </I18nProvider>,
  );
  expect(
    screen.queryByRole("button", { name: /play open annihilation/i }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: /get open annihilation/i }),
  ).not.toBeNull();
});

it("sits in the Launchers group, not the Play group", () => {
  show();
  expect(groupOf("Launchers").textContent).toContain("Get Open Annihilation");
  expect(groupOf("Play").textContent).toContain("Skirmish");
  expect(groupOf("Play").textContent).not.toContain("Open Annihilation");
});

const picture = () =>
  screen
    .getByRole("button", { name: /open annihilation/i })
    .querySelector("img");

it("uses the supplied picture as its art when the program is set", () => {
  state.program = MAC_OA;
  show();
  expect(picture()?.getAttribute("src")).toBe(oaPicture);
});

it("lets a distribution's art for the card replace the picture", () => {
  state.program = MAC_OA;
  publishArtOverrides(new Map([[OA_CARD_ID, "/profile/oa.png"]]));
  show();
  expect(picture()?.getAttribute("src")).toBe("/profile/oa.png");
});

it("lets a distribution switch the picture off", () => {
  state.program = MAC_OA;
  publishArtOverrides(new Map([[OA_CARD_ID, false]]));
  show();
  expect(picture()).toBeNull();
});
