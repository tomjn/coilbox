import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { describeError } from "@/i18n/uiError";
import { normaliseHostPort } from "../lobby-servers/address";
import { BUILTIN_SERVERS, type LobbyServer } from "../lobby-servers/config";
import {
  fetchHubLobbyServers,
  type HubLobbyServer,
  type HubResult,
} from "./api";
import { assetCdnBase } from "./assets/tier";
import { useTrustedHubUrl } from "./config";
import { hubIconUrl } from "./gameIcons";

/*
 * The hub's list of lobby servers (issue #5581), held the way `./gameIcons` holds
 * the game list: read once per hub per session, shared by every caller, and read
 * again on request. Coilbox matches its own servers to the hub's by host and
 * port, to show the hub's icon and name. With the hub unreachable, or no
 * trusted hub at all, nothing here changes how a server looks.
 */

/** What each hub's list read came to this session, keyed by hub address. */
const requests = new Map<string, Promise<HubLobbyServer[]>>();
/** The same answers once they have landed, so a screen that opens later reads
 * one straight away. */
const answers = new Map<string, HubLobbyServer[]>();
/** A refresh still out, per hub, so callers that ask together share one read. */
const refreshing = new Map<string, Promise<HubLobbyServer[]>>();

/** Counts each time a held list is replaced or dropped, so open screens re-read. */
let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readVersion(): number {
  return version;
}

/** One read of the list, with a throw turned into a reason. */
async function readHubLobbyServers(
  hubUrl: string,
): Promise<HubResult<HubLobbyServer[]>> {
  try {
    return await fetchHubLobbyServers(hubUrl);
  } catch (e) {
    return { ok: false, reason: describeError(e) };
  }
}

/**
 * The hub's lobby server list, read once per hub for the session and shared by
 * every caller. Never rejects. A failure comes back as an empty list, which is
 * remembered for the session unless `rememberFailure` is false, so a hub that is
 * down is asked once rather than by every screen that opens. A later
 * {@link refreshHubLobbyServers} replaces a remembered failure with the list.
 */
export function loadHubLobbyServers(
  hubUrl: string,
  rememberFailure = true,
): Promise<HubLobbyServer[]> {
  let request = requests.get(hubUrl);
  if (!request) {
    const started: Promise<HubLobbyServer[]> = readHubLobbyServers(hubUrl).then(
      (result) => {
        if (result.ok) {
          answers.set(hubUrl, result.value);
          return result.value;
        }
        if (rememberFailure) {
          answers.set(hubUrl, []);
        } else if (requests.get(hubUrl) === started) {
          requests.delete(hubUrl);
        }
        return [];
      },
    );
    request = started;
    requests.set(hubUrl, request);
  }
  return request;
}

/**
 * Read the hub's list again. A screen showing the list keeps it until the new one
 * lands, and keeps it if the read fails. With nothing held yet, this is
 * {@link loadHubLobbyServers} without remembering a failure.
 */
export function refreshHubLobbyServers(
  hubUrl: string,
): Promise<HubLobbyServer[]> {
  if (!answers.has(hubUrl)) return loadHubLobbyServers(hubUrl, false);
  let pending = refreshing.get(hubUrl);
  if (!pending) {
    pending = readHubLobbyServers(hubUrl).then((result) => {
      refreshing.delete(hubUrl);
      if (!result.ok) return answers.get(hubUrl) ?? [];
      answers.set(hubUrl, result.value);
      requests.set(hubUrl, Promise.resolve(result.value));
      changed();
      return result.value;
    });
    refreshing.set(hubUrl, pending);
  }
  return pending;
}

/** Forget what was read, so every open screen asks the hub again. */
export function resetHubLobbyServers(): void {
  requests.clear();
  answers.clear();
  refreshing.clear();
  changed();
}

/**
 * How often an open coilbox reads the list again. The hub lets it be cached for
 * 60 seconds (`docs/lobby-servers.md` in tomjn/coilbox-hub), so a shorter
 * interval would only get the same answer back. The same as the game list's.
 */
export const HUB_LOBBY_SERVERS_REFRESH_MS = 15 * 60 * 1000;

/** Re-read the trusted hub's list every {@link HUB_LOBBY_SERVERS_REFRESH_MS}. */
export function useTimedHubLobbyServersRefresh(enabled: boolean): void {
  const hubUrl = useTrustedHubUrl();
  useEffect(() => {
    if (!enabled || !hubUrl) return;
    const timer = setInterval(() => {
      void refreshHubLobbyServers(hubUrl);
    }, HUB_LOBBY_SERVERS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, hubUrl]);
}

/**
 * The trusted hub's lobby server list, or null until it has landed. Null as well
 * when there is no trusted hub (a profile switched it off), in which case
 * nothing is requested at all.
 */
export function useHubLobbyServers(): HubLobbyServer[] | null {
  const hubUrl = useTrustedHubUrl();
  const seen = useSyncExternalStore(subscribe, readVersion);
  const [servers, setServers] = useState<HubLobbyServer[] | null>(
    hubUrl ? (answers.get(hubUrl) ?? null) : null,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seen` is the signal to read again
  useEffect(() => {
    if (!hubUrl) {
      setServers(null);
      return;
    }
    const held = answers.get(hubUrl);
    if (held) {
      setServers(held);
      return;
    }
    let live = true;
    loadHubLobbyServers(hubUrl).then((loaded) => {
      if (live) setServers(loaded);
    });
    return () => {
      live = false;
    };
  }, [hubUrl, seen]);
  return servers;
}

/**
 * The hub's entry for a server, matched by host and port in the normalised form
 * `normaliseHostPort` gives, so `Lobby.Example.org.` meets `lobby.example.org`.
 * Any of the hub entry's addresses can match. Pure.
 */
export function matchHubLobbyServer(
  hubServers: readonly HubLobbyServer[] | null,
  server: Pick<LobbyServer, "host" | "port">,
): HubLobbyServer | undefined {
  const wanted = normaliseHostPort(server.host, server.port)?.address;
  if (!wanted) return undefined;
  return hubServers?.find((h) =>
    h.addresses.some(
      (a) => normaliseHostPort(a.host, a.port)?.address === wanted,
    ),
  );
}

/** How a lobby server is drawn: the name to show, and its icon when it has one. */
export interface LobbyServerLook {
  name: string;
  iconUrl: string | null;
}

/**
 * How to draw `server`, given the hub's list and the catalog it sits in. Pure.
 *
 * The icon is the hub's, and only when its address passes `hubIconUrl`. The name
 * is the hub's only for a built-in entry, and only when it differs and no other
 * built-in or `catalog` entry is the same hub server. A custom server keeps the
 * name its player gave it. Beyond All Reason's two built-in entries are one hub
 * server, and they stay "Beyond All Reason" and "Beyond All Reason (Tachyon)" so
 * a list showing both can still tell them apart, whether or not a profile hides
 * the Tachyon one.
 */
export function lobbyServerLook(
  server: LobbyServer,
  catalog: readonly LobbyServer[],
  hubServers: readonly HubLobbyServer[] | null,
  hubUrl: string | null,
): LobbyServerLook {
  const match = matchHubLobbyServer(hubServers, server);
  if (!match || !hubUrl) return { name: server.name, iconUrl: null };
  const builtin = BUILTIN_SERVERS.some((b) => b.id === server.id);
  // Every built-in counts, not only the ones `catalog` shows, so a profile that
  // hides one entry does not change the name the others take.
  const alone = ![...BUILTIN_SERVERS, ...catalog].some(
    (other) =>
      other.id !== server.id && matchHubLobbyServer([match], other) != null,
  );
  return {
    name: builtin && alone && match.name.trim() ? match.name : server.name,
    iconUrl: hubIconUrl(match.icon, hubUrl, assetCdnBase()),
  };
}

/**
 * A function giving a server's {@link LobbyServerLook} from the trusted hub's
 * list, or null for a server that is not given. Without a list, or without a
 * trusted hub, every look is the server's own name with no icon.
 */
export function useLobbyServerLook(): (
  server: LobbyServer | undefined,
  catalog: readonly LobbyServer[],
) => LobbyServerLook | null {
  const hubUrl = useTrustedHubUrl();
  const hubServers = useHubLobbyServers();
  return useCallback(
    (server, catalog) =>
      server ? lobbyServerLook(server, catalog, hubServers, hubUrl) : null,
    [hubServers, hubUrl],
  );
}
