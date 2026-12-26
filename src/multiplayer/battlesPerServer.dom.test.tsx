// @vitest-environment happy-dom

/**
 * Battles with two lobby connections open (issue #2844): the nav item finds
 * the connection the player is in a battle on, and the battle room reads that
 * connection rather than the focused one.
 *
 * Two live connections can only come from a reload while the connect-blocking
 * rule stands (issue #2848), so the mock setup is `reattachAll.dom.test.tsx`'s.
 */

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Battle, LobbyEvent, LobbyState } from "./bindings";

interface FakeChannel {
  onmessage?: (ev: LobbyEvent) => void;
}

const wire = vi.hoisted(() => ({
  channels: new Map<string, FakeChannel>(),
  activeKeys: [] as string[],
  states: new Map<string, unknown>(),
  left: [] as string[],
  hostConfigFor: [] as string[],
  /** Keys whose battle Rust says goes through the relay. */
  relayedOn: new Set<string>(),
  launches: [] as { relayed: boolean }[],
  tagsSet: [] as Record<string, string>[],
  tagsRemoved: [] as string[][],
  /** What the player said in battle chat, which is how an autohost is asked. */
  said: [] as string[],
  gameOptions: [] as { key: string; type: string; default?: string }[],
  /** Battles a Zero-K connection was asked where the match is, as key and id. */
  askedForMatch: [] as { serverKey: string; battleId: number }[],
  /** What the scan hook's `runWithReason` resolves, for the rescan tests. */
  scanOutcome: { data: null, error: null } as {
    data: { games: { name: string }[]; maps: { name: string }[] } | null;
    error: string | null;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (ev: LobbyEvent) => void;
  },
}));

vi.mock("@picoframe/frame", async () => {
  const react = await import("react");
  return {
    useSetting: <T,>(_key: string, initial: T) => react.useState<T>(initial),
  };
});

vi.mock("../notify/notify", () => ({ notify: async () => {} }));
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

vi.mock("./bindings", () => ({
  mpConnect: async () => ({ connected: true }),
  mpSnapshot: async ({ serverKey }: { serverKey: string }) => ({
    state: wire.states.get(serverKey),
  }),
  mpDisconnect: async () => ({ disconnected: true }),
  mpWaitUntilReady: async () => ({ ready: true }),
  mpActiveKeys: async () => ({ keys: wire.activeKeys }),
  mpReattach: async (args: { serverKey: string; onEvent: FakeChannel }) => {
    wire.channels.set(args.serverKey, args.onEvent);
    return { reattached: true };
  },
  mpCancelConnect: async () => ({ cancelled: true }),
  mpConfirmAgreement: async () => ({}),
  mpFriendList: async () => ({}),
  mpFriendRequestList: async () => ({}),
  mpIgnore: async () => ({}),
  mpIgnoreList: async () => ({}),
  mpJoinBattle: async () => ({}),
  mpJoinChannel: async () => ({}),
  mpSetStatus: async () => ({}),
  mpLeaveBattle: async ({ serverKey }: { serverKey: string }) => {
    wire.left.push(serverKey);
    return { sent: true };
  },
  mpBuildHostConfig: async ({ serverKey }: { serverKey: string }) => {
    wire.hostConfigFor.push(serverKey);
    return {
      config: { gameType: "g", mapName: "m" },
      relayed: wire.relayedOn.has(serverKey),
    };
  },
  mpSetScriptTags: async ({ tags }: { tags: Record<string, string> }) => {
    wire.tagsSet.push(tags);
    return { sent: true };
  },
  mpSayBattle: async ({ message }: { message: string }) => {
    wire.said.push(message);
    return { sent: true };
  },
  mpRemoveScriptTags: async ({ tags }: { tags: string[] }) => {
    wire.tagsRemoved.push(tags);
    return { sent: true };
  },
  mpTachyonSignedIn: async () => ({ signedIn: true }),
  mpZerokRequestConnectSpring: async (args: {
    serverKey: string;
    battleId: number;
  }) => {
    wire.askedForMatch.push(args);
    return { sent: true };
  },
}));

// The battle room reads local content and the preferred engine. None of it is
// the subject here, so it is held still: an engine, and nothing installed.
vi.mock("@/content/config", () => ({
  invalidateMapPreview: () => {},
  useUnitsyncScan: () => ({
    data: { games: [], maps: [] },
    loading: false,
    run: async () => {},
    runWithReason: async () => wire.scanOutcome,
  }),
  useUnitsyncGameInfo: () => ({ info: { options: wire.gameOptions } }),
  useUnitsyncMapInfo: () => ({ info: null, status: "idle", loadedMap: null }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: {
      enginePath: "/engine",
      executable: "/engine/spring",
      dataDir: "/data",
      engineVersion: "2026.03.01",
      syncVersion: "2026.03.01",
    },
    targets: [],
    refresh: async () => {},
    loading: false,
  }),
  useSkirmishAis: () => ({ ais: [], loaded: true }),
}));
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => ({
    running: false,
    launch: async (_kind: string, args: { relayed: boolean }) => {
      wire.launches.push({ relayed: args.relayed });
      return { exitCode: 0, signal: null };
    },
  }),
}));
vi.mock("@/content/bindings", () => ({
  contentListReplays: async () => ({ replays: [] }),
}));
vi.mock("@/content/replayUserState", () => ({
  useReplayUserState: () => ({ setProvenance: () => {} }),
}));
vi.mock("@/play/tagReplayProvenance", () => ({ tagFreshReplay: () => {} }));

vi.mock("../lobby-servers/bindings", () => ({
  lsGetCredential: async () => ({ secret: "hunter2" }),
}));

import { MemoryRouter } from "react-router";
import { recordHostingRoute } from "../direct/hostingRoute";
import { useBattleLaunch } from "./battle/useBattleLaunch";
import { useBattleRoom } from "./battle/useBattleRoom";
import { useBattleRoomKey } from "./battle/useBattleRoomKey";
import { BattleNavBadge } from "./nav/navBadges";
import { useBattleRoomLabel, useMpInBattle } from "./navPredicates";
import { MultiplayerProvider, useMultiplayer } from "./store";

const KEY_A = "AF@server4.beyondallreason.info:8201";
const KEY_B = "Zeta@lobby.recoilengine.org:8200";
const KEY_ZK = "Kay@zero-k.info:8200";

function battle(id: number, title: string, host = "Host"): Battle {
  return {
    id,
    tachyonId: null,
    host,
    ip: "",
    port: "",
    natType: "0",
    relayed: false,
    relayAddress: null,
    map: "Comet Catcher Remake 1.8",
    maphash: "",
    modname: "Beyond All Reason test-1234",
    engine: "",
    version: "",
    maxPlayers: 8,
    playerCount: null,
    passworded: false,
    locked: false,
    spectatorCount: 0,
    title,
    channel: null,
    members: {},
    bots: {},
    scriptTags: {},
    startRects: {},
    bosses: [],
    bossesEnabled: false,
    inProgress: false,
    runningSince: null,
    mode: null,
  };
}

function lobbyState(
  me: string,
  battles: Battle[],
  currentBattle: number | null,
): LobbyState {
  return {
    myUsername: me,
    compflags: [],
    users: {
      Host: { status: { ingame: true, bot: true } },
    },
    channels: {},
    dms: {},
    battles: Object.fromEntries(battles.map((b) => [String(b.id), b])),
    currentBattle,
    lastBattle: null,
    hostPort: null,
    channelDirectory: [],
    currentVote: null,
    serverIgnores: [],
    friends: [],
    friendRequests: [],
    party: null,
  } as unknown as LobbyState;
}

let store: ReturnType<typeof useMultiplayer>;
let inBattle: boolean;
let label: string;

function Probe() {
  store = useMultiplayer();
  inBattle = useMpInBattle();
  label = useBattleRoomLabel();
  return null;
}

async function mount() {
  const view = render(
    <MultiplayerProvider>
      <Probe />
      <BattleNavBadge />
    </MultiplayerProvider>,
  );
  await act(async () => {});
  return view;
}

beforeEach(() => {
  wire.channels.clear();
  wire.states.clear();
  wire.activeKeys = [KEY_A, KEY_B];
  wire.states.set(KEY_A, lobbyState("AF", [battle(1, "Battle on A")], null));
  wire.states.set(KEY_B, lobbyState("Zeta", [battle(7, "Battle on B")], 7));
});

afterEach(cleanup);

describe("the battle room nav item with two connections", () => {
  it("shows while the player is in a battle on the unfocused connection", async () => {
    await mount();
    expect(store.activeKey).toBe(KEY_A);
    expect(inBattle).toBe(true);
  });

  it("is labelled with that battle's title", async () => {
    await mount();
    expect(label).toBe("Battle on B");
  });

  // The host is in-game on B, so the dot says the game has started there.
  it("badges that battle's state", async () => {
    const view = await mount();
    expect(view.getByRole("img", { name: "Game in progress" })).toBeTruthy();
  });

  // Readable from any page, so somebody elsewhere in the app can tell how far
  // in their match is without opening the room.
  it("says how long ago that battle's match started, where that is known", async () => {
    const started = { ...battle(7, "Battle on B"), runningSince: Date.now() };
    wire.states.set(KEY_B, lobbyState("Zeta", [started], 7));
    const view = await mount();
    expect(
      view.getByRole("img", { name: "Game in progress. Started just now" }),
    ).toBeTruthy();
  });

  it("hides when neither connection is in a battle", async () => {
    wire.states.set(
      KEY_B,
      lobbyState("Zeta", [battle(7, "Battle on B")], null),
    );
    await mount();
    expect(inBattle).toBe(false);
    expect(label).toBe("Battle room");
  });
});

let room: ReturnType<typeof useBattleRoom>;
let launch: ReturnType<typeof useBattleLaunch>;

function RoomProbe() {
  room = useBattleRoom(useBattleRoomKey());
  launch = useBattleLaunch(room.serverKey, room.target, room.selfHost);
  return null;
}

async function openRoom(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <MultiplayerProvider>
        <Probe />
        <RoomProbe />
      </MultiplayerProvider>
    </MemoryRouter>,
  );
  await act(async () => {});
}

describe("the options of a battle the player hosts", () => {
  const hosted = (scriptTags: Record<string, string>, map = "First Map") => {
    const own = { ...battle(7, "Own battle", "Zeta"), map, scriptTags };
    return lobbyState("Zeta", [own], 7);
  };

  beforeEach(() => {
    wire.tagsSet.length = 0;
    wire.tagsRemoved.length = 0;
    wire.gameOptions = [{ key: "maxunits", type: "number", default: "5000" }];
  });

  afterEach(() => {
    wire.gameOptions = [];
  });

  it("publishes none of the game's defaults", async () => {
    wire.states.set(KEY_B, hosted({}));
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(room.battle?.host).toBe("Zeta");
    expect(wire.tagsSet).toEqual([]);
  });

  it("withdraws a cleared option rather than writing its default", async () => {
    wire.states.set(KEY_B, hosted({ "game/modoptions/maxunits": "6000" }));
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    act(() =>
      room.sendOption("game/modoptions/maxunits", "maxunits", "5000", true),
    );
    await act(async () => {});
    expect(wire.tagsRemoved).toEqual([["game/modoptions/maxunits"]]);
    expect(wire.tagsSet).toEqual([]);
  });

  it("writes an option the host set to its default by hand", async () => {
    wire.states.set(KEY_B, hosted({}));
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    act(() => room.sendOption("game/modoptions/maxunits", "maxunits", "5000"));
    await act(async () => {});
    expect(wire.tagsSet).toEqual([{ "game/modoptions/maxunits": "5000" }]);
  });

  it("withdraws every option a reset covers in one command", async () => {
    wire.states.set(KEY_B, hosted({}));
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    act(() =>
      room.sendOptions([
        { tagKey: "game/modoptions/a", spadsName: "a", value: "1" },
        { tagKey: "game/mapoptions/b", spadsName: "b", value: "2" },
      ]),
    );
    await act(async () => {});
    expect(wire.tagsRemoved).toEqual([
      ["game/modoptions/a", "game/mapoptions/b"],
    ]);
    expect(wire.tagsSet).toEqual([]);
  });

  it("keeps the room's map options when first opened, and clears them when the map changes", async () => {
    const tags = {
      "game/mapoptions/fog": "1",
      "game/modoptions/maxunits": "6000",
    };
    wire.states.set(KEY_B, hosted(tags));
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(wire.tagsRemoved).toEqual([]);

    wire.states.set(KEY_B, hosted(tags, "Second Map"));
    await act(async () => {
      wire.channels.get(KEY_B)?.onmessage?.({
        kind: "delta",
        delta: { kind: "battleInfoChanged", id: 7 },
      });
    });
    await waitFor(() => expect(room.battle?.map).toBe("Second Map"));
    expect(wire.tagsRemoved).toEqual([["game/mapoptions/fog"]]);
  });
});

describe("the options of a battle an autohost runs (issue #7100)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a reset, an edit by hand and a preset's map in one line", async () => {
    wire.said.length = 0;
    const own = battle(7, "Autohost's battle", "Bot");
    const state = lobbyState("Zeta", [own], 7);
    wire.states.set(KEY_B, {
      ...state,
      users: { ...state.users, Bot: { status: { bot: true } } },
    });
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(room.autohost).toBe(true);
    vi.useFakeTimers();

    act(() =>
      room.sendOptions([
        { tagKey: "game/modoptions/a", spadsName: "a", value: "1" },
        { tagKey: "game/modoptions/b", spadsName: "b", value: "1" },
      ]),
    );
    await act(async () => {});
    act(() => {
      room.sendOption("game/modoptions/b", "b", "7");
      void room.runHostSteps({ map: "Other Map" });
    });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // The map waits for the reset, which has yet to hear about its first option.
    expect(wire.said).toEqual(["!bSet a 1", "!bSet b 7"]);

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(wire.said).toEqual(["!bSet a 1", "!bSet b 7", "!map Other Map"]);
  });
});

describe("the battle room with two connections", () => {
  beforeEach(() => {
    wire.left.length = 0;
    wire.hostConfigFor.length = 0;
    wire.launches.length = 0;
    wire.relayedOn.clear();
    wire.scanOutcome = { data: null, error: null };
  });

  afterEach(() => {
    recordHostingRoute(KEY_A, null);
    recordHostingRoute(KEY_B, null);
  });

  it("draws the battle on the server the link names", async () => {
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(store.activeKey).toBe(KEY_A);
    expect(room.serverKey).toBe(KEY_B);
    expect(room.battle?.title).toBe("Battle on B");
    expect(room.me).toBe("Zeta");
  });

  // An old link, or the nav item, names no server.
  it("draws the battle the player is in when the link names no server", async () => {
    await openRoom("/battle");
    expect(room.serverKey).toBe(KEY_B);
    expect(room.battle?.title).toBe("Battle on B");
  });

  it("shows no battle for a server the player is not in a battle on", async () => {
    await openRoom(`/battle?server=${encodeURIComponent(KEY_A)}`);
    expect(room.serverKey).toBe(KEY_A);
    expect(room.battle).toBeUndefined();
  });

  // What decides between launching the engine for somebody and leaving them in
  // the room with a Watch button.
  it("counts the player as there at the start when the lobby saw it from this battle", async () => {
    const state = lobbyState("Zeta", [battle(7, "Battle on B")], 7);
    wire.states.set(KEY_B, { ...state, witnessedStart: 7 });
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(room.hostIngame).toBe(true);
    expect(room.presentAtStart).toBe(true);
  });

  it("counts the player as a late arrival in a room that was already running", async () => {
    const state = lobbyState("Zeta", [battle(7, "Battle on B")], 7);
    wire.states.set(KEY_B, { ...state, witnessedStart: null });
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(room.hostIngame).toBe(true);
    expect(room.presentAtStart).toBe(false);
  });

  // Zero-K has no host whose in-game bit says a match is running, and the
  // server has to be asked where one is (issue #1973).
  it("reads a Zero-K room's match off the battle and asks the server for it", async () => {
    wire.activeKeys = [KEY_A, KEY_ZK];
    wire.askedForMatch.length = 0;
    const running = {
      ...battle(9, "Zero-K room", "Founder"),
      inProgress: true,
    };
    wire.states.set(KEY_ZK, lobbyState("Kay", [running], 9));
    await openRoom(`/battle?server=${encodeURIComponent(KEY_ZK)}`);
    expect(room.hostIngame).toBe(true);
    expect(room.serverSendsMatch).toBe(true);
    await act(async () => {
      await room.askForMatch?.();
    });
    expect(wire.askedForMatch).toEqual([{ serverKey: KEY_ZK, battleId: 9 }]);
  });

  it("joins a TASServer match with a launch of its own", async () => {
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(room.serverSendsMatch).toBe(false);
    expect(room.askForMatch).toBeNull();
  });

  it("leaves the battle on its own connection", async () => {
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    await act(async () => {
      await room.leave();
    });
    expect(wire.left).toEqual([KEY_B]);
  });

  // The player is in the game whichever server the battle is on, so every
  // connection says so (issue #2848).
  it("flags the running game on every connection", async () => {
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    await act(async () => {
      room.setIngame(true);
    });
    expect(store.connections[KEY_B].status.ingame).toBe(true);
    expect(store.connections[KEY_A].status.ingame).toBe(true);
    await act(async () => {
      room.setIngame(false);
    });
    expect(store.connections[KEY_B].status.ingame).toBe(false);
    expect(store.connections[KEY_A].status.ingame).toBe(false);
  });

  // The relay choice a launch uses belongs to the battle being launched. The
  // focused connection hosted through the relay; the battle on B did not.
  it("launches with the relay choice of the battle being launched", async () => {
    wire.states.set(
      KEY_B,
      lobbyState("Zeta", [battle(7, "Battle on B", "Zeta")], 7),
    );
    wire.relayedOn.add(KEY_A);
    recordHostingRoute(KEY_A, "relay");
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    expect(room.selfHost).toBe(true);

    await act(async () => {
      await launch.launch();
    });

    expect(wire.hostConfigFor).toEqual([KEY_B]);
    expect(wire.launches).toEqual([{ relayed: false }]);
  });

  // The rescan used to say only that it could not read the install (issue
  // #3440), so a full disk and a crashed worker looked the same.
  it("carries the engine's reason in a failed rescan's message", async () => {
    wire.scanOutcome = { data: null, error: "no space left on device" };
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    let found: Awaited<ReturnType<typeof room.rescan>> | undefined;
    await act(async () => {
      found = await room.rescan();
    });
    expect(found?.failure).toBe(
      "The rescan could not read what is installed (no space left on device).",
    );
  });

  it("keeps the generic message when the rescan has no reason, as after a cancel", async () => {
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    let found: Awaited<ReturnType<typeof room.rescan>> | undefined;
    await act(async () => {
      found = await room.rescan();
    });
    expect(found?.failure).toBe("The rescan could not read what is installed.");
  });

  it("reports what the rescan found when it answered", async () => {
    wire.scanOutcome = {
      data: {
        games: [{ name: "Beyond All Reason test-1234" }],
        maps: [],
      },
      error: null,
    };
    await openRoom(`/battle?server=${encodeURIComponent(KEY_B)}`);
    let found: Awaited<ReturnType<typeof room.rescan>> | undefined;
    await act(async () => {
      found = await room.rescan();
    });
    expect(found).toEqual({ game: true, map: false });
  });
});
