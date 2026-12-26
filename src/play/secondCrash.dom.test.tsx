// @vitest-environment happy-dom

/**
 * Two crashes in one session (issue #6819). The real provider and the real
 * drawer, with Rust's answers stood in for.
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
import { afterEach, expect, it, vi } from "vitest";
import type { BattleConfig } from "@/play/bindings";
import { PlayProvider, usePlay } from "./PlayProvider";

vi.mock("@/play/bindings", () => ({
  playCancel: vi.fn(async () => ({ cancelled: true })),
  playStatus: vi.fn(async () => ({ runs: [] as string[] })),
  playRecordSaves: vi.fn(async () => ({ recorded: 0 })),
  playLaunch: vi.fn(async () => ({ exitCode: null, signal: 11 })),
  playInfolog: vi.fn(async () => ({ log: null })),
  playEngineOutput: vi.fn(async () => ({ log: null })),
  playSystemInfo: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.0.0" }));
vi.mock("@/multiplayer/bindings", () => ({
  mpRelayTraffic: vi.fn(async () => ({ relaying: false })),
}));
vi.mock("@/content/bindings", () => ({
  contentReplayPlaybackLaunch: vi.fn(),
  contentOpenPath: vi.fn(),
}));
vi.mock("@/content/contentState", () => ({
  refreshContentState: vi.fn(async () => {
    throw new Error("not read in these tests");
  }),
}));
vi.mock("@/notify/notify", () => ({ notify: vi.fn(async () => {}) }));
vi.mock("@/play/engineVersion", () => ({
  installedEngineVersion: vi.fn(async () => "2025.06.19"),
}));

function Screen() {
  const { launch } = usePlay();
  return (
    <button
      type="button"
      onClick={() => {
        launch("skirmish", {
          config: { gameType: "g", mapName: "m" } as BattleConfig,
          executable: "/engines/spring",
          dataDir: "/data",
          about: { screen: "/skirmish" },
        }).catch(() => {});
      }}
    >
      play
    </button>
  );
}

afterEach(cleanup);

const copyButton = () =>
  screen.findByRole("button", { name: /^(Copied|Copy crash report)$/ });

it("offers to copy the second crash's report after the first was copied", async () => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    transformCallback: (cb: unknown) => cb,
  };
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn(async () => {}) },
    configurable: true,
  });
  await act(async () => {
    render(
      <MemoryRouter>
        <PlayProvider>
          <Screen />
        </PlayProvider>
      </MemoryRouter>,
    );
  });

  fireEvent.click(screen.getByText("play"));
  fireEvent.click(await copyButton());
  await waitFor(async () =>
    expect((await copyButton()).textContent).toBe("Copied"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.queryByText("The game stopped unexpectedly")).toBeNull(),
  );

  fireEvent.click(screen.getByText("play"));
  expect((await copyButton()).textContent).toBe("Copy crash report");
});
