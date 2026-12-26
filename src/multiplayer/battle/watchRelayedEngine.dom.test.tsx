// @vitest-environment happy-dom

/**
 * Which launches name their engine to the relay sidecar, driven through the
 * real `PlayProvider` rather than by calling the callback by hand.
 *
 * The sidecar stops relaying when the process it was told to watch exits, so
 * these are two separate failures with two different costs. Not telling it
 * leaves a relay server holding a port and its bandwidth for the four minutes
 * of the sidecar's traffic backstop. Telling it about a game that has nothing
 * to do with the relay puts an unrelated process in charge of when somebody
 * else's match ends. So the tests below ask both questions: that a relayed
 * host says which run it started, and that nothing else says anything at all.
 *
 * The run id is what makes the first of those worth asserting. A test that
 * only checked the call happened would pass on a version that sent the wrong
 * run, and the wrong run is the whole hazard.
 *
 * The server key is the other half of the same hazard (issue #2099). It names
 * which relay is being told, so a launch that sent the right run to the wrong
 * connection would be handing an engine to a sidecar carrying somebody else's
 * battle. Both are asserted on every call below.
 */

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LaunchEvent } from "@/play/bindings";
import type { PlayTarget } from "@/play/config";
import { PlayProvider } from "@/play/PlayProvider";
import { runRecordOf } from "@/play/runAbout";
import { battleRoomHref } from "./battleRoomKey";
import { useBattleLaunch } from "./useBattleLaunch";

/** The launch arguments the fake `play_launch` was handed, one per launch. */
interface Launched {
  runId: string;
  started: () => void;
  exited: () => void;
  finish: () => void;
}

const launched: Launched[] = [];

vi.mock("@/play/bindings", () => ({
  playCancel: vi.fn(async () => ({ cancelled: false })),
  playLaunchReplay: vi.fn(),
  playLaunchSave: vi.fn(),
  playLaunch: vi.fn(
    (args: {
      runId: string;
      onEvent: { onmessage: (e: LaunchEvent) => void };
    }) =>
      new Promise<{ exitCode: number | null; signal: number | null }>(
        (resolve) => {
          launched.push({
            runId: args.runId,
            started: () => args.onEvent.onmessage({ kind: "started" }),
            exited: () => args.onEvent.onmessage({ kind: "exited", code: 0 }),
            finish: () => resolve({ exitCode: 0, signal: null }),
          });
        },
      ),
  ),
}));

const { mpWatchEngine, mpFollowHostedGame, mpBuildHostConfig } = vi.hoisted(
  () => ({
    mpWatchEngine: vi.fn(async () => ({ watching: true })),
    mpFollowHostedGame: vi.fn(async () => ({ following: true })),
    // Whether the battle on this connection is going through the relay, which is
    // what Rust answers from the relay handle it built the config out of. Every
    // test replaces this through `relayedBattleOn`, so the argument is here to
    // fix the shape rather than to be read.
    mpBuildHostConfig: vi.fn(async (_args: { serverKey: string }) => ({
      config: { gameType: "g", mapName: "m" },
      relayed: false,
    })),
  }),
);

vi.mock("../bindings", () => ({
  mpBuildHostConfig,
  mpFollowHostedGame,
  mpBuildBattleConfig: vi.fn(async () => ({
    config: {
      gameType: "g",
      mapName: "m",
      hostIp: "198.51.100.4",
      hostPort: 8452,
    },
    natType: "0",
  })),
  mpProbeHost: vi.fn(async () => ({ outcome: "silent" })),
  mpWatchEngine,
}));

// Everything the launch path touches on its way past that is not the subject
// here: the replay snapshot either side of a run, and the settings-backed store
// it would file provenance in.
vi.mock("@/content/bindings", () => ({
  contentListReplays: vi.fn(async () => ({ replays: [] })),
}));
vi.mock("@/content/replayUserState", () => ({
  useReplayUserState: () => ({ setProvenance: vi.fn() }),
}));
vi.mock("@/play/tagReplayProvenance", () => ({ tagFreshReplay: vi.fn() }));
vi.mock("@/notify/notify", () => ({ notify: vi.fn(async () => {}) }));
// The crash drawer opens on a bad exit and drags the whole settings tree in
// with it. Nothing here exits badly.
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

const target: PlayTarget = {
  enginePath: "/engines/recoil-2026",
  executable: "/engines/recoil-2026/spring",
  dataDir: "/data",
  engineVersion: "2026.01",
};

const ALICE = "alice@bar:8200";
const BOB = "bob@baz:8200";

/** Starts a battle the moment it renders, the way the host's Start button does. */
function Launcher({
  host,
  serverKey,
  direct = false,
}: {
  host: boolean;
  serverKey: string;
  direct?: boolean;
}) {
  const { launch } = useBattleLaunch(serverKey, target, host, null, direct, 7);
  return (
    <button type="button" onClick={() => void launch()}>
      start
    </button>
  );
}

/** Render, press start, and wait for the engine to have been launched. */
async function launchBattle(
  host: boolean,
  serverKey = ALICE,
  direct = false,
): Promise<Launched> {
  const before = launched.length;
  const { getByText } = render(
    <PlayProvider>
      <Launcher host={host} serverKey={serverKey} direct={direct} />
    </PlayProvider>,
  );
  getByText("start").click();
  await waitFor(() => expect(launched).toHaveLength(before + 1));
  const run = launched[before];
  if (!run) throw new Error("no launch was made");
  return run;
}

/**
 * Say that the battle on one connection is going through this machine's relay,
 * and that every other connection's is not.
 *
 * The shape Rust answers in: the verdict rides on the host config, built from
 * the relay handle held against the connection that was asked about.
 */
function relayedBattleOn(relayedKey: string | null) {
  mpBuildHostConfig.mockImplementation(
    async ({ serverKey }: { serverKey: string }) => ({
      config: { gameType: "g", mapName: "m" },
      relayed: serverKey === relayedKey,
    }),
  );
}

beforeEach(() => {
  launched.length = 0;
  relayedBattleOn(null);
  // `Channel` asks Tauri for a callback id the moment it is built, and there is
  // no Tauri behind a test. The provider only reads messages back out of the
  // channel it made, so handing the callback straight back is enough.
  (
    globalThis as unknown as { window: Record<string, unknown> }
  ).window.__TAURI_INTERNALS__ = {
    transformCallback: (cb: unknown) => cb,
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("names the run it started to the sidecar when the battle is relayed", async () => {
  relayedBattleOn(ALICE);

  const run = await launchBattle(true);
  run.started();

  await waitFor(() =>
    expect(mpWatchEngine).toHaveBeenCalledWith({
      serverKey: ALICE,
      runId: run.runId,
    }),
  );
  expect(mpWatchEngine).toHaveBeenCalledTimes(1);
  // The battle's own room is the screen to go back to (issue #6210).
  expect(runRecordOf(run.runId)?.about.screen).toBe(battleRoomHref(ALICE));
});

function Host({ onEngineStarted }: { onEngineStarted: () => void }) {
  const { launch } = useBattleLaunch(ALICE, target, true);
  return (
    <button type="button" onClick={() => void launch({ onEngineStarted })}>
      host now
    </button>
  );
}

// The topbar shows this battle only for its own run, so the record says which
// battle that was (issue #6210).
it("keeps which battle the run was launched from", async () => {
  const run = await launchBattle(true);
  expect(runRecordOf(run.runId)?.about.battle).toEqual({
    serverKey: ALICE,
    id: 7,
    hosted: true,
  });
});

// A direct room keeps a returning player's script password the same.
it("says whether the battle is in a direct room when it asks for the config", async () => {
  for (const direct of [true, false]) {
    const before = launched.length;
    const { getByText, unmount } = render(
      <PlayProvider>
        <Launcher host serverKey={ALICE} direct={direct} />
      </PlayProvider>,
    );
    getByText("start").click();
    await waitFor(() => expect(launched).toHaveLength(before + 1));
    expect(mpBuildHostConfig).toHaveBeenLastCalledWith({
      serverKey: ALICE,
      direct,
    });
    unmount();
  }
});

it("tells the room when the engine exists, for a host's in-game flag", async () => {
  const onEngineStarted = vi.fn();
  const { getByText } = render(
    <PlayProvider>
      <Host onEngineStarted={onEngineStarted} />
    </PlayProvider>,
  );

  getByText("host now").click();
  await waitFor(() => expect(launched).toHaveLength(1));
  expect(onEngineStarted).not.toHaveBeenCalled();

  launched[0]?.started();
  expect(onEngineStarted).toHaveBeenCalledTimes(1);
});

it("lets players back into a game hosted on a lobby server, relayed or not", async () => {
  for (const relayedKey of [ALICE, null]) {
    relayedBattleOn(relayedKey);
    const run = await launchBattle(true);
    expect(mpFollowHostedGame).not.toHaveBeenCalled();
    run.started();
    expect(mpFollowHostedGame).toHaveBeenCalledTimes(1);
    expect(mpFollowHostedGame).toHaveBeenCalledWith({
      serverKey: ALICE,
      runId: run.runId,
    });
    cleanup();
    mpFollowHostedGame.mockClear();
  }
});

it("follows no game in a direct room or hosted by somebody else", async () => {
  for (const [host, direct] of [
    [true, true],
    [false, false],
    [false, true],
  ] as const) {
    const run = await launchBattle(host, ALICE, direct);
    run.started();
    cleanup();
  }
  expect(mpFollowHostedGame).not.toHaveBeenCalled();
});

it("carries on with the game when it cannot be followed", async () => {
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  mpFollowHostedGame.mockRejectedValueOnce(new Error("no such command"));
  const onEngineStarted = vi.fn();
  const { getByText, container } = render(
    <PlayProvider>
      <Host onEngineStarted={onEngineStarted} />
    </PlayProvider>,
  );
  getByText("host now").click();
  await waitFor(() => expect(launched).toHaveLength(1));
  launched[0]?.started();
  await waitFor(() => expect(warned).toHaveBeenCalled());
  launched[0]?.finish();
  expect(onEngineStarted).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("no such command");
  warned.mockRestore();
});

it("waits for the engine to exist rather than firing on any news of it", async () => {
  relayedBattleOn(ALICE);

  const run = await launchBattle(true);
  expect(mpWatchEngine).not.toHaveBeenCalled();

  // An engine that has ended is not one to watch, and Rust would have no pid to
  // answer with anyway. Only `started` says a process is there to be named.
  run.exited();
  expect(mpWatchEngine).not.toHaveBeenCalled();

  run.started();
  await waitFor(() => expect(mpWatchEngine).toHaveBeenCalledTimes(1));
});

it("says nothing for a battle hosted without the relay", async () => {
  relayedBattleOn(null);

  const run = await launchBattle(true);
  run.started();
  run.finish();

  await waitFor(() => expect(launched).toHaveLength(1));
  expect(mpWatchEngine).not.toHaveBeenCalled();
});

it("says nothing for a game this coilbox is only joining", async () => {
  // A joiner in somebody else's relayed battle. This machine runs no sidecar
  // for a battle it did not open, so there is nothing here to name an engine
  // to whatever the host's connection is doing.
  relayedBattleOn(ALICE);

  const run = await launchBattle(false);
  run.started();
  run.finish();

  await waitFor(() => expect(launched).toHaveLength(1));
  expect(mpWatchEngine).not.toHaveBeenCalled();
});

/**
 * Issue #2099: a launch asks the connection its own battle is on, not "is
 * anything on this machine being relayed".
 *
 * The two battles here are both hosted by this client and only one of them is
 * relayed. A launch that read a machine-wide answer would name bob's engine to
 * the sidecar carrying alice's battle, and the sidecar stops relaying when the
 * process it was named exits, so bob quitting would drop everybody playing in
 * alice's game.
 */
it("asks about the battle it is launching and not about the machine", async () => {
  relayedBattleOn(ALICE);

  const bobsGame = await launchBattle(true, BOB);
  bobsGame.started();
  bobsGame.finish();
  await waitFor(() => expect(launched).toHaveLength(1));
  expect(mpWatchEngine).not.toHaveBeenCalled();

  cleanup();
  const alicesGame = await launchBattle(true, ALICE);
  alicesGame.started();
  await waitFor(() =>
    expect(mpWatchEngine).toHaveBeenCalledWith({
      serverKey: ALICE,
      runId: alicesGame.runId,
    }),
  );
  expect(mpWatchEngine).toHaveBeenCalledTimes(1);
});
