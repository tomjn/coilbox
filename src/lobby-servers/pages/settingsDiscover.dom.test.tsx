// @vitest-environment happy-dom

/**
 * Finding and adding the lobby servers the hub lists (issue #5582). The
 * Discover list holds the hub's servers the player has not added. One click adds
 * one as a custom server with the hub's host, port and TLS, then offers to sign
 * in or register. Built-in servers are not offered.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  fetchHubLobbyServers: vi.fn(),
  openUrl: vi.fn(async (_url: string) => {}),
}));
vi.mock("../../hub/api", () => ({
  fetchHubLobbyServers: hoisted.fetchHubLobbyServers,
}));
vi.mock("../../hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../hub/config")),
  useTrustedHubUrl: () => "https://hub.example",
}));
vi.mock("../../hub/assets/tier", () => ({
  assetCdnBase: () => "https://assets.example/coilbox-assets/",
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: hoisted.openUrl }));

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
/** The register form, reduced to the server it starts on. */
vi.mock("../RegisterForm", () => ({
  RegisterForm: ({ defaultServerId }: { defaultServerId?: string }) => (
    <p>Register on {defaultServerId}</p>
  ),
}));
vi.mock("../PasswordRecoveryForm", () => ({
  PasswordRecoveryForm: () => null,
}));
vi.mock("./components/AutojoinChannels", () => ({
  AutojoinChannels: () => null,
}));
// Radix Select cannot be driven in happy-dom, so stand in a native one.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    options,
  }: {
    value: string;
    options: { value: string; label: string }[];
  }) => (
    <select aria-label="Server" value={value} onChange={() => {}}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("../../multiplayer/store", () => ({
  serverKeyFor: (server: { host: string; port: number }, username: string) =>
    `${username}@${server.host}:${server.port}`,
  useConnection: () => null,
  useMultiplayer: () => ({
    signIn: vi.fn(async () => {}),
    busyKeys: new Set<string>(),
  }),
}));

const { PersistentStoreProvider } = await import("@picoframe/frame");
const { installSettingsStorage, memorySettingsStorage, readStoredSetting } =
  await import("@/lib/storedSetting");
const { resetHubLobbyServers } = await import("../../hub/lobbyServers");
const { default: LobbyServersSettings } = await import("./SettingsSection");
type LobbyServer = import("../config").LobbyServer;

const SERVERS_KEY = "lobbyServers.servers";

const MINE: LobbyServer = {
  id: "mine",
  name: "My own name",
  host: "added.example.org",
  port: 8200,
  tls: false,
  allowSelfSigned: false,
};

const EXAMPLE_ICON = "https://hub.example/assets/lobby-servers/3/icon/ex";

const address = (over: Record<string, unknown> = {}) => ({
  host: "lobby.example.org",
  port: 8200,
  protocol: "tasserver",
  tls: "none",
  selfSigned: false,
  ...over,
});

const hubServer = (over: Record<string, unknown>) => ({
  slug: "x",
  name: "X",
  description: null,
  page: null,
  icon: null,
  addresses: [address()],
  games: [],
  ...over,
});

const hubList = [
  hubServer({
    slug: "bar",
    name: "Beyond All Reason on the hub",
    addresses: [address({ host: "server4.beyondallreason.info" })],
  }),
  hubServer({
    slug: "added",
    name: "Already added",
    addresses: [address({ host: "added.example.org" })],
  }),
  hubServer({
    slug: "example",
    name: "Example Server",
    description: "A server for examples.",
    page: "https://hub.example/servers/example",
    icon: EXAMPLE_ICON,
    addresses: [
      address({
        host: "lobby.example.org",
        port: 443,
        protocol: "tachyon",
        tls: "direct",
      }),
      address({ host: "lobby.example.org", port: 8201, tls: "direct" }),
    ],
    games: [
      { name: "Example Game", shortname: "example" },
      { name: "Other Game", shortname: null },
    ],
  }),
  hubServer({
    slug: "signed",
    name: "Signed Server",
    addresses: [
      address({
        host: "signed.example.org",
        port: 8201,
        tls: "stls",
        selfSigned: true,
      }),
    ],
  }),
  hubServer({
    slug: "tachyon-only",
    name: "Tachyon Only",
    addresses: [
      address({
        host: "t.example.org",
        port: 443,
        protocol: "tachyon",
        tls: "direct",
      }),
    ],
    page: "https://evil.example/servers/tachyon-only",
  }),
];

let storage = memorySettingsStorage();

function show() {
  storage.set("lobbyServers.accounts", JSON.stringify({ accounts: [] }));
  storage.set(SERVERS_KEY, JSON.stringify({ servers: [MINE] }));
  return render(
    <PersistentStoreProvider storage={storage}>
      <LobbyServersSettings />
    </PersistentStoreProvider>,
  );
}

const storedServers = () =>
  readStoredSetting<{ servers: LobbyServer[] }>(SERVERS_KEY, { servers: [] })
    .servers;

/** The Discover list's row for a hub server. */
function discoverRow(name: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: "Discover servers" });
  const row = within(heading.parentElement as HTMLElement)
    .getByText(name)
    .closest("li");
  if (!row) throw new Error(`no Discover row for ${name}`);
  return row;
}

const inDiscover = (name: string) => {
  const heading = screen.queryByRole("heading", { name: "Discover servers" });
  return heading
    ? within(heading.parentElement as HTMLElement).queryByText(name)
    : null;
};

/** The open drawer with this title. */
function drawer(title: string) {
  const aside = screen
    .queryAllByRole("heading", { name: title })
    .map((h) => h.closest("aside"))
    .find((a) => a != null && !a.hasAttribute("inert"));
  if (!aside) throw new Error(`no open drawer titled ${title}`);
  return within(aside);
}

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  resetHubLobbyServers();
  hoisted.fetchHubLobbyServers.mockReset();
  hoisted.openUrl.mockClear();
  hoisted.fetchHubLobbyServers.mockResolvedValue({ ok: true, value: hubList });
});
afterEach(cleanup);

it("lists the hub's servers the player has not added, with icon, description and games", async () => {
  show();

  await screen.findByText("Example Server");
  const row = discoverRow("Example Server");
  expect(within(row).getByText("A server for examples.")).toBeTruthy();
  expect(within(row).getByText("Games: Example Game, Other Game")).toBeTruthy();
  await waitFor(() =>
    expect(row.querySelector("img")?.getAttribute("src")).toBe(
      `cache://${EXAMPLE_ICON}`,
    ),
  );
  expect(inDiscover("Tachyon Only")).toBeTruthy();
});

it("leaves out a built-in server and one the player has added", async () => {
  show();

  await screen.findByText("Example Server");
  expect(inDiscover("Beyond All Reason on the hub")).toBeNull();
  expect(inDiscover("Already added")).toBeNull();
});

it("shows no Discover list when the hub cannot be reached", async () => {
  hoisted.fetchHubLobbyServers.mockResolvedValue({
    ok: false,
    reason: "Could not reach the hub.",
  });
  show();

  await waitFor(() => expect(hoisted.fetchHubLobbyServers).toHaveBeenCalled());
  expect(screen.getByText("Spring Official")).toBeTruthy();
  expect(
    screen.queryByRole("heading", { name: "Discover servers" }),
  ).toBeNull();
});

it("adds a server as a custom one with the hub's address and TLS, and it leaves Discover", async () => {
  show();
  await screen.findByText("Example Server");

  fireEvent.click(screen.getByRole("button", { name: "Add Example Server" }));

  await waitFor(() => expect(storedServers()).toHaveLength(2));
  expect(storedServers()[1]).toMatchObject({
    name: "Example Server",
    host: "lobby.example.org",
    port: 8201,
    tls: true,
    tlsStyle: "direct",
    allowSelfSigned: false,
  });
  expect(storedServers()[1].protocol).toBeUndefined();
  expect(drawer("Example Server").getByText("Server added")).toBeTruthy();
  expect(inDiscover("Example Server")).toBeNull();
  expect(inDiscover("Tachyon Only")).toBeTruthy();
});

it("offers to add a login on the new server", async () => {
  show();
  await screen.findByText("Example Server");
  fireEvent.click(screen.getByRole("button", { name: "Add Example Server" }));

  fireEvent.click(
    drawer("Example Server").getByRole("button", { name: "Add login" }),
  );

  const login = drawer("New login");
  expect((login.getByLabelText("Server") as HTMLSelectElement).value).toBe(
    storedServers()[1].id,
  );
});

it("offers to register on the new server", async () => {
  show();
  await screen.findByText("Example Server");
  fireEvent.click(screen.getByRole("button", { name: "Add Example Server" }));

  fireEvent.click(
    drawer("Example Server").getByRole("button", { name: "Register" }),
  );

  expect(
    drawer("Create a new account").getByText(
      `Register on ${storedServers()[1].id}`,
    ),
  ).toBeTruthy();
});

it("offers no register for a server that only speaks Tachyon", async () => {
  show();
  await screen.findByText("Tachyon Only");
  fireEvent.click(screen.getByRole("button", { name: "Add Tachyon Only" }));

  await waitFor(() => expect(storedServers()).toHaveLength(2));
  expect(storedServers()[1]).toMatchObject({ protocol: "tachyon", port: 443 });
  const open = drawer("Tachyon Only");
  expect(open.getByRole("button", { name: "Add login" })).toBeTruthy();
  expect(open.queryByRole("button", { name: "Register" })).toBeNull();
});

it("opens a server's hub page, and offers no link to a page off the hub", async () => {
  show();
  await screen.findByText("Example Server");

  fireEvent.click(
    screen.getByRole("button", { name: "Open Example Server on the hub" }),
  );

  expect(hoisted.openUrl).toHaveBeenCalledWith(
    "https://hub.example/servers/example",
  );
  expect(
    screen.queryByRole("button", { name: "Open Tachyon Only on the hub" }),
  ).toBeNull();
});

it("asks before adding a server with a self-signed certificate, and adds it allowing one once the player agrees", async () => {
  show();
  await screen.findByText("Signed Server");

  fireEvent.click(screen.getByRole("button", { name: "Add Signed Server" }));

  const prompt = drawer("Add Signed Server");
  expect(prompt.getByText(/uses a self-signed certificate/)).toBeTruthy();
  expect(storedServers()).toHaveLength(1);

  fireEvent.click(prompt.getByRole("button", { name: "Allow and add" }));

  await waitFor(() => expect(storedServers()).toHaveLength(2));
  expect(storedServers()[1]).toMatchObject({
    name: "Signed Server",
    host: "signed.example.org",
    port: 8201,
    tls: true,
    tlsStyle: "stls",
    allowSelfSigned: true,
  });
  expect(drawer("Signed Server").getByText("Server added")).toBeTruthy();
  expect(inDiscover("Signed Server")).toBeNull();
});

it("adds nothing when the player cancels the self-signed prompt", async () => {
  show();
  await screen.findByText("Signed Server");
  fireEvent.click(screen.getByRole("button", { name: "Add Signed Server" }));

  fireEvent.click(
    drawer("Add Signed Server").getByRole("button", { name: "Cancel" }),
  );

  expect(storedServers()).toHaveLength(1);
  expect(inDiscover("Signed Server")).toBeTruthy();
});

it("adds a server with no self-signed certificate without asking", async () => {
  show();
  await screen.findByText("Example Server");

  fireEvent.click(screen.getByRole("button", { name: "Add Example Server" }));

  await waitFor(() => expect(storedServers()).toHaveLength(2));
  expect(screen.queryByText(/uses a self-signed certificate/)).toBeNull();
});

it("keeps allowSelfSigned on an added server when the hub later stops listing its address as self-signed", async () => {
  show();
  await screen.findByText("Signed Server");
  fireEvent.click(screen.getByRole("button", { name: "Add Signed Server" }));
  fireEvent.click(
    drawer("Add Signed Server").getByRole("button", { name: "Allow and add" }),
  );
  await waitFor(() => expect(storedServers()).toHaveLength(2));

  const changed = hubList.map((h) =>
    h.slug === "signed"
      ? {
          ...h,
          addresses: [address({ host: "signed.example.org", port: 8201 })],
        }
      : h,
  );
  hoisted.fetchHubLobbyServers.mockResolvedValue({ ok: true, value: changed });
  resetHubLobbyServers();
  await waitFor(() =>
    expect(hoisted.fetchHubLobbyServers).toHaveBeenCalledTimes(2),
  );

  expect(storedServers()[1].allowSelfSigned).toBe(true);
});
