import type { Channel } from "@tauri-apps/api/core";
import type { LobbyServer } from "../lobby-servers/config";
import type { ClientFlags } from "./awayStatus";
import type { Debriefing, Delta, LobbyEvent, LobbyState } from "./bindings";
import {
  initialMirror,
  type LobbyMirror,
  type MirrorAction,
  mirrorReducer,
} from "./mirror";
import type { BattleIdentity } from "./sameBattle";

/**
 * The account's details as `mpGetUserInfo` answers them, merged from the three
 * `accountInfo` deltas the server sends separately. A field stays at its last
 * known value until its own line arrives, so a caller reading before the first
 * answer sees every field null.
 */
export interface AccountInfo {
  registrationDate: string | null;
  email: string | null;
  ingameHours: string | null;
}

/**
 * What the interface can read about one lobby connection (issue #2841).
 *
 * The Rust plugin already holds a connection per server key, and this is the
 * frontend half of that: everything that used to be one-of in the provider and
 * belongs to a connection rather than to the app. An entry is made when a
 * connect starts, or when a reload adopts a connection, and removed when that
 * connection is logged out or cancelled. A connection that drops keeps its
 * entry, not live, so the reason it dropped can still be shown.
 */
export interface ConnectionState {
  serverKey: string;
  /**
   * Whether the connection finished opening and has not dropped since. Several
   * can be live at once, one per server (issue #2848). The provider's
   * `activeKey` is one of them.
   */
  live: boolean;
  /** Whether it dropped and is being opened again, until that works or gives
   *  up. */
  reconnecting: boolean;
  mirror: LobbyMirror;
  /**
   * The agreement text the connection is parked on, which may be empty, or
   * null when it is not waiting for one.
   */
  agreement: string | null;
  /** The account's details, or null before any have arrived. */
  accountInfo: AccountInfo | null;
  /** The game whose debriefing is open, or null when the drawer is shut. */
  debriefingShown: number | null;
  /** Channels whose join the server refused this session (name -> reason). */
  channelJoinFailures: Record<string, string>;
  /** Players who have just gone in-game, held briefly for a row flash. */
  justWentIngame: ReadonlySet<string>;
  /** Our own client status on this connection, as last resolved. */
  status: ClientFlags;
  /** Whether the user set themselves away by hand on this connection. */
  manualAway: boolean;
  /**
   * Whether this connection is a room, hosted by this client or somebody
   * else, rather than a lobby server (issue #2850). Both are dialled as a
   * TASServer at `username@host:port`, so this is the only thing that tells
   * them apart. A room is shared as an address to dial (see `inviteLink`), has
   * no account behind it, and at most one is open at a time.
   */
  direct: boolean;
  /**
   * Whether this connection's account is an uberserver admin or only a
   * moderator (issue #2776), for the Server admin page's admin-only
   * sections. uberserver's `access` status bit is set for both, so this is
   * learned separately: once that bit is set, `ConnectionSession` asks
   * `GETUSERINFO <own username>` and reads the `access=` line it carries.
   * Starts, and stays, `"mod"` until that answer says `admin`, which also
   * covers a refusal or no answer at all, so this only ever hides a tool the
   * server would refuse rather than shows one it would.
   */
  adminLevel: "mod" | "admin";
}

/** Every connection the provider holds, by server key. */
export type Connections = Readonly<Record<string, ConnectionState>>;

/**
 * Every live connection's key, the focused one first when it is among them.
 * Pure. Settings pages that act on one connected account use this to build an
 * account picker once more than one is connected (issue #2846), the same
 * "focused first" ordering {@link liveTachyonKeys} in `protocol.ts` uses.
 */
export function liveConnectionKeys(
  connections: Connections,
  focusKey: string | null,
): string[] {
  const keys = Object.keys(connections).filter((key) => connections[key].live);
  if (focusKey == null || !keys.includes(focusKey)) return keys;
  return [focusKey, ...keys.filter((key) => key !== focusKey)];
}

/**
 * The live connection that is a room, or null when there is none (issue
 * #2850). Pure. At most one room is open at a time, which the connect rule
 * enforces, so the first found is the only one.
 */
export function liveRoomKey(connections: Connections): string | null {
  for (const c of Object.values(connections)) {
    if (c.live && c.direct) return c.serverKey;
  }
  return null;
}

/**
 * Whether any live connection is a lobby login rather than a room (issue
 * #2905). Pure. Mirrors {@link liveRoomKey}'s room/login split, the same one
 * `lobbyDotStatus` (issue #2904) uses for the top bar, so a LAN or
 * direct-address room open with no lobby login does not count as connected.
 */
export function hasLiveLogin(connections: Connections): boolean {
  return Object.values(connections).some((c) => c.live && !c.direct);
}

/**
 * The connection parked on the agreement / verification-code handshake to
 * show, preferring the focused one, or null when none are parked (issue
 * #2847). Two connections parking at once queue rather than race: whichever
 * is not picked stays parked in `connections`, so this returns it next once
 * the first clears its `agreement` (accepted, coded, or disconnected).
 */
export function pendingAgreement(
  connections: Connections,
  focusKey: string | null,
): { serverKey: string; text: string } | null {
  const parked = Object.values(connections).filter((c) => c.agreement != null);
  const pick =
    parked.find((c) => c.serverKey === focusKey) ?? parked[0] ?? null;
  return pick
    ? { serverKey: pick.serverKey, text: pick.agreement ?? "" }
    : null;
}

/**
 * The connection whose debriefing drawer should be open, preferring the
 * focused one, or null when none has one waiting (issue #2847). A
 * connection only counts once its mirror has caught up with the `battleId`
 * `debriefingShown` recorded, since the drawer opens off the result rather
 * than off the bare notice that one exists. Queues the same way
 * {@link pendingAgreement} does: the connection not picked stays recorded
 * and surfaces next once the shown one is closed.
 */
export function pendingDebriefing(
  connections: Connections,
  focusKey: string | null,
): { serverKey: string; report: Debriefing; myUsername: string | null } | null {
  const parked = Object.values(connections).filter(
    (c) =>
      c.debriefingShown != null &&
      c.mirror.state?.debriefing?.battleId === c.debriefingShown,
  );
  const pick =
    parked.find((c) => c.serverKey === focusKey) ?? parked[0] ?? null;
  const report = pick?.mirror.state?.debriefing ?? null;
  if (!pick || !report) return null;
  return {
    serverKey: pick.serverKey,
    report,
    myUsername: pick.mirror.state?.myUsername ?? null,
  };
}

export type ConnectionAction =
  /**
   * Make an entry for a connection, keeping one that already exists. `direct`
   * marks it as a room, and is applied to an existing entry too.
   */
  | { type: "open"; serverKey: string; direct?: boolean }
  | { type: "close"; serverKey: string }
  | { type: "mirror"; serverKey: string; action: MirrorAction }
  /** Apply a pure updater to one entry. Returning the entry unchanged is a no-op. */
  | {
      type: "update";
      serverKey: string;
      update: (c: ConnectionState) => ConnectionState;
    };

export function newConnection(
  serverKey: string,
  direct = false,
): ConnectionState {
  return {
    serverKey,
    live: false,
    reconnecting: false,
    mirror: initialMirror,
    agreement: null,
    accountInfo: null,
    debriefingShown: null,
    channelJoinFailures: {},
    justWentIngame: new Set(),
    status: { ingame: false, away: false },
    manualAway: false,
    direct,
    adminLevel: "mod",
  };
}

/**
 * Fold one action into the connection map. An action for a key with no entry
 * is dropped, because an event from a connection that has been closed must
 * not bring it back or reach anything else.
 */
export function connectionsReducer(
  all: Connections,
  action: ConnectionAction,
): Connections {
  const { serverKey } = action;
  const current = all[serverKey];
  switch (action.type) {
    case "open": {
      const direct = action.direct ?? false;
      if (!current) {
        return { ...all, [serverKey]: newConnection(serverKey, direct) };
      }
      return action.direct === undefined || current.direct === direct
        ? all
        : { ...all, [serverKey]: { ...current, direct } };
    }
    case "close": {
      if (!current) return all;
      const { [serverKey]: _closed, ...rest } = all;
      return rest;
    }
    case "mirror": {
      if (!current) return all;
      const mirror = mirrorReducer(current.mirror, action.action);
      return mirror === current.mirror
        ? all
        : { ...all, [serverKey]: { ...current, mirror } };
    }
    case "update": {
      if (!current) return all;
      const next = action.update(current);
      return next === current ? all : { ...all, [serverKey]: next };
    }
    default:
      return all;
  }
}

/**
 * The per-connection values the provider reads and writes outside a render:
 * from the frozen event handler, the reconnect loop and the account commands.
 * Held in a ref keyed by server key rather than in state, for the same reason
 * the single refs they replace were refs.
 *
 * A runtime is made when a connect starts and removed when its connection is
 * closed, so an event arriving on a closed connection's channel finds none and
 * is ignored (issue #2149).
 */
export interface ConnectionRuntime {
  /**
   * The event channel of the latest connect. A key is free as soon as somebody
   * logs out, so an earlier connection can still be closing under it, and what
   * that one sends is not about this one.
   */
  channel: Channel<LobbyEvent> | null;
  /** A user-initiated disconnect or cancel is in flight, so its drop is expected. */
  intentional: boolean;
  /** The session reached `ready`, so a drop is worth reconnecting. */
  loggedIn: boolean;
  /** The server refused this attempt's credentials, so do not retry them. */
  denied: boolean;
  /** The reason the server gave for that refusal. */
  deniedReason: string | null;
  /** The player has been told about that refusal, so it is told once. */
  refusalAnnounced: boolean;
  /** Enough to connect again, captured on each connect attempt. */
  reconnectCtx: {
    server: LobbyServer;
    username: string;
    /** A room this client hosts, which has no stored credential to re-read. */
    direct?: boolean;
  } | null;
  /** The battle to rejoin once a reconnect reaches `ready`. */
  rejoinBattle: {
    id: number;
    scriptPassword: string | null;
    /** The key the join used, from `battleKeys.ts`, or null for no password. */
    key: string | null;
    /** What `isSameBattle` tells it apart by. */
    battle: BattleIdentity;
  } | null;
  /** Bumped to invalidate a running reconnect loop. */
  reconnectGen: number;
  reconnectAttempt: number;
  /** A reconnect loop is trying or waiting to, and has not given up. */
  reconnecting: boolean;
  reconnectTimer: number | null;
  /** The latest snapshot, for the event handler and the drop path. */
  state: LobbyState | null;
  /** Channels we asked to join, awaiting the server's confirm. */
  pendingJoins: Set<string>;
  /** Channels whose refusal has been toasted this session. */
  notifiedJoinFailures: Set<string>;
  /** Per-conversation "seen up to N messages" marks. */
  seen: Record<string, number>;
  baselineDone: boolean;
  /** Callbacks waiting on the next `SERVERMSG` (see `changePassword`). */
  serverMessageWaiters: Set<(text: string) => void>;
  /** Callbacks waiting on an account command's accept or deny delta. */
  accountDeltaWaiters: Set<(d: Delta) => void>;
}

export function newRuntime(): ConnectionRuntime {
  return {
    channel: null,
    intentional: false,
    loggedIn: false,
    denied: false,
    deniedReason: null,
    refusalAnnounced: false,
    reconnectCtx: null,
    rejoinBattle: null,
    reconnectGen: 0,
    reconnectAttempt: 0,
    reconnecting: false,
    reconnectTimer: null,
    state: null,
    pendingJoins: new Set(),
    notifiedJoinFailures: new Set(),
    seen: {},
    baselineDone: false,
    serverMessageWaiters: new Set(),
    accountDeltaWaiters: new Set(),
  };
}
