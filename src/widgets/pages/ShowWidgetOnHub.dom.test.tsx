// @vitest-environment happy-dom
/**
 * Sending a widget to the hub (issue #5553), with the hub mocked: the games
 * list is a stubbed `fetch`, and the account and add commands are stubbed IPC.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetHubAccounts } from "@/hub/account";
import type { WidgetRow } from "../widgetList";

const HUB = "https://hub.example";
const SOURCE = "https://example.com/unit_ranges.lua";
const PAGE = `${HUB}/widget/abc`;

const hub = vi.hoisted(() => ({
  signedIn: true,
  answer: { status: 201, body: {} as unknown },
  sent: [] as unknown[],
  opened: [] as string[],
}));

vi.mock("@tauri-apps/api/core", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@tauri-apps/api/core")),
  invoke: async (command: string, args: Record<string, unknown>) => {
    const ok = (data: unknown) => ({ success: true, data });
    switch (command) {
      case "plugin:coilbox-hub|hub_account":
        return ok({ signedIn: hub.signedIn, account: null, problem: null });
      case "plugin:coilbox-hub|hub_providers":
        return ok({ providers: ["discord"] });
      case "plugin:coilbox-hub|hub_sign_in":
        return ok({ account: null, problem: null });
      case "plugin:coilbox-hub|hub_publish_widget":
        hub.sent.push(args);
        return ok(hub.answer);
      default:
        throw new Error(`unexpected command ${command}`);
    }
  },
}));
vi.mock("@/hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/config")),
  useHubUrl: () => HUB,
}));
vi.mock("@/home/navItem", () => ({
  openExternal: (url: string) => hub.opened.push(url),
}));

const { ShowWidgetOnHub } = await import("./ShowWidgetOnHub");

const row: WidgetRow = {
  root: "/home/player/.spring",
  caseSensitive: false,
  path: "LuaUI/Widgets/unit_ranges.lua",
  folder: "LuaUI/Widgets",
  nested: false,
  coilbox: false,
  givesOrders: false,
  updateUrl: SOURCE,
  sha256: "aaa",
  info: {
    name: "Unit ranges",
    desc: "Draws weapon ranges",
    author: "Someone",
    license: "GPLv2",
    previousNames: [],
  },
  error: null,
  loadedBy: [],
  switch: { kind: "ready", name: "Unit ranges", previousNames: [] },
};

const listed = (shortname: string, title: string) => ({
  shortname,
  title,
  downloads: [],
});

const show = () => render(<ShowWidgetOnHub row={row} sourceUrl={SOURCE} />);

const GAME_QUESTION = "Does this widget need a specific game?";
const openGames = async () =>
  fireEvent.click(await screen.findByRole("button", { name: GAME_QUESTION }));
const tick = (name: string) => screen.findByRole("checkbox", { name });
const sendButton = () =>
  screen.getByRole("button", { name: "Send to hub" }) as HTMLButtonElement;
const send = async () => {
  await screen.findByRole("button", { name: "Send to hub" });
  await waitFor(() => expect(sendButton().disabled).toBe(false));
  fireEvent.click(sendButton());
};
const listing = (games: string[]) => ({
  hubUrl: HUB,
  listing: {
    source_url: SOURCE,
    games,
    title: "Unit ranges",
    description: "Draws weapon ranges",
    author: "Someone",
    licence: "GPLv2",
  },
});

beforeEach(() => {
  forgetHubAccounts();
  hub.signedIn = true;
  hub.answer = { status: 201, body: { id: "abc", page_url: PAGE } };
  hub.sent = [];
  hub.opened = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        format: "coilbox-hub-games",
        version: 1,
        games: [
          listed("Metal Factions", "Metal Factions"),
          listed("byar", "Beyond All Reason"),
        ],
      }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ShowWidgetOnHub", () => {
  it("sends what GetInfo says with no games, the game question left closed", async () => {
    show();
    const question = await screen.findByRole("button", { name: GAME_QUESTION });
    expect(question.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox")).toBeNull();
    await send();

    await screen.findByText("Added to the Coilbox hub.");
    expect(hub.sent).toEqual([listing([])]);
    fireEvent.click(screen.getByRole("button", { name: "View on the hub" }));
    expect(hub.opened).toEqual([PAGE]);
  });

  it("shows the games unticked once the question is opened, and sends the ones ticked", async () => {
    show();
    await openGames();
    const mf = await tick("Metal Factions");
    const bar = await tick("Beyond All Reason");
    expect(mf.getAttribute("aria-checked")).toBe("false");
    expect(bar.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(bar);
    await send();

    await screen.findByText("Added to the Coilbox hub.");
    expect(hub.sent).toEqual([listing(["byar"])]);
  });

  it("shows the hub's reason for a refusal and lets it be sent again", async () => {
    hub.answer = {
      status: 422,
      body: { error: "The file has no @updateURL line.", reason: "no_header" },
    };
    show();
    await send();

    await screen.findByText("The file has no @updateURL line.");
    expect(
      screen.queryByRole("button", { name: "View on the hub" }),
    ).toBeNull();
    expect(sendButton().disabled).toBe(false);
  });

  it("links to the listing that already has the address", async () => {
    hub.answer = {
      status: 409,
      body: {
        error: "Another listing already has that address.",
        reason: "duplicate",
        widget: { id: "abc", page_url: PAGE },
      },
    };
    show();
    await send();

    await screen.findByText("Another listing already has that address.");
    fireEvent.click(screen.getByRole("button", { name: "View on the hub" }));
    expect(hub.opened).toEqual([PAGE]);
  });

  it("does not open a page address that is not on the hub", async () => {
    hub.answer = {
      status: 201,
      body: { id: "abc", page_url: "https://elsewhere.example/widget/abc" },
    };
    show();
    await send();

    await screen.findByText("Added to the Coilbox hub.");
    expect(
      screen.queryByRole("button", { name: "View on the hub" }),
    ).toBeNull();
  });

  it("asks a signed out player to sign in before offering the send", async () => {
    hub.signedIn = false;
    show();
    const signIn = await screen.findByRole("button", {
      name: "Sign in with Discord",
    });
    expect(screen.queryByRole("button", { name: "Send to hub" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    fireEvent.click(signIn);
    await screen.findByRole("button", { name: "Send to hub" });
    expect(hub.sent).toEqual([]);
  });
});
