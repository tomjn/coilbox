// @vitest-environment happy-dom

/**
 * The top bar pill for the relay on this machine.
 *
 * Two relays can be behind it and they need opposite things, so most of this
 * is about telling them apart. Our own battle's relay offers the way back and a
 * Close that asks first. A relay an earlier coilbox left running offers only to
 * ask it to stop, which it refuses while it carries a game.
 *
 * The popover is stood in for so its contents are always drawn, and the
 * bindings, the store, the router and the leave helper so nothing leaves the
 * test.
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
import { recordHostingRoute } from "@/direct/hostingRoute";
import { ASK_EVERY_MS, RELAY_CARRYING_DETAIL } from "@/play/relayCarrying";
import RelayIndicator from "./RelayIndicator";

const traffic = vi.fn();
const leftRunning = vi.fn();
const leftover = vi.fn();
const leave = vi.fn();
const navigate = vi.fn();
const play = { running: false, relayed: false };

vi.mock("./bindings", () => ({
  mpRelayTraffic: (args: Record<string, never>) => traffic(args),
  mpRelayLeftRunning: (args: Record<string, never>) => leftRunning(args),
  mpLeftoverRelayAgent: (args: Record<string, never>) => leftover(args),
  mpAskLeftoverRelayToStop: vi.fn(),
}));

vi.mock("@/play/PlayProvider", () => ({ usePlay: () => play }));

vi.mock("./store", () => ({
  // The focused connection is not the one hosting through the relay, so a pill
  // acting on the focus would leave or open the wrong battle (issue #2844).
  useMultiplayer: () => ({ activeKey: "alice@other:8200" }),
}));

vi.mock("./battle/leaveBattle", () => ({
  leaveBattle: (serverKey: string) => leave(serverKey),
}));

vi.mock("@/notify/notify", () => ({ notify: vi.fn() }));

vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router")>()),
  useNavigate: () => navigate,
}));

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

const KEY = "alice@bar:8200";
const OTHER_KEY = "alice@other:8200";

/** Draw the pill and let the first answers land. */
async function draw() {
  await act(async () => {
    render(<RelayIndicator />);
  });
}

/** The pill itself, or null when there is none. */
const pill = () => screen.queryByRole("button", { name: /Relay/ });

/** Let a second pass, and whatever it asks be answered. */
async function aSecondLater() {
  await act(async () => {
    vi.advanceTimersByTime(ASK_EVERY_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  traffic.mockReset();
  leftRunning.mockReset();
  leftover.mockReset();
  leave.mockReset();
  navigate.mockReset();
  traffic.mockResolvedValue({ relaying: false, bytesPerSecond: null });
  leftRunning.mockResolvedValue({ relaying: false, bytesPerSecond: null });
  leftover.mockResolvedValue({ pid: null, ours: false });
  leave.mockResolvedValue({});
  play.running = false;
  play.relayed = false;
  recordHostingRoute(KEY, null);
  recordHostingRoute(OTHER_KEY, null);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  recordHostingRoute(KEY, null);
  recordHostingRoute(OTHER_KEY, null);
});

/** Nearly every session. There is nothing to draw and nothing to keep asking. */
it("draws nothing and asks nothing more when there is no relay", async () => {
  await draw();
  await act(async () => {
    vi.advanceTimersByTime(ASK_EVERY_MS * 5);
  });

  expect(pill()).toBeNull();
  expect(traffic).not.toHaveBeenCalled();
  expect(leftRunning).toHaveBeenCalledTimes(1);
});

describe("our own relayed battle", () => {
  beforeEach(() => {
    recordHostingRoute(KEY, "relay");
    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: 0 });
  });

  // A battle waiting for players carries nothing, and that is not a fault, so
  // the pill says the relay is up as well as saying what it is carrying.
  it("says the relay is up while nothing is going through it", async () => {
    await draw();
    expect(pill()?.textContent).toBe("Relay running, no traffic");

    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: 41984 });
    await aSecondLater();
    expect(pill()?.textContent).toBe("Relaying 41 KB/s");
  });

  // The lobby names each joiner and coilbox lets them through, and the relay
  // hears from them once their game starts. The panel shows both.
  it("shows only its dot in a narrow topbar, and keeps the words", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(414);
    await act(async () => {
      render(
        <header>
          <RelayIndicator />
        </header>,
      );
    });
    const words = screen.getByText("Relay running, no traffic");
    expect(words.className).toBe("sr-only");
    expect(pill()?.title).toBe("Relay running, no traffic");
    vi.restoreAllMocks();
  });

  it("says who has been let through and who has been heard from", async () => {
    traffic.mockResolvedValue({
      relaying: true,
      bytesPerSecond: 0,
      letThrough: 3,
      heardFrom: 1,
    });
    await draw();
    expect(
      screen.getByText("Addresses let through").nextElementSibling?.textContent,
    ).toBe("3");
    expect(
      screen.getByText("Heard from in the last 15 seconds").nextElementSibling
        ?.textContent,
    ).toBe("1");
  });

  // A relay with no counts to give, and a zero here would read as nobody
  // having been let through.
  it("leaves the counts out when the relay has not given any", async () => {
    await draw();
    expect(screen.queryByText("Addresses let through")).toBeNull();
  });

  // Issue #1698. A relay reached over TLS can add delay, and the host is told
  // why rather than left to wonder. A relay on UDP says nothing about it.
  it("says when the relay is reached over TLS", async () => {
    await draw();
    expect(screen.queryByText(/over TLS/)).toBeNull();

    traffic.mockResolvedValue({
      relaying: true,
      bytesPerSecond: 0,
      overTls: true,
    });
    await aSecondLater();
    expect(screen.getByText(/reaches the relay over TLS/)).toBeTruthy();
  });

  it("takes the host back to the battle, on the server it is on", async () => {
    await draw();
    fireEvent.click(screen.getByRole("button", { name: "Go to battle" }));
    expect(navigate).toHaveBeenCalledWith("/battle?server=alice%40bar%3A8200");
  });

  // Everybody in the battle is removed, so it asks, and only closes on the
  // second press.
  it("asks before closing the battle, then closes it", async () => {
    await draw();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText(/Close this battle\?/)).toBeTruthy();
    expect(leave).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close battle" }));
    });
    expect(leave).toHaveBeenCalledWith("alice@bar:8200");
    expect(navigate).toHaveBeenCalledWith("/battles");
  });

  // Issue #6210. The topbar's game indicator carries no figure, so this pill
  // stays up during the game and follows the relay through it.
  it("keeps saying what it carries while the relayed game is running", async () => {
    play.running = true;
    play.relayed = true;
    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: 41984 });
    await draw();
    expect(pill()?.textContent).toBe("Relaying 41 KB/s");
    expect(screen.getByTitle(RELAY_CARRYING_DETAIL)).toBe(pill());

    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: 0 });
    await aSecondLater();
    expect(pill()?.textContent).toBe("Relay running, no traffic");
  });

  // A sidecar coilbox has stopped hearing from. No rate is invented for it.
  it("says a relay is there without inventing a rate for it", async () => {
    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: null });
    await draw();
    expect(pill()?.textContent).toBe("Relay running");
  });

  // Only during the game is every other player's traffic passing through.
  it("says nothing about other players' traffic before the game", async () => {
    await draw();
    expect(screen.queryByTitle(RELAY_CARRYING_DETAIL)).toBeNull();
  });

  it("goes when the relay does", async () => {
    await draw();
    expect(pill()).not.toBeNull();

    traffic.mockResolvedValue({ relaying: false, bytesPerSecond: null });
    await aSecondLater();
    expect(pill()).toBeNull();
  });
});

// No hosting route is recorded after the host leaves the room during the game,
// or after the page reloads. The sidecar carrying the game looks like one left
// behind and is not, so there is the figure and nothing to press.
describe("a relayed game with no hosted battle", () => {
  beforeEach(() => {
    play.running = true;
    play.relayed = true;
    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: 41984 });
    leftRunning.mockResolvedValue({ relaying: true, bytesPerSecond: 41984 });
  });

  const nothingToPress = () => {
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(leftRunning).not.toHaveBeenCalledTimes(2);
  };

  it("says what the relay is carrying, as plain text", async () => {
    await draw();
    expect(screen.getByTitle(RELAY_CARRYING_DETAIL).textContent).toBe(
      "Relaying 41 KB/s",
    );

    traffic.mockResolvedValue({ relaying: true, bytesPerSecond: 0 });
    await aSecondLater();
    expect(screen.getByTitle(RELAY_CARRYING_DETAIL).textContent).toBe(
      "Relay running, no traffic",
    );
    nothingToPress();
  });

  it("keeps the figure when the host leaves the room mid-game", async () => {
    recordHostingRoute(KEY, "relay");
    await draw();
    expect(screen.getByRole("button", { name: "Go to battle" })).toBeTruthy();

    await act(async () => {
      recordHostingRoute(KEY, null);
    });
    expect(screen.getByTitle(RELAY_CARRYING_DETAIL).textContent).toBe(
      "Relaying 41 KB/s",
    );
    nothingToPress();
  });
});

describe("a relay an earlier coilbox left running", () => {
  // The one thing coilbox can safely do about it. The agent refuses while it
  // carries a game, so asking cannot end somebody's match.
  it("offers to ask it to stop", async () => {
    leftRunning.mockResolvedValue({ relaying: true, bytesPerSecond: 0 });
    leftover.mockResolvedValue({ pid: 4242, ours: false });
    await draw();

    expect(pill()?.textContent).toBe("Relay running, no traffic");
    expect(screen.getByRole("button", { name: "Ask it to stop" })).toBeTruthy();
  });

  // A command that failed is coilbox not knowing, and a pill on the strength
  // of an error would claim a relay.
  it("draws nothing when the backend cannot answer", async () => {
    leftRunning.mockRejectedValue(new Error("no such command"));
    await draw();
    expect(pill()).toBeNull();
  });
});
