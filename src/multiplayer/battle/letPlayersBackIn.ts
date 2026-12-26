import { mpFollowHostedGame } from "../bindings";

/**
 * Have a game hosted on a lobby server hear about players who join its battle
 * again, so they can get back in. Without it the game runs all the same, and
 * asking twice for one game does no harm.
 */
export function letPlayersBackIn(serverKey: string, runId: string) {
  void mpFollowHostedGame({ serverKey, runId }).catch((e) =>
    console.warn("battle: players who rejoin may not get back in", e),
  );
}
