// @vitest-environment happy-dom

/**
 * After a webview reload the Rust side can hold more than one open lobby
 * connection (issue #2841 lifted the one-connection limit for a reattach, even
 * though a fresh connect is still gated to one). The boot rehydrate effect used
 * to adopt only `keys[0]` from `mpActiveKeys`, so a second connection open in
 * Rust had nothing on screen able to use it or close it (issue #2842).
 *
 * The second half is about what such a connection does when it drops (issue
 * #6834). No connect ran in this window, so nothing has recorded how to open it
 * again.
 *
 * The shared mock pieces are in `lobbyStoreMocks.testhelper.ts`.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wire = vi.hoisted(() => ({
  /** The event channel each connect/reattach handed the Rust side, by server key. */
  channels: new Map<string, FakeChannel>(),
  /** Keys `mp_disconnect` was called with. */
  closed: [] as string[],
  /** Keys `mp_active_keys` answers with at boot, set per test. */
  activeKeys: [] as string[],
  /** Every connect that was opened, as `key host password`. */
  opened: [] as string[],
  /** What `notify` was given, as `title` or `title: body`. */
  notified: [] as string[],
}));

// The settings store, as much of it as the provider reads: a value per key
// starting at the default, except the two settings this test drives directly
// (the last login and the saved accounts), which read a preset value instead
// so `resolveLastLogin` has something to match against.
const settings = vi.hoisted(() => ({
  lastLogin: null as { serverId: string; username: string } | null,
  accounts: {
    accounts: [] as { id: string; serverId: string; username: string }[],
  },
  autoConnect: false,
  autoRejoin: true,
  roomKey: "",
  servers: { servers: [] as LobbyServer[] },
  /** Sets a value the way settings that load late do, by key. */
  arrive: new Map<string, (value: unknown) => void>(),
}));

vi.mock("@tauri-apps/api/core", async () =>
  (await import("./lobbyStoreMocks.testhelper")).tauriCoreStub(),
);

vi.mock("@picoframe/frame", async () => {
  const react = await import("react");
  return {
    useSetting: <T,>(key: string, initial: T) => {
      const preset: Record<string, unknown> = {
        "lobbyServers.lastLogin": settings.lastLogin,
        "lobbyServers.accounts": settings.accounts,
        "multiplayer.autoConnect": settings.autoConnect,
        "multiplayer.autoRejoin": settings.autoRejoin,
        "multiplayer.roomKey": settings.roomKey,
        "lobbyServers.servers": settings.servers,
      };
      const seed = key in preset ? (preset[key] as T) : initial;
      const [value, setValue] = react.useState<T>(seed);
      settings.arrive.set(key, setValue as (value: unknown) => void);
      return [value, setValue] as const;
    },
  };
});

vi.mock("../notify/notify", () => ({
  notify: async ({ title, body }: { title: string; body?: string }) => {
    wire.notified.push(body ? `${title}: ${body}` : title);
  },
}));
vi.mock("./ringEffect", () => ({ triggerRing: () => {} }));
vi.mock("./ingameCue", () => ({ triggerIngameCue: () => {} }));
vi.mock("./chat/mentionCue", () => ({ triggerMentionCue: () => {} }));
vi.mock("./DebriefingDrawer", () => ({ DebriefingDrawer: () => null }));
vi.mock("./MatchFoundPanel", () => ({ MatchFoundPanel: () => null }));
vi.mock("./ServerMessageBoxDialog", () => ({
  ServerMessageBoxDialog: () => null,
}));
vi.mock("./VerificationCodeDialog", () => ({
  VerificationCodeDialog: () => null,
}));

vi.mock("./bindings", async () => ({
  ...(await import("./lobbyStoreMocks.testhelper")).inertBindings(),
  mpConnect: async (args: {
    serverKey: string;
    host: string;
    password: string;
    onEvent: FakeChannel;
  }) => {
    wire.opened.push(`${args.serverKey} ${args.host} ${args.password}`);
    wire.channels.set(args.serverKey, args.onEvent);
    return { connected: true };
  },
  mpSnapshot: async () => ({ state: emptyLobbyState() }),
  mpDisconnect: async ({ serverKey }: { serverKey: string }) => {
    wire.closed.push(serverKey);
    return { disconnected: true };
  },
  mpActiveKeys: async () => ({ keys: wire.activeKeys }),
  mpReattach: async (args: { serverKey: string; onEvent: FakeChannel }) => {
    wire.channels.set(args.serverKey, args.onEvent);
    return { reattached: true };
  },
}));

vi.mock("../lobby-servers/bindings", async () =>
  (await import("./lobbyStoreMocks.testhelper")).lobbyServerBindings(),
);

// The room this machine hosts, which the provider reads the host's key off.
vi.mock("../direct/bindings", () => ({
  directRoomStatus: async () => ({
    room: { host: "AF", port: 8200, hostKey: "room key" },
  }),
}));

import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";
import type { LobbyServer } from "../lobby-servers/config";
import type { LobbyEvent } from "./bindings";
import {
  emptyLobbyState,
  type FakeChannel,
} from "./lobbyStoreMocks.testhelper";
import { MultiplayerProvider, useConnection, useMultiplayer } from "./store";

// Two built-in servers, so no custom-server setup is needed to resolve them.
const KEY_A = "AF@server4.beyondallreason.info:8201"; // bar-ssl
const KEY_B = "Zeta@lobby.recoilengine.org:8200"; // recoil-official

let store: ReturnType<typeof useMultiplayer>;
let connA: ReturnType<typeof useConnection>;
let connB: ReturnType<typeof useConnection>;

function Probe() {
  store = useMultiplayer();
  connA = useConnection(KEY_A);
  connB = useConnection(KEY_B);
  return null;
}

async function mount() {
  render(
    <MultiplayerProvider>
      <Probe />
    </MultiplayerProvider>,
  );
  await act(async () => {});
}

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
  wire.channels.clear();
  wire.closed.length = 0;
  wire.activeKeys = [];
  settings.lastLogin = null;
  settings.accounts = { accounts: [] };
  settings.autoConnect = false;
  settings.autoRejoin = true;
  settings.roomKey = "";
  settings.servers = { servers: [] };
  settings.arrive.clear();
  wire.opened.length = 0;
  wire.notified.length = 0;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("reattach every open connection on reload", () => {
  it("reattaches both keys mpActiveKeys returns, each into its own live entry", async () => {
    wire.activeKeys = [KEY_A, KEY_B];
    await mount();

    expect(Object.keys(store.connections).sort()).toEqual(
      [KEY_A, KEY_B].sort(),
    );
    expect(connA?.live).toBe(true);
    expect(connB?.live).toBe(true);
    expect(wire.channels.size).toBe(2);
  });

  it("focuses the last login when it matches one of the reattached keys, even out of order", async () => {
    wire.activeKeys = [KEY_A, KEY_B];
    settings.lastLogin = { serverId: "recoil-official", username: "Zeta" };
    settings.accounts = {
      accounts: [{ id: "a1", serverId: "recoil-official", username: "Zeta" }],
    };
    await mount();

    expect(store.activeKey).toBe(KEY_B);
  });

  it("falls back to the first key and skips boot auto-connect when the last login is not among them", async () => {
    wire.activeKeys = [KEY_A, KEY_B];
    // Resolvable to a real, different account, and auto-connect opted in, so a
    // rehydrate that didn't skip the boot fallback would open a third
    // connection here.
    settings.autoConnect = true;
    settings.lastLogin = { serverId: "techa", username: "ShouldNotConnect" };
    settings.accounts = {
      accounts: [{ id: "a2", serverId: "techa", username: "ShouldNotConnect" }],
    };
    await mount();

    expect(store.activeKey).toBe(KEY_A);
    expect(wire.channels.size).toBe(2);
    expect(
      [...wire.channels.keys()].some((k) => k.includes("ShouldNotConnect")),
    ).toBe(false);
  });

  it("logs out each reattached connection independently", async () => {
    wire.activeKeys = [KEY_A, KEY_B];
    await mount();

    await act(async () => {
      await store.disconnect(KEY_A);
    });
    expect(wire.closed).toEqual([KEY_A]);
    expect(connA).toBeNull();
    expect(connB?.live).toBe(true);

    await act(async () => {
      await store.disconnect(KEY_B);
    });
    expect(wire.closed).toEqual([KEY_A, KEY_B]);
    expect(connB).toBeNull();
    expect(Object.keys(store.connections)).toEqual([]);
  });
});

describe("a reattached connection that drops (issue #6834)", () => {
  const RECONNECTING = "Connection lost — reconnecting…";
  const OWN_ROOM = "AF@127.0.0.1:8200";
  const THEIR_ROOM = "AF@192.168.1.45:8200";

  const fire = (serverKey: string, ev: LobbyEvent) =>
    act(async () => {
      wire.channels.get(serverKey)?.onmessage?.(ev);
    });
  const drop = (serverKey: string, reason: string | null = null) =>
    fire(serverKey, { kind: "disconnected", reason });
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  /** A reloaded window that has picked `serverKey` up again, logged in. */
  async function reloadedWith(serverKey: string) {
    wire.activeKeys = [serverKey];
    await mount();
    await fire(serverKey, { kind: "phase", phase: "ready", agreement: null });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  it("says so and logs in again as the same account", async () => {
    await reloadedWith(KEY_B);
    await drop(KEY_B, "connection reset");
    expect(wire.notified).toEqual([RECONNECTING]);

    await wait(120_000);

    expect(wire.opened).toEqual([`${KEY_B} lobby.recoilengine.org hunter2`]);
    expect(connB?.live).toBe(true);
    expect(wire.notified).toEqual([RECONNECTING, "Reconnected to multiplayer"]);
  });

  it("stays quiet with auto-rejoin off", async () => {
    settings.autoRejoin = false;
    await reloadedWith(KEY_B);
    await drop(KEY_B, "connection reset");
    await wait(120_000);

    expect(wire.opened).toEqual([]);
    expect(wire.notified).toEqual([]);
  });

  it("gets a host back into their own room with its key", async () => {
    settings.roomKey = OWN_ROOM;
    await reloadedWith(OWN_ROOM);
    await drop(OWN_ROOM);
    await wait(1500);

    expect(wire.opened).toEqual([`${OWN_ROOM} 127.0.0.1 room key`]);
    expect(store.connections[OWN_ROOM]).toMatchObject({
      live: true,
      direct: true,
    });
  });

  it("goes back to somebody else's room as a guest", async () => {
    settings.roomKey = THEIR_ROOM;
    await reloadedWith(THEIR_ROOM);
    await drop(THEIR_ROOM);
    await wait(1500);

    expect(wire.opened).toEqual([`${THEIR_ROOM} 192.168.1.45 *`]);
    expect(store.connections[THEIR_ROOM].direct).toBe(true);
  });

  it("says why a room ended and does not dial it again", async () => {
    settings.roomKey = THEIR_ROOM;
    await reloadedWith(THEIR_ROOM);
    await drop(THEIR_ROOM, "Bob closed this room");
    await wait(120_000);

    expect(wire.opened).toEqual([]);
    expect(wire.notified).toEqual([
      "Disconnected from the room: Bob closed this room",
    ]);
  });

  it("knows a room whose saved key loads after the reattach", async () => {
    // A saved server at the room's address, which must not be taken for it.
    settings.servers = {
      servers: [
        {
          id: "local",
          name: "Local",
          host: "127.0.0.1",
          port: 8200,
          tls: false,
          allowSelfSigned: false,
        },
      ],
    };
    await reloadedWith(OWN_ROOM);
    await act(async () => {
      settings.arrive.get("multiplayer.roomKey")?.(OWN_ROOM);
    });

    await expect(
      store.connectDirect(8200, "AF", "192.168.1.45"),
    ).rejects.toThrow(/You are in a room already/);

    await drop(OWN_ROOM);
    await wait(1500);
    expect(wire.opened).toEqual([`${OWN_ROOM} 127.0.0.1 room key`]);
    expect(store.connections[OWN_ROOM].direct).toBe(true);
  });

  it("says the connection was lost when its server is no longer listed", async () => {
    await reloadedWith("AF@gone.example:8200");
    await drop("AF@gone.example:8200", "connection reset");
    await wait(120_000);

    expect(wire.opened).toEqual([]);
    expect(wire.notified).toEqual(["Connection lost"]);
  });

  it("logs in under the key that dropped when the server is spelled another way", async () => {
    settings.servers = {
      servers: [
        {
          id: "six",
          name: "Six",
          host: "[::1]",
          port: 8300,
          tls: false,
          allowSelfSigned: false,
        },
      ],
    };
    await reloadedWith("AF@::1:8300");
    await drop("AF@::1:8300", "connection reset");
    await wait(1500);

    expect(wire.opened).toEqual(["AF@::1:8300 ::1 hunter2"]);
    expect(Object.keys(store.connections)).toEqual(["AF@::1:8300"]);
  });

  it("says nothing and dials nothing after a log out", async () => {
    await reloadedWith(KEY_B);
    await act(async () => {
      await store.disconnect(KEY_B);
    });
    await drop(KEY_B);
    await wait(120_000);

    expect(wire.opened).toEqual([]);
    expect(wire.notified).toEqual([]);
  });

  it("stops trying once the player logs out while a retry waits", async () => {
    await reloadedWith(KEY_B);
    await drop(KEY_B, "connection reset");
    await act(async () => {
      await store.disconnect(KEY_B);
    });
    await wait(120_000);

    expect(wire.opened).toEqual([]);
    expect(store.connections[KEY_B]).toBeUndefined();
  });
});
