import { useEffect, useRef } from "react";
import {
  closeBattlePorts,
  takeUpPorts,
  useBattleHasPorts,
} from "../direct/portLoan";
import { type LobbyState, mpSnapshot } from "./bindings";
import type { Connections } from "./connections";
import { useMultiplayer } from "./store";

/** How often to look again while the server has the battle and the interface has
 *  not heard of it yet. */
const LOOK_AGAIN_MS = 2000;

const hosts = (state: LobbyState | null | undefined): boolean => {
  if (state?.currentBattle == null) return false;
  const battle = state.battles[String(state.currentBattle)];
  return battle != null && battle.host === state.myUsername;
};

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
 * stays open until the game has ended too.
 */
export function BattlePortsKeeper({
  hostedRun,
}: {
  hostedRun: boolean | null;
}) {
  const { connections, reattaching } = useMultiplayer();
  const hasPorts = useBattleHasPorts();
  const latest = useRef(connections);
  latest.current = connections;

  useEffect(() => {
    void takeUpPorts();
  }, []);

  const over =
    !reattaching && hostedRun === false && !battleMayNeedPorts(connections);
  useEffect(() => {
    if (!hasPorts || !over) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The interface hears about a new battle a moment after the connection does,
    // so the connections are asked before anything is closed.
    const look = async () => {
      const lobbies = Object.values(latest.current).filter(
        (c) => c.live && !c.direct,
      );
      const hosting = await Promise.all(
        lobbies.map(({ serverKey }) =>
          mpSnapshot({ serverKey }).then(
            (r) => hosts(r.state),
            () => false,
          ),
        ),
      );
      if (!current) return;
      if (hosting.includes(true)) timer = setTimeout(look, LOOK_AGAIN_MS);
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
