// @vitest-environment happy-dom

/**
 * What the player's status says after the page reloads with a game running
 * (issue #6223). These drive the real providers with Rust's answers stood in
 * for.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import type { BattleConfig } from "@/play/bindings";
import { PlayProvider, usePlay } from "@/play/PlayProvider";
import { keepRunRecord } from "@/play/runAbout";

const wire = vi.hoisted(() => ({
  /** Every `MYSTATUS` sent, as `key ingame`. */
  statuses: [] as string[],
  activeKeys: [] as string[],
  playStatus: vi.fn(),
  /** Ends the launch the way Rust does when it refuses a second copy. */
  failLaunch: () => {},
}));

vi.mock("@tauri-apps/api/core", async () =>
  (await import("./lobbyStoreMocks.testhelper")).tauriCoreStub(),
);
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

vi.mock("./bindings", async () => ({
  ...(await import("./lobbyStoreMocks.testhelper")).inertBindings(),
  mpActiveKeys: async () => ({ keys: wire.activeKeys }),
  // Rust says where the login stands on the channel it is handed.
  mpReattach: async ({ onEvent }: { onEvent: FakeChannel }) => {
    onEvent.onmessage?.({ kind: "phase", phase: "ready", agreement: null });
    return { reattached: true };
  },
  mpSnapshot: async () => ({
    state: (await import("./lobbyStoreMocks.testhelper")).emptyLobbyState(),
  }),
  mpRelayTraffic: async () => ({ relaying: false, bytesPerSecond: null }),
  mpSetStatus: async (args: { serverKey: string; ingame: boolean }) => {
    wire.statuses.push(`${args.serverKey} ${args.ingame}`);
    return {};
  },
}));
vi.mock("../lobby-servers/bindings", async () =>
  (await import("./lobbyStoreMocks.testhelper")).lobbyServerBindings(),
);
vi.mock("@/play/bindings", () => ({
  playStatus: wire.playStatus,
  playCancel: vi.fn(),
  playLaunch: ({
    onEvent,
  }: {
    onEvent: { onmessage: (e: { kind: "started" }) => void };
  }) =>
    new Promise((_resolve, reject) => {
      wire.failLaunch = () => reject(new Error("a game is already running"));
      onEvent.onmessage({ kind: "started" });
    }),
  playLaunchReplay: vi.fn(),
  playLaunchSave: vi.fn(),
}));
vi.mock("@/content/contentState", () => ({
  refreshContentState: async () => {
    throw new Error("not read in these tests");
  },
}));
vi.mock("@/content/bindings", () => ({
  contentReplayPlaybackLaunch: vi.fn(),
}));
vi.mock("@/play/pages/components/CrashDrawer", () => ({
  CrashDrawer: () => null,
}));
vi.mock("@/play/useCrashTriage", () => ({
  useCrashTriage: () => ({
    triage: null,
    open: false,
    setOpen: vi.fn(),
    inspect: vi.fn(async () => {}),
  }),
}));

import { ASK_EVERY_MS } from "@/play/relayCarrying";
import type { FakeChannel } from "./lobbyStoreMocks.testhelper";
import { RunAwareMultiplayerProvider } from "./RunAwareMultiplayerProvider";
import { useMultiplayer } from "./store";

const KEY_A = "AF@server4.beyondallreason.info:8201";
const KEY_B = "Zeta@lobby.recoilengine.org:8200";

/** What the page before the reload kept about a battle it launched. */
function launchedFromBattle(hosted: boolean) {
  keepRunRecord({
    runId: "run",
    kind: "battle",
    relayed: false,
    about: {
      screen: "/battle",
      battle: { serverKey: KEY_A, id: 1, hosted },
    },
  });
}

let play: ReturnType<typeof usePlay>;
let store: ReturnType<typeof useMultiplayer>;

function Probe() {
  play = usePlay();
  store = useMultiplayer();
  return null;
}

/** A fresh page, with two connections Rust kept open. */
async function draw() {
  await act(async () => {
    render(
      <PlayProvider>
        <RunAwareMultiplayerProvider>
          <Probe />
        </RunAwareMultiplayerProvider>
      </PlayProvider>,
    );
  });
  await act(async () => {});
}

beforeEach(() => {
  vi.useFakeTimers();
  // A first connect seeds its auto-join channels through this.
  installSettingsStorage(memorySettingsStorage());
  sessionStorage.clear();
  wire.statuses.length = 0;
  wire.activeKeys = [KEY_A, KEY_B];
  wire.playStatus.mockReset().mockResolvedValue({ runs: ["run"] });
});

afterEach(() => {
  // The page is one object across these tests, so bring it back.
  window.dispatchEvent(new Event("pageshow"));
  cleanup();
  vi.useRealTimers();
});

it("keeps a host in game on every server until the engine closes", async () => {
  launchedFromBattle(true);
  await draw();

  expect(wire.statuses.sort()).toEqual([`${KEY_A} true`, `${KEY_B} true`]);

  wire.statuses.length = 0;
  wire.playStatus.mockResolvedValue({ runs: [] });
  await act(() => vi.advanceTimersByTimeAsync(ASK_EVERY_MS));

  expect(wire.statuses.sort()).toEqual([`${KEY_A} false`, `${KEY_B} false`]);
});

it("says nothing until it knows whether the engine is still up", async () => {
  launchedFromBattle(true);
  let answer: (v: { runs: string[] }) => void = () => {};
  wire.playStatus.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await draw();

  expect(wire.statuses).toEqual([]);

  await act(async () => answer({ runs: ["run"] }));

  expect(wire.statuses.sort()).toEqual([`${KEY_A} true`, `${KEY_B} true`]);
});

it("clears the status when the engine closed while the page was away", async () => {
  launchedFromBattle(true);
  wire.playStatus.mockResolvedValue({ runs: [] });
  await draw();

  expect(wire.statuses.sort()).toEqual([`${KEY_A} false`, `${KEY_B} false`]);
});

it("leaves a player who only joined the battle out of game", async () => {
  launchedFromBattle(false);
  await draw();

  expect(wire.statuses.sort()).toEqual([`${KEY_A} false`, `${KEY_B} false`]);
});

/** Host and launch, as the battle room's Start button does. */
async function host() {
  wire.playStatus.mockResolvedValue({ runs: [] });
  await draw();
  let ended: Promise<unknown> = Promise.resolve();
  await act(async () => {
    ended = play
      .launch("battle", {
        config: { gameType: "Game 1", mapName: "Map 1" } as BattleConfig,
        executable: "/engines/spring",
        dataDir: "/data",
        about: { battle: { serverKey: KEY_A, id: 1, hosted: true } },
        onEngineStarted: () => store.setIngame(true),
      })
      .catch(() => {})
      .finally(() => store.setIngame(false));
  });
  wire.statuses.length = 0;
  return () =>
    act(async () => {
      wire.failLaunch();
      await ended;
    });
}

it.each(["beforeunload", "pagehide"])(
  "sends nothing when the launch fails after %s",
  async (event) => {
    const fail = await host();

    window.dispatchEvent(new Event(event));
    await fail();

    expect(wire.statuses).toEqual([]);
  },
);

it.each([
  ["a hidden page is shown again", "pagehide", "pageshow"],
  ["a cancelled unload is followed by a click", "beforeunload", "pointerdown"],
  ["a cancelled unload is followed by a key", "beforeunload", "keydown"],
])("catches up when %s", async (_name, leave, back) => {
  const fail = await host();

  window.dispatchEvent(new Event(leave));
  await fail();
  await act(async () => {
    window.dispatchEvent(new Event(back));
  });

  expect(wire.statuses.sort()).toEqual([`${KEY_A} false`, `${KEY_B} false`]);
});
