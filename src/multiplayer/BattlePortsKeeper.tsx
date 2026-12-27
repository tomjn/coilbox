import { useEffect, useRef } from "react";
import {
  closeBattlePorts,
  closeGamePorts,
  noteHostedRun,
  settleHosting,
  takeUpPorts,
  useKeptPorts,
} from "../direct/portLoan";
import { type LobbyState, mpSnapshot } from "./bindings";
import type { Connections } from "./connections";
import { useMultiplayer } from "./store";

/** How often to look again while the server has the battle and the interface has
 *  not heard of it yet. */
const LOOK_AGAIN_MS = 2000;

/** How long a battle that was being opened when the window reloaded has to turn
 *  up. The Rust side waits this long for the server, as `READY_TIMEOUT` in
 *  `conn.rs`. */
const OPENING_MS = 20_000;

/** Whether the server lists a battle of ours. Not whether we are in it: the
 *  server can announce the battle before it says so to its host. */
const hosts = (state: LobbyState | null | undefined): boolean =>
  !!state?.myUsername &&
  Object.values(state.battles).some((b) => b.host === state.myUsername);

/** Ask the connections themselves, which the interface can be a moment behind. */
async function hostsNow(connections: Connections): Promise<boolean> {
  const lobbies = Object.values(connections).filter((c) => c.live && !c.direct);
  const hosting = await Promise.all(
    lobbies.map(({ serverKey }) =>
      mpSnapshot({ serverKey }).then(
        (r) => hosts(r.state),
        () => false,
      ),
    ),
  );
  return hosting.includes(true);
}

/**
 * Whether a battle hosted on a lobby server may still need its ports. Pure.
 *
 * A connection that is trying to come back counts, because the battle's players
 * can still be there. A room does not count, because its ports are its own.
 */
export function battleMayNeedPorts(connections: Connections): boolean {
  return Object.values(connections).some(
    (c) => !c.direct && (c.reconnecting || (c.live && hosts(c.mirror.state))),
  );
}

/**
 * Hands a battle's ports back to the router when the battle is over, however it
 * ended (issue #6765): closed, left, or its connection lost for good. Quitting
 * is the Rust side's.
 *
 * `hostedRun` is whether the game of a battle this client hosts is running, or
 * null while that is not known. Its players come in through the port, so it
 * stays open until the game has ended too, even once another battle has taken
 * its place or the room it was started from has been stopped.
 */
export function BattlePortsKeeper({
  hostedRun,
}: {
  hostedRun: boolean | null;
}) {
  const { connections, reattaching } = useMultiplayer();
  const { battle: hasPorts, game, hosting } = useKeptPorts();
  const latest = useRef(connections);
  latest.current = connections;

  useEffect(() => {
    void takeUpPorts();
  }, []);

  useEffect(() => {
    noteHostedRun(hostedRun);
    if (game && hostedRun === false) void closeGamePorts();
  }, [game, hostedRun]);

  // A battle was being opened when the window reloaded, and only the connection
  // knows what came of it.
  useEffect(() => {
    if (reattaching || hosting.length === 0) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (opened: boolean) => {
      for (const form of hosting) settleHosting(form, opened);
    };
    const look = async (left: number) => {
      const opened = await hostsNow(latest.current);
      if (!current) return;
      if (opened || left <= 0) settle(opened);
      else timer = setTimeout(() => look(left - LOOK_AGAIN_MS), LOOK_AGAIN_MS);
    };
    void look(OPENING_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [reattaching, hosting]);

  const over =
    !reattaching && hostedRun === false && !battleMayNeedPorts(connections);
  useEffect(() => {
    if (!hasPorts || !over) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The interface hears about a new battle a moment after the connection does,
    // so the connections are asked before anything is closed.
    const look = async () => {
      const stillHosted = await hostsNow(latest.current);
      if (!current) return;
      if (stillHosted) timer = setTimeout(look, LOOK_AGAIN_MS);
      else void closeBattlePorts();
    };
    void look();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [hasPorts, over]);

  return null;
}
