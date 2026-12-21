import { useMemo } from "react";
import { type HubLobbyServer, readMapServiceUrl } from "../hub/api";
import { matchHubLobbyServer, useHubLobbyServers } from "../hub/lobbyServers";
import { BUILTIN_SERVERS, type LobbyServer, useCustomServers } from "./config";
import { serverForKey } from "./sameServer";

/*
 * Where a lobby server's maps can be downloaded (issue #6340). Only the player
 * or the hub names the address. It is never worked out from the lobby host,
 * because each server puts its map service wherever it likes.
 */

/**
 * The map service URL for `server`: the one the player saved on it, or else the
 * one the hub lists for the same server, or null. Pure.
 */
export function mapServiceUrlFor(
  server: LobbyServer | undefined,
  hubServers: readonly HubLobbyServer[] | null,
): string | null {
  if (!server) return null;
  return (
    readMapServiceUrl(server.mapServiceUrl) ??
    matchHubLobbyServer(hubServers, server)?.mapServiceUrl ??
    null
  );
}

/**
 * The map service URL for the server a connection key (`username@host:port`)
 * names, matched against `servers` the way `protocolForKey` matches. Pure.
 */
export function mapServiceUrlForKey(
  serverKey: string | null,
  servers: readonly LobbyServer[],
  hubServers: readonly HubLobbyServer[] | null,
): string | null {
  if (serverKey == null) return null;
  return mapServiceUrlFor(serverForKey(serverKey, servers), hubServers);
}

/**
 * The map service URL for the server `serverKey` is signed in to, or null. Pass
 * `useMultiplayer().activeKey` for the focused connection.
 */
export function useMapServiceUrl(serverKey: string | null): string | null {
  const [customCfg] = useCustomServers();
  const hubServers = useHubLobbyServers();
  return useMemo(
    () =>
      mapServiceUrlForKey(
        serverKey,
        [...BUILTIN_SERVERS, ...customCfg.servers],
        hubServers,
      ),
    [serverKey, customCfg.servers, hubServers],
  );
}
