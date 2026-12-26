// @vitest-environment happy-dom

/**
 * A room against the computer that cannot start says why and waits for the
 * host to try again (issue #6764). `useHostContent` hands back a new target
 * object on every render, as the real one does.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QuickRoom } from "./QuickRoom";

vi.mock("../multiplayer/battles/useHostContent", () => ({
  hashFailureMessage: () => "",
  useHostContent: () => ({
    target: { executable: "/engine/spring", syncVersion: "2025.06.20" },
    ready: true,
    noEngine: false,
    gameFailed: false,
    mapFailed: false,
    gameName: "A game",
    mapName: "A map",
    modhash: 1,
    maphash: 2,
  }),
}));
vi.mock("../multiplayer/battles/hostEngineVersion", () => ({
  hostEngineVersion: async () => "2025.06.20",
}));

afterEach(cleanup);

/** Long enough for a start to fail and for any start after it to begin. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  });

it("tries once, keeps the reason on screen and starts again when asked", async () => {
  const taken = new Error("Port 8200 is already in use");
  // A third start hangs, so a drawer that retries by itself fails here at once.
  const onStart = vi
    .fn(() => new Promise<string | undefined>(() => {}))
    .mockRejectedValueOnce(taken)
    .mockRejectedValueOnce(taken);
  render(<QuickRoom blocked={null} onStart={onStart} />);

  await settle();
  expect(onStart).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert").textContent).toContain(
    "Port 8200 is already in use",
  );

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await settle();
  expect(onStart).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("alert").textContent).toContain(
    "Port 8200 is already in use",
  );
});
