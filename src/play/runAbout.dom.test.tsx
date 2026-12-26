// @vitest-environment happy-dom

/**
 * What a run is and where it came from, and the copy of it that survives the
 * page reloading (issue #6210). These drive the real provider with Rust's
 * answers stood in for.
 */

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BattleConfig, LaunchEvent } from "@/play/bindings";
import { PlayProvider, usePlay } from "./PlayProvider";

interface Launched {
  args: Record<string, unknown> & { runId: string };
  started: () => void;
  finish: () => void;
  fail: (e: Error) => void;
}
const launched: Launched[] = [];

const { playCancel, playStatus, mpRelayTraffic, mpFollowHostedGame } =
  vi.hoisted(() => ({
    mpFollowHostedGame: vi.fn(async () => ({ following: true })),
    playCancel: vi.fn(async () => ({ cancelled: true })),
    playStatus: vi.fn(async () => ({ runs: [] as string[] })),
    mpRelayTraffic: vi.fn(async () => ({
      relaying: false,
      bytesPerSecond: null as number | null,
    })),
  }));

vi.mock("@/play/bindings", () => ({
  playCancel,
  playStatus,
  playLaunchReplay: vi.fn(),
  playLaunchSave: vi.fn(),
  playLaunch: vi.fn(
    (
      args: Launched["args"] & {
        onEvent: { onmessage: (e: LaunchEvent) => void };
      },
    ) =>
      new Promise((resolve, reject) => {
        launched.push({
          args,
          started: () => args.onEvent.onmessage({ kind: "started" }),
          finish: () => resolve({ exitCode: 0, signal: null }),
          fail: reject,
        });
      }),
  ),
}));
vi.mock("@/multiplayer/bindings", () => ({
  mpFollowHostedGame,
  mpRelayTraffic,
}));
vi.mock("@/content/contentState", () => ({
  refreshContentState: vi.fn(async () => {
    throw new Error("not read in these tests");
  }),
}));
vi.mock("@/content/bindings", () => ({
  contentReplayPlaybackLaunch: vi.fn(),
}));
vi.mock("@/notify/notify", () => ({ notify: vi.fn(async () => {}) }));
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

const config = { gameType: "Game 1", mapName: "Map 1" } as BattleConfig;
const opts = { config, executable: "/engines/spring", dataDir: "/data" };

let play: ReturnType<typeof usePlay>;

function Probe() {
  play = usePlay();
  return null;
}

/** A provider as a fresh page draws it. */
async function draw() {
  await act(async () => {
    render(
      <PlayProvider>
        <Probe />
      </PlayProvider>,
    );
  });
}

/** Press launch and wait for the engine to be asked for. */
async function press(extra: Partial<Parameters<typeof play.launch>[1]> = {}) {
  const before = launched.length;
  act(() => {
    play.launch("skirmish", { ...opts, ...extra }).catch(() => {});
  });
  await waitFor(() => expect(launched.length).toBe(before + 1));
  const run = launched[before];
  if (!run) throw new Error("no launch was made");
  return run;
}

/** Launch, then reload the page while the engine is up. */
async function reloadDuring(extra: Parameters<typeof press>[0] = {}) {
  await draw();
  const run = await press(extra);
  act(() => run.started());
  cleanup();
  return run;
}

beforeEach(() => {
  launched.length = 0;
  sessionStorage.clear();
  window.location.hash = "#/play/skirmish?preset=1";
  playStatus.mockResolvedValue({ runs: [] });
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

it("records the screen on show, the game and the map", async () => {
  await draw();
  await press();

  expect(play.about).toEqual({
    screen: "/play/skirmish?preset=1",
    game: "Game 1",
    map: "Map 1",
  });
});

it("names the real game under a compatibility mutator", async () => {
  await draw();
  await press({
    config: {
      ...config,
      gameType: "Coilbox compat Game 1",
      modOptions: { coilbox_compat_base: "Game 1" },
    },
  });

  expect(play.about?.game).toBe("Game 1");
});

it("keeps what the caller says over what it would work out", async () => {
  await draw();
  await press({ about: { screen: "/warpath/a", game: "Picked" } });

  expect(play.about).toEqual({
    screen: "/warpath/a",
    game: "Picked",
    map: "Map 1",
  });
});

it("does not send the record to the launch command", async () => {
  await draw();
  const run = await press({ about: { screen: "/play/skirmish" } });

  expect(run.args).not.toHaveProperty("about");
});

it("gets the run back after a reload", async () => {
  const run = await reloadDuring({ relayed: true });
  playStatus.mockResolvedValue({ runs: [run.args.runId] });
  window.location.hash = "#/";

  await draw();

  await waitFor(() => expect(play.running).toBe(true));
  expect(play.kind).toBe("skirmish");
  expect(play.about).toEqual({
    screen: "/play/skirmish?preset=1",
    game: "Game 1",
    map: "Map 1",
  });
  expect(play.relayed).toBe(true);
  expect(mpRelayTraffic).not.toHaveBeenCalled();
});

it("follows a hosted battle's game again after a reload", async () => {
  for (const hosted of [true, false]) {
    const battle = { serverKey: "alice@bar:8200", id: 7, hosted };
    const run = await reloadDuring({ about: { battle } });
    playStatus.mockResolvedValue({ runs: [run.args.runId] });
    expect(mpFollowHostedGame).not.toHaveBeenCalled();

    await draw();

    await waitFor(() => expect(play.running).toBe(true));
    expect(mpFollowHostedGame.mock.calls).toEqual(
      hosted ? [[{ serverKey: "alice@bar:8200", runId: run.args.runId }]] : [],
    );
    cleanup();
    playStatus.mockResolvedValue({ runs: [] });
    mpFollowHostedGame.mockClear();
  }
});

it("takes nothing from another run's record, and asks the relay", async () => {
  await reloadDuring();
  playStatus.mockResolvedValue({ runs: ["another"] });
  mpRelayTraffic.mockResolvedValueOnce({ relaying: true, bytesPerSecond: 1 });

  await draw();

  await waitFor(() => expect(play.relayed).toBe(true));
  expect(play.kind).toBeNull();
  expect(play.about).toBeNull();
});

it("keeps the running game's record when it refuses a launch", async () => {
  const run = await reloadDuring();
  // The page that reloaded has not heard of the engine when launch is pressed.
  playStatus.mockResolvedValueOnce({ runs: [] });
  await draw();
  playStatus.mockResolvedValue({ runs: [run.args.runId] });

  await act(async () => {
    await expect(
      play.launch("campaign", { ...opts, about: { screen: "/campaign/a/b" } }),
    ).rejects.toThrow("a game is already running");
  });

  expect(play.kind).toBe("skirmish");
  expect(play.about?.screen).toBe("/play/skirmish?preset=1");
});

// What a reload does in the app: the webview drops the request behind the
// launch, Tauri sends it again, and Rust refuses the second copy. So the old
// page sees its launch fail while the engine is still up.
it("gets the run back when the old page's launch fails on the way out", async () => {
  await draw();
  const run = await press();
  act(() => run.started());
  await act(async () => run.fail(new Error("a game is already running")));
  cleanup();
  playStatus.mockResolvedValue({ runs: [run.args.runId] });

  await draw();

  await waitFor(() => expect(play.about?.game).toBe("Game 1"));
  expect(play.kind).toBe("skirmish");
});

it("has nothing to say once the game closes", async () => {
  await draw();
  const run = await press();
  act(() => run.started());

  await act(async () => run.finish());

  expect(play.about).toBeNull();
});

it("has nothing to say after a cancel", async () => {
  await draw();
  const run = await press();
  act(() => run.started());

  await act(() => play.cancel());

  expect(play.about).toBeNull();
});
