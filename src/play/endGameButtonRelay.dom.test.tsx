// @vitest-environment happy-dom

/**
 * The topbar's X on a game the host is relaying (issue #2024).
 *
 * Ending a relayed game ends it for everybody connected through this machine,
 * so the button that used to do it on the first press must not any more, while
 * the button on an ordinary game still must. What the relay is carrying is the
 * relay pill's to say, in `relayIndicator.dom.test.tsx`.
 *
 * Radix's popover is stood in for, as it is everywhere else in this repo that
 * tests a confirmation. That means its content is always in the document here,
 * so what these tests can ask is which button calls what, not whether Radix
 * opens.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EndGameButton from "./EndGameButton";
import { ASK_EVERY_MS } from "./relayCarrying";

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

const cancel = vi.fn();
let running = true;
let starting = false;
let relayed = false;

vi.mock("./PlayProvider", () => ({
  usePlay: () => ({ running, starting, relayed, cancel }),
}));

const relayTraffic = vi.fn();

vi.mock("@/multiplayer/bindings", () => ({
  mpRelayTraffic: (args: Record<string, never>) => relayTraffic(args),
}));

/** What the backend says about the relay behind the game, from here on. */
function carrying(bytesPerSecond: number | null) {
  relayTraffic.mockResolvedValue({ relaying: true, bytesPerSecond });
}

/** No relay behind this game at all, which is the ordinary answer. */
function noRelay() {
  relayTraffic.mockResolvedValue({ relaying: false, bytesPerSecond: null });
}

/**
 * Draw the X for a run that is or is not the one going through the relay, and
 * let the first poll land.
 *
 * Which run the relay is carrying is settled by the launch and reaches the
 * button through `usePlay`, so it is stubbed here. That the launch sets it for
 * the right run, and for no other, is `endGameButtonRelayedRun.dom.test.tsx`
 * driving the real provider (issue #2097).
 */
async function drawButton(throughTheRelay: boolean) {
  relayed = throughTheRelay;
  await act(async () => {
    render(<EndGameButton />);
  });
}

const pressX = () =>
  fireEvent.click(screen.getByRole("button", { name: "End game" }));

const warning = () => screen.queryByText(/ends it for everybody playing in it/);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  running = true;
  starting = false;
  relayed = false;
  cancel.mockClear();
  relayTraffic.mockReset();
  noRelay();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("an ordinary battle", () => {
  /**
   * Most games are not relayed and there is nothing to say about them, so the
   * X has nothing beside it and no warning behind it.
   */
  it("draws the X and nothing else", async () => {
    carrying(41984);
    await drawButton(false);

    expect(document.body.textContent).toBe("");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  /** And it never asks, so an ordinary game pays nothing for this feature. */
  it("does not ask the backend anything, then or a second later", async () => {
    await drawButton(false);
    await act(async () => {
      vi.advanceTimersByTime(ASK_EVERY_MS * 5);
    });

    expect(relayTraffic).not.toHaveBeenCalled();
  });

  /**
   * Its X still ends the game on the first press, as it always has.
   *
   * With a rate waiting to be handed over, so that a button which asked when
   * it should not have is caught here too rather than only by the tests above.
   */
  it("ends the game from the X without asking", async () => {
    carrying(41984);
    await drawButton(false);

    pressX();

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("a relayed battle", () => {
  /**
   * A sidecar that has gone, after a battle whose route this client still
   * remembers. There is nothing left to end for anybody else.
   */
  it("does not ask when the backend says there is no relay", async () => {
    noRelay();
    await drawButton(true);

    expect(warning()).toBeNull();
    pressX();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  /** Ending it is two presses, and the first one says what the second will do. */
  it("asks before ending the game, and says who else it ends it for", async () => {
    carrying(41984);
    await drawButton(true);

    pressX();
    expect(cancel).not.toHaveBeenCalled();

    expect(warning()).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "End it for everybody" }),
    );
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

/**
 * The whole of issue #2094, from the X's side.
 *
 * The warning used to be drawn from the figure, so anything that took the
 * figure away took the warning with it and left the X ending everybody's game
 * on the first press. The backend now answers the two separately, and these are
 * the cases where they disagree.
 */
describe("a relay coilbox can see but cannot get a figure out of", () => {
  it("still asks before the X ends everybody's game", async () => {
    carrying(null);
    await drawButton(true);

    pressX();

    expect(cancel).not.toHaveBeenCalled();
    expect(warning()).toBeTruthy();
  });

  /**
   * A poll that never landed. The command cannot fail in Rust, so a rejection
   * is the IPC dropping a message, and one dropped message must not quietly
   * take the warning off a button that ends everybody's game.
   */
  it("keeps the warning when a poll fails outright", async () => {
    carrying(41984);
    await drawButton(true);
    expect(warning()).toBeTruthy();

    relayTraffic.mockRejectedValue(new Error("the call never landed"));
    await act(async () => {
      vi.advanceTimersByTime(ASK_EVERY_MS);
    });

    pressX();
    expect(cancel).not.toHaveBeenCalled();
  });
});

/** Before the engine exists the X abandons the launch. */
it("cancels a launch that is still getting ready", async () => {
  running = false;
  starting = true;
  await drawButton(true);

  fireEvent.click(screen.getByRole("button", { name: "Cancel launch" }));

  expect(cancel).toHaveBeenCalledTimes(1);
  expect(relayTraffic).not.toHaveBeenCalled();
});

/** Nothing runs at all while no game is, which is most of the time. */
it("draws nothing and asks nothing while no game is running", async () => {
  running = false;
  await drawButton(true);
  await act(async () => {
    vi.advanceTimersByTime(ASK_EVERY_MS * 5);
  });

  expect(relayTraffic).not.toHaveBeenCalled();
  expect(screen.queryByRole("button")).toBeNull();
});
