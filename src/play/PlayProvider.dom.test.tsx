// @vitest-environment happy-dom

/**
 * After an engine exits, `start` asks Rust to record the saves the game made
 * (issue #6377). These drive the real provider with Rust's answers stood in for.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BattleConfig } from "@/play/bindings";
import { PlayProvider, usePlay } from "./PlayProvider";

const m = vi.hoisted(() => ({
  playRecordSaves: vi.fn(async () => ({ recorded: 0 })),
  installedEngineVersion: vi.fn(
    async (): Promise<string | null> => "2025.06.19",
  ),
  playLaunch: vi.fn(async () => m.outcome),
  outcome: { exitCode: 0, signal: null } as {
    exitCode: number | null;
    signal: number | null;
  },
}));

vi.mock("@/play/bindings", () => ({
  playCancel: vi.fn(async () => ({ cancelled: true })),
  playStatus: vi.fn(async () => ({ runs: [] as string[] })),
  playRecordSaves: m.playRecordSaves,
  playLaunch: m.playLaunch,
  playLaunchSave: vi.fn(async () => m.outcome),
  playLaunchReplay: vi.fn(async () => m.outcome),
}));
vi.mock("@/multiplayer/bindings", () => ({
  mpRelayTraffic: vi.fn(async () => ({ relaying: false })),
}));
vi.mock("@/content/bindings", () => ({
  contentReplayPlaybackLaunch: vi.fn(),
}));
vi.mock("@/content/contentState", () => ({
  refreshContentState: vi.fn(async () => {
    throw new Error("not read in these tests");
  }),
}));
vi.mock("@/notify/notify", () => ({ notify: vi.fn(async () => {}) }));
vi.mock("@/play/pages/components/CrashDrawer", () => ({
  CrashDrawer: () => null,
}));
vi.mock("@/play/engineVersion", () => ({
  installedEngineVersion: m.installedEngineVersion,
}));
vi.mock("@/play/useCrashTriage", () => ({
  useCrashTriage: () => ({
    triage: null,
    open: false,
    setOpen: vi.fn(),
    inspect: vi.fn(async () => {}),
  }),
}));

const config = { gameType: "g", mapName: "m" } as BattleConfig;

/** What each launch's promise answered, newest last. */
const settled: string[] = [];

function Screen() {
  const { launch, launchSave, launchReplay } = usePlay();
  const done = (o: { exitCode: number | null }) =>
    settled.push(`done ${o.exitCode}`);
  const failed = (e: Error) => settled.push(`failed ${e.message}`);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          launch("skirmish", {
            config,
            executable: "/engines/spring",
            dataDir: "/data",
            about: { screen: "/skirmish" },
          }).then(done, failed);
        }}
      >
        skirmish
      </button>
      <button
        type="button"
        onClick={() => {
          launch("campaign", {
            config,
            executable: "/engines/spring",
            dataDir: "/data",
            about: { screen: "/campaign/c1/m1", title: "Beachhead" },
          }).then(done, failed);
        }}
      >
        campaign
      </button>
      <button
        type="button"
        onClick={() => {
          launchSave({
            savePath: "/data/Saves/a.ssf",
            executable: "/engines/spring",
            dataDir: "/data",
            about: { screen: "/saves" },
          }).then(done, failed);
        }}
      >
        save
      </button>
      <button
        type="button"
        onClick={() => {
          launchReplay({
            demoPath: "/data/demos/a.sdfz",
            executable: "/engines/spring",
            dataDir: "/data",
            about: { screen: "/replays" },
          }).then(done, failed);
        }}
      >
        replay
      </button>
    </>
  );
}

async function draw() {
  await act(async () => {
    render(
      <MemoryRouter>
        <PlayProvider>
          <Screen />
        </PlayProvider>
      </MemoryRouter>,
    );
  });
}

async function press(label: string) {
  fireEvent.click(screen.getByText(label));
  await waitFor(() => expect(settled.length).toBeGreaterThan(0));
}

beforeEach(() => {
  settled.length = 0;
  m.outcome = { exitCode: 0, signal: null };
  m.playRecordSaves.mockResolvedValue({ recorded: 0 });
  m.installedEngineVersion.mockResolvedValue("2025.06.19");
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

it("records the saves of a skirmish after the engine exits", async () => {
  await draw();
  await press("skirmish");

  await waitFor(() => expect(m.playRecordSaves).toHaveBeenCalledTimes(1));
  expect(m.installedEngineVersion).toHaveBeenCalledWith("/engines/spring");
  expect(m.playRecordSaves).toHaveBeenCalledWith({
    runId: expect.any(String),
    dataDir: "/data",
    startedMs: expect.any(Number),
    kind: "skirmish",
    screen: "/skirmish",
    title: undefined,
    engineVersion: "2025.06.19",
    resumed: undefined,
  });
});

// Rust reads the engine's logs when `playRecordSaves` is called, and the next
// launch overwrites them, so the version cannot be looked up after the exit.
it("looks the engine's version up before the engine starts, not after it exits", async () => {
  await draw();
  await press("skirmish");

  await waitFor(() => expect(m.playRecordSaves).toHaveBeenCalledTimes(1));
  expect(m.installedEngineVersion).toHaveBeenCalledTimes(1);
  expect(m.installedEngineVersion.mock.invocationCallOrder[0]).toBeLessThan(
    m.playLaunch.mock.invocationCallOrder[0] ?? 0,
  );
});

it("passes a campaign mission's title", async () => {
  await draw();
  await press("campaign");

  await waitFor(() => expect(m.playRecordSaves).toHaveBeenCalledTimes(1));
  expect(m.playRecordSaves).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "campaign",
      screen: "/campaign/c1/m1",
      title: "Beachhead",
    }),
  );
});

it("passes the save a save run resumed", async () => {
  await draw();
  await press("save");

  await waitFor(() => expect(m.playRecordSaves).toHaveBeenCalledTimes(1));
  expect(m.playRecordSaves).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "save",
      resumed: "/data/Saves/a.ssf",
    }),
  );
});

it("leaves the launch's outcome alone when recording fails", async () => {
  m.playRecordSaves.mockRejectedValue(new Error("disk full"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await draw();
  await press("skirmish");

  await waitFor(() => expect(warn).toHaveBeenCalled());
  expect(settled).toEqual(["done 0"]);
  warn.mockRestore();
});

it("records nothing when the engine's version is not known", async () => {
  m.installedEngineVersion.mockResolvedValue(null);
  await draw();
  await press("skirmish");

  await waitFor(() => expect(m.installedEngineVersion).toHaveBeenCalled());
  expect(m.playRecordSaves).not.toHaveBeenCalled();
});

it("does not record after a replay", async () => {
  await draw();
  await press("replay");

  expect(settled).toEqual(["done 0"]);
  expect(m.installedEngineVersion).not.toHaveBeenCalled();
  expect(m.playRecordSaves).not.toHaveBeenCalled();
});
