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
  /** Who has ports open. A form goes by its id. */
  owners: new Set<string>(),
  /** The forms that were hosting when the window reloaded. */
  hosting: [] as { form: string; to: string }[],
}));
const nameOf = (owner: string | { form: string }) =>
  typeof owner === "string" ? owner : owner.form;
vi.mock("../direct/reachability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../direct/reachability")>()),
  directClosePorts: async ({
    owner,
  }: {
    owner: string | { form: string };
  }) => ({
    closed: router.owners.delete(nameOf(owner)),
  }),
  directFormHosting: async () => ({}),
  directHandOverPorts: async (args: {
    form: string;
    to: string;
    previous: string;
  }) => {
    if (args.previous === "keepForGame" && router.owners.has(args.to))
      router.owners.add("game");
    router.owners.delete(args.form);
    router.owners.add(args.to);
    return {};
  },
  directTakeUpPorts: async () => ({
    hosting: router.hosting,
    battle: router.owners.has("battle"),
    game: router.owners.has("game"),
  }),
}));

vi.mock("../direct/bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../direct/bindings")>()),
  directStopRoom: async ({ playing }: { playing?: boolean | null }) => {
    if (router.owners.delete("room") && playing) router.owners.add("game");
    return { stopped: true, gamePort: router.owners.has("game") };
  },
  directRoomStatus: async () => ({ room: null }),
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

import {
  closeBattlePorts,
  closeGamePorts,
  hostFromForm,
} from "../direct/portLoan";
import { stopHostedRoom } from "../direct/stopRoom";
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
  await act(() => hostFromForm("a", "battle", async () => {}));
  await settle();
  expect(router.owners).toContain("battle");
}

beforeEach(() => {
  vi.useFakeTimers();
  router.owners.clear();
  router.hosting = [];
});
afterEach(async () => {
  cleanup();
  view = null;
  await closeBattlePorts();
  await closeGamePorts();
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

  // The server can announce the battle to everybody before it tells its host.
  it("stays when the battle is listed and not yet entered", async () => {
    const announced = {
      ...inBattle("alice"),
      currentBattle: null,
    } as LobbyState;
    const listed = connection({ host: "alice" });
    listed[KEY].mirror.state = announced;
    await show(listed);
    await act(() => hostFromForm("a", "battle", async () => {}));
    await settle();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(router.owners).toContain("battle");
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
    await act(() => hostFromForm("a", "battle", async () => {}));
    await settle();
    expect(router.owners).toContain("battle");
    // It ended before the interface ever heard of it.
    lobby.state = inBattle(null);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(router.owners.size).toBe(0);
  });
});

describe("the port of a battle left while its game runs", () => {
  const leaveAndHostAgain = async () => {
    await hosting();
    await show(connection({ host: null }), true);
    await act(() => hostFromForm("b", "battle", async () => {}));
    await show(connection({ host: "alice" }), true);
  };

  it("stays open once another battle is hosted", async () => {
    await leaveAndHostAgain();
    expect([...router.owners].sort()).toEqual(["battle", "game"]);
  });

  it("closes when that game ends, and the new battle's does not", async () => {
    await leaveAndHostAgain();
    await show(connection({ host: "alice" }), false);
    expect([...router.owners]).toEqual(["battle"]);
  });

  it("is not kept when no game was running", async () => {
    await hosting();
    await act(() => hostFromForm("b", "battle", async () => {}));
    await settle();
    expect([...router.owners]).toEqual(["battle"]);
  });
});

describe("the game's port of a room stopped while its game runs", () => {
  const stop = async () => {
    await act(() => stopHostedRoom("alice", async () => {}));
    await settle();
  };

  it("stays open until the game ends", async () => {
    await show({}, true);
    router.owners.add("room");
    await stop();
    expect([...router.owners]).toEqual(["game"]);
    // The host presses the button on the other page as well.
    await stop();
    expect([...router.owners]).toEqual(["game"]);
    await show({}, false);
    expect(router.owners.size).toBe(0);
  });

  it("closes with the room when no game is running", async () => {
    await show({}, false);
    router.owners.add("room");
    await stop();
    expect(router.owners.size).toBe(0);
  });

  it("closes after a reload once the game is known to be over", async () => {
    router.owners.add("game");
    await show({}, null);
    expect([...router.owners]).toEqual(["game"]);
    await show({}, false);
    expect(router.owners.size).toBe(0);
  });
});

describe("after the window reloads while a form was hosting", () => {
  beforeEach(() => {
    router.owners = new Set(["a"]);
    router.hosting = [{ form: "a", to: "battle" }];
  });

  it("gives the ports to the battle once it has opened", async () => {
    await show({}, null, true);
    await show(connection({ host: null }));
    expect([...router.owners]).toEqual(["a"]);
    await show(connection({ host: "alice" }));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect([...router.owners]).toEqual(["battle"]);
  });

  it("gives them back when no battle turns up", async () => {
    await show(connection({ host: null }));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(router.owners.size).toBe(0);
  });

  it("gives them to a room, which says itself whether it is up", async () => {
    router.hosting = [{ form: "a", to: "room" }];
    await show({}, null, true);
    expect([...router.owners]).toEqual(["room"]);
  });
});

describe("after the window reloads", () => {
  it("keeps the battle's port", async () => {
    router.owners = new Set(["battle"]);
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
