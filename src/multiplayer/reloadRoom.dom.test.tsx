// @vitest-environment happy-dom

/**
 * Where a reload on the battle room lands while the room is still up (issue
 * #6262). The page's route can load before the connections Rust kept open are
 * reattached, so these drive the real provider and router with Rust's answers
 * held back until the test lets them through.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";

type ActiveKeys = () => Promise<{ keys: string[] }>;

const wire = vi.hoisted(() => ({
  /** Rust's answer to which connections are still open. */
  activeKeys: (async () => ({ keys: [] })) as ActiveKeys,
}));

vi.mock("@tauri-apps/api/core", async () =>
  (await import("./lobbyStoreMocks.testhelper")).tauriCoreStub(),
);
vi.mock("@picoframe/frame", async (importOriginal) => {
  const react = await import("react");
  return {
    ...(await importOriginal<typeof import("@picoframe/frame")>()),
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
  mpActiveKeys: () => wire.activeKeys(),
  mpReattach: async ({ onEvent }: { onEvent: FakeChannel }) => {
    onEvent.onmessage?.({ kind: "phase", phase: "ready", agreement: null });
    return { reattached: true };
  },
  mpSnapshot: async () => ({
    state: (await import("./lobbyStoreMocks.testhelper")).emptyLobbyState(),
  }),
}));
vi.mock("../lobby-servers/bindings", async () =>
  (await import("./lobbyStoreMocks.testhelper")).lobbyServerBindings(),
);

import type { FakeChannel } from "./lobbyStoreMocks.testhelper";
import { RevealedRouteGate } from "./RevealedRouteGate";
import { MultiplayerProvider } from "./store";

const ROOM_KEY = "Host@127.0.0.1:8200";

/** A fresh page on the battle room. */
async function reloadOnTheRoom() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={["/battle"]}>
        <MultiplayerProvider>
          <Routes>
            <Route
              path="/battle"
              element={
                <RevealedRouteGate>
                  <p>room</p>
                </RevealedRouteGate>
              }
            />
            <Route path="/lobby" element={<p>lobby</p>} />
          </Routes>
        </MultiplayerProvider>
      </MemoryRouter>,
    );
  });
}

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
});

afterEach(cleanup);

it("stays on the room while Rust is asked what is still open", async () => {
  let answer: (v: { keys: string[] }) => void = () => {};
  wire.activeKeys = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  await reloadOnTheRoom();

  expect(screen.queryByText("lobby")).toBeNull();

  await act(async () => answer({ keys: [ROOM_KEY] }));

  expect(screen.getByText("room")).toBeTruthy();
});

it("sends a player with nothing open to the lobby page", async () => {
  wire.activeKeys = () => Promise.resolve({ keys: [] });
  await reloadOnTheRoom();

  expect(screen.getByText("lobby")).toBeTruthy();
});
