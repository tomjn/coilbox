// @vitest-environment happy-dom

/**
 * The hub's icons in the lobby server list (issue #5581). A server the hub
 * lists shows its icon. A built-in server takes the hub's name where it
 * differs, a custom server keeps its player's name, and a server the hub does
 * not list, or a hub that cannot be reached, leaves the list as it was.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  fetchHubLobbyServers: vi.fn(),
}));
vi.mock("../../hub/api", () => ({
  fetchHubLobbyServers: hoisted.fetchHubLobbyServers,
}));
vi.mock("../../hub/config", () => ({
  useTrustedHubUrl: () => "https://hub.example",
}));
vi.mock("../../hub/assets/tier", () => ({
  assetCdnBase: () => "https://assets.example/coilbox-assets/",
}));

// The icon is fetched through the Rust image proxy, which is not under test.
vi.mock("@/content/branding", () => ({
  useCachedImage: (urls?: string[]) =>
    urls?.length ? `cache://${urls[0]}` : undefined,
}));

vi.mock("../bindings", () => ({
  lsGetCredential: vi.fn(async () => ({ secret: null })),
  lsStoreCredential: vi.fn(async () => ({})),
  lsDeleteCredential: vi.fn(async () => ({})),
}));
vi.mock("../../multiplayer/bindings", () => ({
  mpTachyonSignOut: vi.fn(async () => ({})),
}));
vi.mock("../../multiplayer/ConsoleDrawer", () => ({
  ConsoleDrawer: () => null,
}));
vi.mock("../RegisterForm", () => ({ RegisterForm: () => null }));
vi.mock("../PasswordRecoveryForm", () => ({
  PasswordRecoveryForm: () => null,
}));
vi.mock("./components/AutojoinChannels", () => ({
  AutojoinChannels: () => null,
}));

const MINE = {
  id: "mine",
  name: "My own name",
  host: "lobby.example.org",
  port: 8200,
  tls: false,
  allowSelfSigned: false,
};
const UNKNOWN = {
  ...MINE,
  id: "unknown",
  name: "Not on the hub",
  host: "x.test",
};

const settings: Record<string, unknown> = {
  "lobbyServers.accounts": { accounts: [] },
  "lobbyServers.servers": { servers: [MINE, UNKNOWN] },
};

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (key: string, initial: unknown) => [
    key in settings ? settings[key] : initial,
    () => {},
  ],
}));

vi.mock("../../multiplayer/store", () => ({
  serverKeyFor: (server: { host: string; port: number }, username: string) =>
    `${username}@${server.host}:${server.port}`,
  useConnection: () => null,
  useMultiplayer: () => ({
    signIn: vi.fn(async () => {}),
    busyKeys: new Set(),
  }),
}));

import { resetHubLobbyServers } from "../../hub/lobbyServers";
import LobbyServersSettings from "./SettingsSection";

const BAR_ICON = "https://hub.example/assets/lobby-servers/2/icon/bar";
const MINE_ICON = "https://hub.example/assets/lobby-servers/9/icon/mine";

const hubList = [
  {
    slug: "bar",
    name: "Beyond All Reason",
    icon: BAR_ICON,
    addresses: [{ host: "server4.beyondallreason.info", port: 8200 }],
  },
  {
    slug: "recoil",
    name: "Recoil on the hub",
    icon: null,
    addresses: [{ host: "lobby.recoilengine.org", port: 8200 }],
  },
  {
    slug: "example",
    name: "Example on the hub",
    icon: MINE_ICON,
    addresses: [{ host: "lobby.example.org", port: 8200 }],
  },
];

/** The row `<li>` that holds a server's name. */
function rowOf(name: string): HTMLElement {
  const li = screen.getByText(name).closest("li");
  if (!li) throw new Error(`no row for ${name}`);
  return li;
}

const iconIn = (row: HTMLElement) =>
  row.querySelector("img")?.getAttribute("src") ?? null;

beforeEach(() => {
  resetHubLobbyServers();
  hoisted.fetchHubLobbyServers.mockReset();
});
afterEach(cleanup);

it("shows the hub's icon beside a built-in and a custom server the hub lists", async () => {
  hoisted.fetchHubLobbyServers.mockResolvedValue({ ok: true, value: hubList });
  render(<LobbyServersSettings />);

  expect(await screen.findByText("Beyond All Reason")).toBeTruthy();
  await vi.waitFor(() =>
    expect(iconIn(rowOf("Beyond All Reason"))).toBe(`cache://${BAR_ICON}`),
  );
  expect(iconIn(rowOf("My own name"))).toBe(`cache://${MINE_ICON}`);
});

it("names a built-in the hub's way, and keeps a custom server's own name", async () => {
  hoisted.fetchHubLobbyServers.mockResolvedValue({ ok: true, value: hubList });
  render(<LobbyServersSettings />);

  expect(await screen.findByText("Recoil on the hub")).toBeTruthy();
  expect(screen.queryByText("Recoil Official")).toBeNull();
  expect(screen.queryByText("Example on the hub")).toBeNull();
  expect(screen.getByText("My own name")).toBeTruthy();
});

it("draws no icon for a server the hub does not list", async () => {
  hoisted.fetchHubLobbyServers.mockResolvedValue({ ok: true, value: hubList });
  render(<LobbyServersSettings />);

  await screen.findByText("Recoil on the hub");
  expect(iconIn(rowOf("Not on the hub"))).toBeNull();
});

it("lists every server as it was when the hub cannot be reached", async () => {
  hoisted.fetchHubLobbyServers.mockResolvedValue({
    ok: false,
    reason: "Could not reach the hub.",
  });
  render(<LobbyServersSettings />);

  await vi.waitFor(() =>
    expect(hoisted.fetchHubLobbyServers).toHaveBeenCalled(),
  );
  expect(screen.getByText("Recoil Official")).toBeTruthy();
  expect(screen.getByText("My own name")).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
});
