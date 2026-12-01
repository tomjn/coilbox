// @vitest-environment happy-dom
/**
 * "Claim my hub player page" in the lobby account settings (issue #5580), with
 * the hub mocked at the IPC boundary. It shows only while signed in to the hub
 * and connected to the lobby server as the login, and it words the hub's three
 * answers.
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

const HUB = "https://hub.example";
const PAGE = `${HUB}/players/example/4001`;
const KEY = "alice@lobby.example.org:8200";

const hub = vi.hoisted(() => ({
  signedIn: true,
  answer: { status: 200, body: {} as unknown },
  sent: [] as Record<string, unknown>[],
  opened: [] as string[],
}));

interface Conn {
  live: boolean;
  direct: boolean;
  mirror: {
    state: { myUsername: string | null; users: Record<string, unknown> } | null;
  };
}

const lobby = vi.hoisted(() => ({ connection: null as unknown }));

vi.mock("@tauri-apps/api/core", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@tauri-apps/api/core")),
  invoke: async (command: string, args: Record<string, unknown>) => {
    const ok = (data: unknown) => ({ success: true, data });
    switch (command) {
      case "plugin:coilbox-hub|hub_account":
        return ok({ signedIn: hub.signedIn, account: null, problem: null });
      case "plugin:coilbox-hub|hub_claim_player_page":
        hub.sent.push(args);
        return ok(hub.answer);
      default:
        throw new Error(`unexpected command ${command}`);
    }
  },
}));
vi.mock("@/hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/config")),
  useTrustedHubUrl: () => HUB,
}));
vi.mock("@/home/navItem", () => ({
  openExternal: (url: string) => hub.opened.push(url),
}));
vi.mock("../../../multiplayer/store", () => ({
  useConnection: (key: string | null) =>
    key === KEY ? lobby.connection : null,
}));

const { ClaimHubPage } = await import("./ClaimHubPage");

function connected(patch: Partial<Conn> = {}, userId = "4001"): Conn {
  return {
    live: true,
    direct: false,
    mirror: {
      state: {
        myUsername: "alice",
        users: {
          alice: { name: "alice", userId },
          bob: { name: "bob", userId: "9999" },
        },
      },
    },
    ...patch,
  };
}

const CLAIM = "Claim my hub player page";
const show = () => render(<ClaimHubPage serverKey={KEY} />);
const claimButton = () => screen.queryByRole("button", { name: CLAIM });

beforeEach(() => {
  forgetHubAccounts();
  hub.signedIn = true;
  hub.answer = { status: 200, body: {} };
  hub.sent = [];
  hub.opened = [];
  lobby.connection = connected();
});

afterEach(() => {
  cleanup();
});

describe("when it is offered", () => {
  it("shows when signed in to the hub and connected to the lobby server", async () => {
    show();
    expect(await screen.findByRole("button", { name: CLAIM })).toBeTruthy();
  });

  it("does not show when signed out of the hub", async () => {
    hub.signedIn = false;
    show();
    await waitFor(() => expect(hub.sent).toEqual([]));
    await new Promise((r) => setTimeout(r, 0));
    expect(claimButton()).toBeNull();
  });

  it("does not show without a live connection", async () => {
    lobby.connection = null;
    show();
    await new Promise((r) => setTimeout(r, 0));
    expect(claimButton()).toBeNull();

    cleanup();
    lobby.connection = connected({ live: false });
    show();
    await new Promise((r) => setTimeout(r, 0));
    expect(claimButton()).toBeNull();
  });

  it("does not show in a direct room, which has no lobby account", async () => {
    lobby.connection = connected({ direct: true });
    show();
    await new Promise((r) => setTimeout(r, 0));
    expect(claimButton()).toBeNull();
  });

  it("does not show when the server gave the login no account number", async () => {
    lobby.connection = connected({}, "0");
    show();
    await new Promise((r) => setTimeout(r, 0));
    expect(claimButton()).toBeNull();
  });
});

describe("claiming", () => {
  it("sends the server's host and port and the signed in login's own account", async () => {
    hub.answer = { status: 200, body: { state: "claimed", page: PAGE } };
    show();
    fireEvent.click(await screen.findByRole("button", { name: CLAIM }));
    await screen.findByText("Claimed. This is your hub page.");

    expect(hub.sent).toEqual([
      {
        hubUrl: HUB,
        claim: { host: "lobby.example.org", port: 8200, account: 4001 },
      },
    ]);
  });

  it("links a claimed page and its privacy settings on the hub", async () => {
    hub.answer = { status: 200, body: { state: "claimed", page: PAGE } };
    show();
    fireEvent.click(await screen.findByRole("button", { name: CLAIM }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open the page and its privacy settings",
      }),
    );

    expect(hub.opened).toEqual([PAGE]);
    expect(claimButton()).toBeNull();
  });

  it("says a claim somebody else holds is waiting for a moderator", async () => {
    hub.answer = { status: 200, body: { state: "waiting", page: PAGE } };
    show();
    fireEvent.click(await screen.findByRole("button", { name: CLAIM }));

    await screen.findByText("Waiting for a moderator to approve this claim.");
    expect(
      screen.getByRole("button", {
        name: "Open the page and its privacy settings",
      }),
    ).toBeTruthy();
  });

  it("shows the hub's own reason for a refusal and allows another try", async () => {
    hub.answer = {
      status: 404,
      body: { error: "The hub does not know a lobby server at that address." },
    };
    show();
    fireEvent.click(await screen.findByRole("button", { name: CLAIM }));

    await screen.findByText(
      "The hub does not know a lobby server at that address.",
    );
    expect(claimButton()).not.toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Open the page and its privacy settings",
      }),
    ).toBeNull();
  });

  it("forgets a result when the login becomes a different account", async () => {
    hub.answer = { status: 200, body: { state: "claimed", page: PAGE } };
    const view = show();
    fireEvent.click(await screen.findByRole("button", { name: CLAIM }));
    await screen.findByText("Claimed. This is your hub page.");

    lobby.connection = connected({}, "4002");
    view.rerender(<ClaimHubPage serverKey={KEY} />);

    expect(await screen.findByRole("button", { name: CLAIM })).toBeTruthy();
    expect(screen.queryByText("Claimed. This is your hub page.")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Open the page and its privacy settings",
      }),
    ).toBeNull();
  });

  it("does not open a page that is not on the hub", async () => {
    hub.answer = {
      status: 200,
      body: { state: "claimed", page: "https://evil.example/players/x/4001" },
    };
    show();
    fireEvent.click(await screen.findByRole("button", { name: CLAIM }));
    await screen.findByText("Claimed. This is your hub page.");

    expect(
      screen.queryByRole("button", {
        name: "Open the page and its privacy settings",
      }),
    ).toBeNull();
  });
});
