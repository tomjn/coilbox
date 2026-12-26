// @vitest-environment happy-dom

/**
 * When a battle hosted on a lobby server gives its router port back (issue
 * #6765). It used to keep it until coilbox quit.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LobbyState } from "./bindings";
import { type Connections, newConnection } from "./connections";

const router = vi.hoisted(() => ({
  /** Who has ports open. */
  owners: new Set<string>(),
}));
vi.mock("../direct/reachability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../direct/reachability")>()),
  directClosePorts: async ({ owner }: { owner: string }) => ({
    closed: router.owners.delete(owner),
  }),
  directHandOverPorts: async ({ to }: { to: string }) => {
    router.owners.delete("form");
    router.owners.add(to);
    return {};
  },
  directPortStatus: async ({ owner }: { owner: string }) => ({
    reachability: router.owners.has(owner) ? {} : null,
  }),
}));

const lobby = vi.hoisted(() => ({
  store: { connections: {} as Connections, reattaching: false },
  /** What the connection itself holds, which the interface can be behind. */
  state: null as LobbyState | null,
}));
vi.mock("./store", () => ({ useMultiplayer: () => lobby.store }));
vi.mock("./bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bindings")>()),
  mpSnapshot: async () => ({ state: lobby.state }),
}));

import { closeBattlePorts, handPortsOver } from "../direct/portLoan";
import { BattlePortsKeeper } from "./BattlePortsKeeper";

const KEY = "alice@lobby:8200";
const inBattle = (host: string | null) =>
  ({
    myUsername: "alice",
    currentBattle: host ? 7 : null,
    battles: host ? { "7": { id: 7, host } } : {},
  }) as unknown as LobbyState;

/** One connection, as the interface has it. */
function connection(over: {
  host?: string | null;
  live?: boolean;
  direct?: boolean;
  reconnecting?: boolean;
}): Connections {
  const fresh = newConnection(KEY, over.direct);
  return {
    [KEY]: {
      ...fresh,
      live: over.live ?? true,
      reconnecting: over.reconnecting ?? false,
      mirror: { ...fresh.mirror, state: inBattle(over.host ?? null) },
    },
  };
}

let view: ReturnType<typeof render> | null = null;
/** Draw the keeper as things stand, and let it finish what it starts. */
async function show(
  connections: Connections,
  hostedRun: boolean | null = false,
  reattaching = false,
) {
  lobby.store = { connections, reattaching };
  const host = Object.values(connections).find((c) => c.live)?.mirror.state;
  lobby.state = host ?? null;
  const keeper = <BattlePortsKeeper hostedRun={hostedRun} />;
  if (view) view.rerender(keeper);
  else view = render(keeper);
  await settle();
}
const settle = () => act(() => vi.advanceTimersByTimeAsync(10));

/** Host a battle, with its port open. */
async function hosting() {
  await show(connection({ host: "alice" }));
  await act(() => handPortsOver("battle"));
  await settle();
  expect(router.owners).toContain("battle");
}

beforeEach(() => {
  vi.useFakeTimers();
  router.owners.clear();
});
afterEach(async () => {
  cleanup();
  view = null;
  await closeBattlePorts();
  vi.useRealTimers();
});

describe("a hosted battle's router port", () => {
  it("stays open while the battle is", async () => {
    await hosting();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(router.owners).toContain("battle");
  });

  it("closes when the battle is closed or left", async () => {
    await hosting();
    await show(connection({ host: null }));
    expect(router.owners.size).toBe(0);
  });

  it("closes when this client goes on to somebody else's battle", async () => {
    await hosting();
    await show(connection({ host: "bob" }));
    expect(router.owners.size).toBe(0);
  });

  it("stays through a reconnect, and closes when that gives up", async () => {
    await hosting();
    await show(connection({ live: false, reconnecting: true }));
    expect(router.owners).toContain("battle");
    await show(connection({ live: false }));
    expect(router.owners.size).toBe(0);
  });

  it("closes when the connection is logged out", async () => {
    await hosting();
    await show({});
    expect(router.owners.size).toBe(0);
  });

  it("stays until the game has ended", async () => {
    await hosting();
    await show(connection({ host: null }), true);
    expect(router.owners).toContain("battle");
    await show(connection({ host: null }), false);
    expect(router.owners.size).toBe(0);
  });

  it("is not kept by a room this client hosts", async () => {
    await hosting();
    await show(connection({ host: "alice", direct: true }));
    expect(router.owners.size).toBe(0);
  });

  it("stays while the interface has yet to hear of the battle", async () => {
    await show(connection({ host: null }));
    lobby.state = inBattle("alice");
    await act(() => handPortsOver("battle"));
    await settle();
    expect(router.owners).toContain("battle");
    // It ended before the interface ever heard of it.
    lobby.state = inBattle(null);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(router.owners.size).toBe(0);
  });
});

describe("after the window reloads", () => {
  it("gives back a form's ports and keeps the battle's", async () => {
    router.owners = new Set(["form", "battle"]);
    await show({}, null, true);
    expect([...router.owners]).toEqual(["battle"]);
    await show(connection({ host: "alice" }));
    expect([...router.owners]).toEqual(["battle"]);
  });

  it("closes the port of a battle that is gone", async () => {
    router.owners = new Set(["battle"]);
    await show({}, null, true);
    await show({});
    expect(router.owners.size).toBe(0);
  });
});
