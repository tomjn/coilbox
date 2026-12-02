import { useCallback } from "react";
import { type LobbyServerLook, useLobbyServerLook } from "../hub/lobbyServers";
import type { LobbyServer } from "../lobby-servers/config";
import { serverForKey } from "../lobby-servers/sameServer";
import { serverNameFor } from "./store";

/**
 * A function giving how a connection's server is drawn from its `serverKey`
 * (issue #5581): the hub's icon, and the hub's name where a built-in server's
 * differs. A key naming no server in `servers`, such as a direct room, gets the
 * bare address as its name and no icon, as `serverNameFor` gives it.
 */
export function useServerLookForKey(): (
  serverKey: string,
  servers: LobbyServer[],
) => LobbyServerLook {
  const look = useLobbyServerLook();
  return useCallback(
    (serverKey, servers) =>
      look(serverForKey(serverKey, servers), servers) ?? {
        name: serverNameFor(serverKey, servers),
        iconUrl: null,
      },
    [look],
  );
}
