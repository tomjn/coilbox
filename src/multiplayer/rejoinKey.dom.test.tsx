// @vitest-environment happy-dom

/**
 * The auto-rejoin after a dropped connection sends the key the join used
 * (issue #1584). Before, it sent only a script password, and a passworded
 * battle refused it.
 *
 * Driven through the real provider, as `oneLobbyConnection.dom.test.tsx` is,
 * because the key is read in the drop handler and sent from the session
 * component, and neither is reachable on its own.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";
import { BUILTIN_SERVERS } from "../lobby-servers/config";
import type { Battle, LobbyEvent, LobbyState } from "./bindings";

interface FakeChannel {
  onmessage?: (ev: LobbyEvent) => void;
}

interface JoinCall {
  serverKey: string;
  id: number;
  key?: string | null;
  scriptPassword?: string | null;
}

const wire = vi.hoisted(() => ({
  channels: new Map<string, FakeChannel>(),
  notified: [] as { title: string; body?: string }[],
  /** Every `mpJoinBattle` call, in order. */
  joinCalls: [] as unknown[],
  /** What `mpSnapshot` answers, so the player is in a battle after a connect. */
  state: null as unknown,
  /** Makes every connect attempt fail, so a reconnect loop runs out. */
  connectFails: false,
  /** What a failing connect is refused with. */
  failure: new Error("connection refused"),
  /** How many connects were tried. */
  dials: 0,
  /** Holds back the next answer to whether a Tachyon login is signed in. */
  signInGate: null as Promise<void> | null,
  signedIn: true,
  failureEndsSignIn: false,
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (ev: LobbyEvent) => void;
  },
}));

vi.mock("@picoframe/frame", async () => {
  const react = await import("react");
  return {
    useSetting: <T,>(_key: string, initial: T) => {
      const [value, setValue] = react.useState<T>(initial);
      return [value, setValue] as const;
    },
  };
});

vi.mock("../notify/notify", () => ({
  notify: async (n: { title: string; body?: string }) => {
    wire.notified.push(n);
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

const BATTLE_ID = 7;

const lobbyState = (inBattle: boolean, battle?: Partial<Battle>): LobbyState =>
  ({
    myUsername: "AF",
    compflags: [],
    users: {},
    channels: {},
    dms: {},
    battles: inBattle
      ? {
          [String(BATTLE_ID)]: {
            id: BATTLE_ID,
            tachyonId: null,
            host: "Host",
            title: "Evening game",
            members: { AF: { scriptPassword: "echoed" } },
            ...battle,
          },
        }
      : {},
    currentBattle: inBattle ? BATTLE_ID : null,
    lastBattle: null,
    hostPort: null,
    channelDirectory: [],
    currentVote: null,
    serverIgnores: [],
    friends: [],
    friendRequests: [],
    party: null,
  }) as unknown as LobbyState;

vi.mock("./bindings", () => {
  const open = async (args: { serverKey: string; onEvent: FakeChannel }) => {
    wire.dials++;
    if (wire.connectFails) {
      if (wire.failureEndsSignIn) wire.signedIn = false;
      throw wire.failure;
    }
    wire.channels.set(args.serverKey, args.onEvent);
    return { connected: true };
  };
  return {
    mpConnect: open,
    mpConnectTachyon: open,
    mpConnectZerok: open,
    mpSnapshot: async () => ({ state: wire.state }),
    mpDisconnect: async () => ({ disconnected: true }),
    mpWaitUntilReady: async () => ({ ready: true }),
    mpActiveKeys: async () => ({ keys: [] }),
    mpReattach: async () => ({ reattached: true }),
    mpCancelConnect: async () => ({ cancelled: true }),
    mpConfirmAgreement: async () => ({}),
    mpFriendList: async () => ({}),
    mpFriendRequestList: async () => ({}),
    mpIgnore: async () => ({}),
    mpIgnoreList: async () => ({}),
    mpJoinBattle: async (args: unknown) => {
      wire.joinCalls.push(args);
      return {};
    },
    mpJoinChannel: async () => ({}),
    mpRegister: async () => ({}),
    mpRegisterZerok: async () => ({}),
    mpSetStatus: async () => ({}),
    mpTachyonSignedIn: async () => {
      const gate = wire.signInGate;
      wire.signInGate = null;
      if (gate) await gate;
      return { signedIn: wire.signedIn };
    },
    mpTachyonSignIn: async () => ({}),
  };
});

vi.mock("../lobby-servers/bindings", () => ({
  lsGetCredential: async () => ({ secret: "hunter2" }),
}));

import { joinKeyFor } from "./battleKeys";
import { joinBattle } from "./battles/joinBattle";
import { MultiplayerProvider, useMultiplayer } from "./store";

const builtin = (id: string) => {
  const server = BUILTIN_SERVERS.find((s) => s.id === id);
  if (!server) throw new Error(`no built-in ${id} server`);
  return server;
};
const BAR = builtin("bar-ssl");
const BAR_KEY = "AF_@server4.beyondallreason.info:8200";
const TACHYON = builtin("bar-tachyon");
const TACHYON_KEY = "AF_@server4.beyondallreason.info:443";
const SECRET_KEY = "sesame-open-up";

let store: ReturnType<typeof useMultiplayer>;

function Probe() {
  store = useMultiplayer();
  return null;
}

async function fire(serverKey: string, ev: LobbyEvent) {
  const channel = wire.channels.get(serverKey);
  if (!channel?.onmessage) throw new Error(`no channel for ${serverKey}`);
  await act(async () => {
    channel.onmessage?.(ev);
  });
}

const ready = (serverKey = BAR_KEY) =>
  fire(serverKey, { kind: "phase", phase: "ready", agreement: null });

/** Logged in to BAR and sitting in battle 7, joined with `key` if given. */
async function inBattleJoinedWith(
  key: string | undefined,
  server = BAR,
  serverKey = BAR_KEY,
) {
  wire.state = lobbyState(true);
  render(
    <MultiplayerProvider>
      <Probe />
    </MultiplayerProvider>,
  );
  await act(async () => {});
  await act(async () => {
    await store.connect(server, "AF_");
  });
  await ready(serverKey);
  await act(async () => {
    await joinBattle({
      serverKey,
      battle: { id: BATTLE_ID, engine: "spring" } as unknown as Battle,
      key,
      leaveOther: async () => {},
      awaitLanding: () => {},
      giveUp: () => {},
    });
  });
  wire.joinCalls.length = 0;
}

/** Drop the connection and let the reconnect loop log back in. */
async function dropAndReconnect() {
  await fire(BAR_KEY, { kind: "disconnected", reason: "connection reset" });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  await ready();
}

const lastJoin = () => wire.joinCalls.at(-1) as JoinCall | undefined;

let logged: string[];

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
  wire.channels.clear();
  wire.notified.length = 0;
  wire.joinCalls.length = 0;
  wire.connectFails = false;
  wire.failure = new Error("connection refused");
  wire.dials = 0;
  wire.signInGate = null;
  wire.signedIn = true;
  wire.failureEndsSignIn = false;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("auto-rejoin after a dropped connection", () => {
  it("sends the key the join used, with the script password", async () => {
    await inBattleJoinedWith(SECRET_KEY);

    await dropAndReconnect();

    expect(wire.joinCalls).toHaveLength(1);
    expect(lastJoin()).toMatchObject({
      serverKey: BAR_KEY,
      id: BATTLE_ID,
      key: SECRET_KEY,
      scriptPassword: "echoed",
    });
  });

  it("sends the key again on a second drop", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    await dropAndReconnect();
    wire.joinCalls.length = 0;

    await dropAndReconnect();

    expect(lastJoin()?.key).toBe(SECRET_KEY);
  });

  it("sends no key for a battle that had none", async () => {
    await inBattleJoinedWith(undefined);

    await dropAndReconnect();

    expect(wire.joinCalls).toHaveLength(1);
    expect(lastJoin()?.id).toBe(BATTLE_ID);
    expect(lastJoin()?.key).toBeNull();
  });

  it("does not carry an earlier battle's key into a join without one", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    await act(async () => {
      await joinBattle({
        serverKey: BAR_KEY,
        battle: { id: BATTLE_ID, engine: "spring" } as unknown as Battle,
        key: undefined,
        leaveOther: async () => {},
        awaitLanding: () => {},
        giveUp: () => {},
      });
    });
    wire.joinCalls.length = 0;

    await dropAndReconnect();

    expect(lastJoin()?.key).toBeNull();
  });

  it("keeps the key out of notifications and the console", async () => {
    await inBattleJoinedWith(SECRET_KEY);

    await dropAndReconnect();

    expect(lastJoin()?.key).toBe(SECRET_KEY);
    expect(JSON.stringify(wire.notified)).not.toContain(SECRET_KEY);
    expect(logged.join("\n")).not.toContain(SECRET_KEY);
  });

  it("keeps the key of the battle it is in when a join of another battle is sent", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    await act(async () => {
      await joinBattle({
        serverKey: BAR_KEY,
        battle: { id: 9, engine: "spring" } as unknown as Battle,
        key: "wrong-key",
        leaveOther: async () => {},
        awaitLanding: () => {},
        giveUp: () => {},
      });
    });
    wire.joinCalls.length = 0;

    await dropAndReconnect();

    expect(lastJoin()).toMatchObject({ id: BATTLE_ID, key: SECRET_KEY });
  });

  it("forgets the key when the reconnect gives up", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    wire.connectFails = true;

    await fire(BAR_KEY, { kind: "disconnected", reason: "connection reset" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    });

    expect(joinKeyFor(BAR_KEY, BATTLE_ID)).toBeNull();
  });

  it("goes back to the battle when Reconnect all replaces a waiting retry", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    await fire(BAR_KEY, { kind: "disconnected", reason: "connection reset" });

    await act(async () => {
      await store.reconnectAll([
        {
          account: { id: "a", serverId: BAR.id, username: "AF_" },
          server: BAR,
        },
      ]);
    });
    await ready();

    expect(wire.joinCalls).toHaveLength(1);
    expect(lastJoin()).toMatchObject({ id: BATTLE_ID, key: SECRET_KEY });
  });

  it("keeps the key while a reconnect is still pending", async () => {
    await inBattleJoinedWith(SECRET_KEY);

    await fire(BAR_KEY, { kind: "disconnected", reason: "connection reset" });

    expect(joinKeyFor(BAR_KEY, BATTLE_ID)).toBe(SECRET_KEY);
  });

  it("forgets the key when the connection is closed", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    expect(joinKeyFor(BAR_KEY, BATTLE_ID)).toBe(SECRET_KEY);

    await act(async () => {
      await store.disconnect(BAR_KEY);
    });

    expect(joinKeyFor(BAR_KEY, BATTLE_ID)).toBeNull();
  });
});

/** A battle id is used again, so the id alone is not enough (issue #7065). */
describe("another battle with the id of the one the player left", () => {
  const CLOSED = "Your battle is no longer open";
  const titles = () => wire.notified.map((n) => n.title);

  it("is not joined, and the player is told theirs has closed", async () => {
    await inBattleJoinedWith(undefined);

    wire.state = lobbyState(true, { host: "Stranger", title: "Other game" });
    await dropAndReconnect();

    expect(wire.joinCalls).toHaveLength(0);
    expect(titles()).toContain(CLOSED);
  });

  it("is told apart from the player's own under a new title", async () => {
    await inBattleJoinedWith(undefined);

    wire.state = lobbyState(true, { title: "Late game" });
    await dropAndReconnect();

    expect(wire.joinCalls).toHaveLength(1);
    expect(titles()).not.toContain(CLOSED);
  });

  const ROOM_KEY = "AF@192.168.1.45:8200";

  /** In a room's battle, dropped with no reason, and connected to `after`. */
  async function roomComesBackAs(after: Partial<Battle>) {
    wire.state = lobbyState(true);
    render(
      <MultiplayerProvider>
        <Probe />
      </MultiplayerProvider>,
    );
    await act(async () => {});
    await act(async () => {
      await store.connectDirect(8200, "AF", "192.168.1.45");
    });
    await ready(ROOM_KEY);
    wire.joinCalls.length = 0;

    wire.state = lobbyState(true, after);
    await fire(ROOM_KEY, { kind: "disconnected", reason: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    await ready(ROOM_KEY);
  }

  it("is not joined in a direct room when only the title differs", async () => {
    await roomComesBackAs({ title: "Other game" });

    expect(wire.dials).toBe(2);
    expect(wire.joinCalls).toHaveLength(0);
    expect(titles()).toContain(CLOSED);
  });

  it("does not stop a rejoin of the same direct room", async () => {
    await roomComesBackAs({});

    expect(wire.joinCalls).toHaveLength(1);
    expect(titles()).not.toContain(CLOSED);
  });
});

/** What keeps a hosted battle's router port open through a drop (issue #6765). */
describe("whether a connection is being opened again", () => {
  const reconnecting = () => store.connections[BAR_KEY]?.reconnecting;
  const drop = () =>
    fire(BAR_KEY, { kind: "disconnected", reason: "connection reset" });

  it("is so from the drop until the connection is back", async () => {
    await inBattleJoinedWith(undefined);
    expect(reconnecting()).toBe(false);
    await drop();
    expect(reconnecting()).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(reconnecting()).toBe(false);
  });

  it("ends when the retries run out", async () => {
    await inBattleJoinedWith(undefined);
    wire.connectFails = true;
    await drop();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(reconnecting()).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    });
    expect(reconnecting()).toBe(false);
  });

  it("holds while Reconnect all takes the place of a retry", async () => {
    await inBattleJoinedWith(undefined);
    wire.connectFails = true;
    await drop();
    const target = {
      account: { id: "a", serverId: BAR.id, username: "AF_" },
      server: BAR,
    };
    await act(() => store.reconnectAll([target]));
    expect(reconnecting()).toBe(true);
    wire.connectFails = false;
    await act(() => store.reconnectAll([target]));
    expect(reconnecting()).toBe(false);
  });
});

describe("Reconnect all while a dropped login is retrying (issue #6762)", () => {
  const press = (server = BAR) =>
    act(async () => {
      await store.reconnectAll([
        {
          account: { id: "a", serverId: server.id, username: "AF_" },
          server,
        },
      ]);
    });
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const dropped = (serverKey = BAR_KEY) =>
    fire(serverKey, { kind: "disconnected", reason: "connection reset" });

  it.each([1, 2])(
    "keeps retrying and goes back to the battle after %i failed presses",
    async (presses) => {
      await inBattleJoinedWith(SECRET_KEY);
      wire.connectFails = true;
      await dropped();
      for (let i = 0; i < presses; i++) await press();
      expect(wire.dials).toBe(1 + presses);

      wire.connectFails = false;
      await wait(120_000);
      await ready();

      // One retry, so no older loop is still running beside it.
      expect(wire.dials).toBe(2 + presses);
      expect(store.connections[BAR_KEY].live).toBe(true);
      expect(wire.joinCalls).toHaveLength(1);
      expect(lastJoin()).toMatchObject({ id: BATTLE_ID, key: SECRET_KEY });
    },
  );

  it("stops retrying when the press is refused the login", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    await dropped();
    wire.connectFails = true;
    wire.failure = new Error(
      JSON.stringify({
        code: "multiplayer.login.refused",
        params: {},
        fallback: "the server refused the login",
      }),
    );
    await press();
    await wait(120_000);

    expect(wire.dials).toBe(2);
    expect(joinKeyFor(BAR_KEY, BATTLE_ID)).toBeNull();
  });

  it("stops retrying when the player logs out after a failed press", async () => {
    await inBattleJoinedWith(SECRET_KEY);
    wire.connectFails = true;
    await dropped();
    await press();
    await act(async () => {
      await store.disconnect(BAR_KEY);
    });
    await wait(120_000);

    expect(wire.dials).toBe(2);
    expect(store.connections[BAR_KEY]).toBeUndefined();
  });

  it("goes back to the battle when pressed between a failed Tachyon try and the next", async () => {
    await inBattleJoinedWith(SECRET_KEY, TACHYON, TACHYON_KEY);
    wire.connectFails = true;
    let answer = () => {};
    wire.signInGate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await dropped(TACHYON_KEY);
    await wait(1500);
    expect(wire.dials).toBe(2);

    // The retry has failed and is asking about the sign-in, so none is waiting.
    wire.connectFails = false;
    await press(TACHYON);
    await act(async () => answer());
    await ready(TACHYON_KEY);
    await wait(120_000);

    expect(wire.dials).toBe(3);
    expect(wire.joinCalls).toHaveLength(1);
    expect(lastJoin()).toMatchObject({ id: BATTLE_ID, key: SECRET_KEY });
  });

  it("stops retrying when a failed press finds the Tachyon sign-in is gone", async () => {
    await inBattleJoinedWith(SECRET_KEY, TACHYON, TACHYON_KEY);
    wire.connectFails = true;
    await dropped(TACHYON_KEY);
    // The server drops the sign-in during the connect, so the check before the
    // connect still finds it.
    wire.failureEndsSignIn = true;
    await press(TACHYON);
    await wait(120_000);

    expect(wire.dials).toBe(2);
    expect(wire.notified.at(-1)?.title).toBe("Signed out of multiplayer");
  });
});
