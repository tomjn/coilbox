// @vitest-environment happy-dom

/**
 * The question behind the topbar's X belongs to the game it was asked about
 * (issue #6819). This draws the real popover, which
 * `endGameButtonRelay.dom.test.tsx` stands in for, because what is asked here is
 * whether it is open.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import EndGameButton from "./EndGameButton";

const play = vi.hoisted(() => ({
  running: true,
  starting: false,
  relayed: true,
  cancel: vi.fn(),
}));
vi.mock("./PlayProvider", () => ({ usePlay: () => ({ ...play }) }));
vi.mock("@/multiplayer/bindings", () => ({
  mpRelayTraffic: vi.fn(async () => ({ relaying: true, bytesPerSecond: 1 })),
}));

afterEach(cleanup);

it("is closed when the next relayed game starts, after the last ended with it open", async () => {
  const view = render(<EndGameButton />);
  await act(async () => {});
  const setRunning = (running: boolean) =>
    act(async () => {
      play.running = running;
      view.rerender(<EndGameButton />);
    });
  const question = () =>
    screen.queryByRole("button", { name: "End it for everybody" });
  const pressX = () =>
    fireEvent.click(screen.getByRole("button", { name: "End game" }));

  pressX();
  expect(question()).toBeTruthy();

  await setRunning(false);
  expect(question()).toBeNull();
  await setRunning(true);
  expect(question()).toBeNull();

  // The X still asks about the new game.
  pressX();
  expect(question()).toBeTruthy();
  expect(play.cancel).not.toHaveBeenCalled();
});
