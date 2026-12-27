import { directStopRoom } from "./bindings";
import { readHostedRoom, setHostedRoom } from "./hostedRoom";
import { gamePortLeft, hostedGameMayRun } from "./portLoan";
import { roomStopReason } from "./room";

/**
 * End the room this client hosts, from wherever the host asked for it.
 *
 * Two buttons ask: "Stop room" on the Battles page, and "Close battle" in the
 * battle room, which used to leave the battle and leave the room running behind
 * it (issue #2057). Stopping the room also hands back the ports it asked a
 * router for, on the Rust side, except the game's while a game is running
 * (issue #7097). `BattlePortsKeeper` closes that one when the game ends.
 *
 * Throws when the room would not stop, having put a fresh reading back so the
 * room that is still there is still described. The caller says why in whatever
 * words fit where it is standing.
 */
export async function stopHostedRoom(
  /** The host's name, for the words the joiners are dropped with. */
  host: string,
  /** The store's disconnect. Our own client goes first and on purpose, so its
   *  drop is not read as a server that fell over and does not start a reconnect
   *  loop against a port that is about to close. */
  disconnect: () => Promise<void>,
): Promise<void> {
  const reason = roomStopReason(host);
  try {
    await disconnect();
    const { gamePort } = await directStopRoom({
      reason,
      playing: hostedGameMayRun(),
    });
    if (gamePort) gamePortLeft();
  } catch (e) {
    // The room is still there, so let a fresh reading speak for it again.
    void readHostedRoom();
    throw e;
  }
  setHostedRoom(null);
}
