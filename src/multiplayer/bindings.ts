import { defineCommand } from "@picoframe/plugin-sdk";
import type { Channel } from "@tauri-apps/api/core";
import type { StartRect } from "@/startbox/geometry";
import type { TlsMode } from "../lobby-servers/config";
import type { BattleConfig } from "../play/bindings";

/**
 * Typed bindings to the `coilbox-multiplayer` plugin. The connection is long-lived:
 * `mpConnect` opens the socket and streams `LobbyEvent`s over a `Channel` until
 * disconnect; the frontend keeps a mirror of the authoritative Rust state seeded by
 * `mpSnapshot`. Every shape here mirrors the Rust side (serde camelCase); the state
 * types mirror `coilbox_lobby_protocol::state`.
 */

// ---------------------------------------------------------------------------
// State mirror types (mirror `coilbox-lobby-protocol` `LobbyState`).
// ---------------------------------------------------------------------------

/** The 7-bit client status bitfield, decoded. */
export interface ClientStatus {
  ingame: boolean;
  away: boolean;
  rank: number;
  access: boolean;
  bot: boolean;
}

/** The 32-bit per-battle status bitfield, decoded. */
export interface BattleStatus {
  ready: boolean;
  teamId: number;
  ally: number;
  /** true = player, false = spectator. */
  mode: boolean;
  handicap: number;
  sync: number;
  side: number;
}

/**
 * What a server says about a player's skill, in whatever categories it keeps
 * (issue #2002). Mirrors the Rust `Rating`.
 *
 * Every field is usually null. TASServer has no rating in the protocol at all,
 * and Teiserver never fills the key Tachyon reserves for one, so Zero-K is the
 * only connection where any of this arrives. Null is "nobody rated them", which
 * is a different thing from a rating of zero.
 */
export interface Rating {
  /** Zero-K's `EffectiveElo`: what an ordinary custom battle counts toward. */
  casual: number | null;
  /** Zero-K's `EffectiveMmElo`: what the matchmaker queues on. */
  matchmaking: number | null;
  /** A rating the server put no category on, which is all Tachyon carries. */
  overall: number | null;
}

export interface User {
  name: string;
  country: string;
  userId: string;
  agent: string;
  status: ClientStatus;
  rating: Rating;
  /**
   * The Tachyon lobby this person is in, by uuid, matching a battle's
   * `tachyonId`. Null when the server has not said or they are in none.
   */
  currentLobby: string | null;
}

export type ChatKind =
  | "said"
  | "saidEx"
  | "saidBattle"
  | "private"
  | "system"
  | "join"
  | "leave";

export interface ChatMsg {
  channel: string | null;
  from: string;
  text: string;
  kind: ChatKind;
  at: number;
  /**
   * The server's channel-history id, present only on messages replayed from a
   * channel's backlog; live chat carries none. So `id != null` means "this is
   * history, not news" — which is what keeps a backlog from being counted as
   * unread or firing the mention cue. On these, `at` is the original send time.
   */
  id: number | null;
}

export interface ChannelState {
  name: string;
  topic: string | null;
  users: string[];
  messages: ChatMsg[];
  /** Registered founder (from ChanServ `:info`), or null. */
  founder: string | null;
  /** Channel operators (from ChanServ `:info`); empty until queried. */
  operators: string[];
}

export interface DirChannel {
  name: string;
  userCount: number;
  topic: string | null;
}

export interface MemberStatus {
  battleStatus: BattleStatus;
  teamColor: number;
  scriptPassword: string | null;
}

export interface Bot {
  name: string;
  owner: string;
  aiDll: string;
  battleStatus: BattleStatus;
  teamColor: number;
}

// Ally start rectangle, bounds as integers on a 0..200 grid (200 = full map).
// Declared in `@/startbox/geometry` rather than here because singleplayer draws
// the same boxes and must not import a lobby binding. Re-exported so existing
// call sites keep taking it from the bindings that carry it on the wire.
export type { StartRect };

export interface Battle {
  id: number;
  /**
   * The Tachyon lobby id this battle came from, or `null` on a TASServer
   * connection. Tachyon names a lobby by a string uuid and `id` is a number, so
   * `id` is a handle derived from this and this is what a join has to name.
   */
  tachyonId: string | null;
  host: string;
  ip: string;
  port: string;
  /**
   * The host's declared NAT traversal mode: `"0"` direct, `"1"` hole punching,
   * `"2"` fixed source ports. Coilbox only does the direct case.
   */
  natType: string;
  /**
   * Whether the battle's traffic goes through the lobby's relay (issue #2133).
   * Only a lobby that sends `BATTLEISRELAYED` can say so, so false means it did
   * not, not that the battle is direct.
   */
  relayed: boolean;
  /**
   * The `host:port` of the relay a relayed battle goes through, as the lobby
   * wrote it (issue #2869). `null` when the lobby sent no `BATTLERELAYADDRESS`,
   * which a lobby that does not know the line never does.
   */
  relayAddress: string | null;
  map: string;
  maphash: string;
  modname: string;
  engine: string;
  version: string;
  maxPlayers: number;
  /**
   * How many players the server says are in the battle, where the server counts
   * them for us. TASServer does not, so it is `null` there and the count comes
   * from `members` and `host` instead.
   */
  playerCount: number | null;
  passworded: boolean;
  locked: boolean;
  spectatorCount: number;
  title: string;
  channel: string | null;
  members: Record<string, MemberStatus>;
  bots: Record<string, Bot>;
  scriptTags: Record<string, string>;
  startRects: Record<string, StartRect>;
  /**
   * The members who may change the lobby, by the name the roster shows. Tachyon's
   * answer to a host: a lobby has no founder, and a boss is appointed by a vote
   * rather than by opening the battle. Always empty on a TASServer connection.
   */
  bosses: string[];
  /** Whether this lobby allows bosses at all. A lobby with them off refuses to
   *  appoint one, so the room offers it only when this is set. */
  bossesEnabled: boolean;
  /**
   * Whether a battle is running in this lobby, so the row is listed as in
   * progress. Tachyon says so on the lobby itself. Always false on a
   * TASServer connection, where the list reads the host's ingame bit instead.
   */
  inProgress: boolean;
  /**
   * When the running match started, in unix millis, or null when no match is
   * running or nothing says when it began. Zero-K sends it. On TASServer it is
   * the moment we saw the host go in game, so a match that was already running
   * when we logged in has none.
   */
  runningSince: number | null;
  /**
   * The room's mode where the protocol has one: `custom`, `teams`, `1v1`,
   * `ffa`, `coop` or `planetwars`. Zero-K only, and null everywhere else.
   *
   * What it decides is whether the room takes AIs at all: Zero-K's server
   * refuses a bot outside a custom or cooperative room. See `roomTakesBots`.
   */
  mode: string | null;
}

/**
 * A live vote in the current battle (mirrors `Vote`). Present only while a vote
 * is open, and drives the one-click vote panel. Scraped out of chat on a
 * TASServer connection and read off the lobby on a Tachyon one.
 */
export interface Vote {
  subject: string;
  caller: string;
  yes: number;
  no: number;
  /** Yes votes needed to pass, 0 when the server has not said. */
  yesNeeded: number;
  /** No votes needed to fail, 0 when the server has not said. */
  noNeeded: number;
  allowAbstain: boolean;
  /** Unix-millis deadline (0 if unknown). */
  endsAt: number;
}

/**
 * A party: a small group that stays together across battles (mirrors `Party`).
 * Tachyon only, so a TASServer connection never has one.
 *
 * People are named the way the rest of the app names them. Somebody the server
 * has not named yet appears under their user id, as they do in a battle roster.
 */
export interface Party {
  /** The server's id, which is what an answer to an invitation names. */
  id: string;
  members: string[];
  /** The people invited and yet to answer. */
  invited: string[];
  maxMembers: number;
}

/** One queue a player can search in (mirrors `MatchQueue`). */
export interface MatchQueue {
  /** The server's id, which is what a search names. */
  id: string;
  /** What to call it on screen, such as "Duel". */
  name: string;
  /** How many teams play, and how many players are on each. */
  teams: number;
  teamSize: number;
  /** Whether a result here counts towards a rating. */
  ranked: boolean;
  /** What a match out of this queue can be played on, by the names the content
   * scan knows them under. */
  maps: string[];
  games: string[];
  engines: string[];
}

/** A match the server has put together and is waiting on (mirrors `MatchFound`). */
export interface MatchFound {
  queueId: string;
  /** Unix millis by which every player has to have accepted. */
  readyBy: number;
  /** How many have accepted so far, from `matchmaking/foundUpdate`. */
  readyCount: number;
  /** Whether we have accepted. */
  readied: boolean;
}

/**
 * Where this connection is in matchmaking (mirrors `Matchmaking`). Tachyon only,
 * so a TASServer connection leaves it at its default.
 */
export interface Matchmaking {
  /** False once the server has answered `command_unimplemented`, which is how one
   * that has not built matchmaking says so. */
  supported: boolean;
  queues: MatchQueue[];
  /** The ids of the queues we are searching in. A party member's search puts us
   * in queues we never asked about. */
  searching: string[];
  found: MatchFound | null;
}

export interface LobbyState {
  myUsername: string | null;
  /** The server's answer to `LISTCOMPFLAGS`, which is what it can do rather than
   * what it is. Read it through a named predicate such as
   * `relayHostingAvailable` rather than matching a letter at the call site. */
  compflags: string[];
  users: Record<string, User>;
  channels: Record<string, ChannelState>;
  dms: Record<string, ChatMsg[]>;
  battles: Record<string, Battle>;
  currentBattle: number | null;
  lastBattle: number | null;
  /** The battle whose running match we were in the room for when it started,
   * or null. Only a TASServer connection sets it. */
  witnessedStart: number | null;
  /** The UDP port the server assigned for a battle we host (`HOSTPORT`). */
  hostPort: number | null;
  channelDirectory: DirChannel[];
  /** A live vote in the current battle, or null when none is open. */
  currentVote: Vote | null;
  /** Server-confirmed ignores (from `IGNORELIST` and IGNORE/UNIGNORE acks). The
   * local ignore list drives client-side hiding; this mirrors the server's set. */
  serverIgnores: string[];
  /** Mutual server-side friends, synced from `FRIENDLIST` (empty on unsupported servers). */
  friends: string[];
  /** Incoming pending friend requests awaiting accept/decline. */
  friendRequests: string[];
  /** The party we are in, or null when we are in none. Always null on TASServer. */
  party: Party | null;
  /** The parties we have been invited to and not yet answered. */
  partyInvites: Party[];
  /** Where we are in matchmaking. At its default on TASServer, which has none. */
  matchmaking: Matchmaking;
  /** What the last game we played did to everybody's rating, or null before one
   * has finished. Always null off Zero-K, the only protocol that reports one. */
  debriefing: Debriefing | null;
}

/**
 * What the server said about a game that has just finished (issue #2003).
 * Mirrors the Rust `Debriefing`.
 *
 * Zero-K only. Neither TASServer nor Tachyon reports a result at all, so this is
 * null on both. The rating numbers are whole points, rounded in Rust.
 */
export interface Debriefing {
  /** The server's own number for the game, which its page on the website is
   * keyed by. Not the lobby battle id: that one names a room, this names a game
   * played in it. */
  battleId: number;
  /** The page with the result and the replay on it. */
  url: string | null;
  /** Whatever the server had to say, normally why a game did not count. */
  message: string | null;
  /** Which rating the game counted toward, by the server's own name for it, or
   * null where it counted toward none. */
  ratingCategory: string | null;
  /** The chat channel the server put everybody who played into. Matchmaker
   * games only. */
  chatChannel: string | null;
  /** One row per player, by side and then by name. Spectators are not in it. */
  players: DebriefingPlayer[];
}

/** How one player came out of the game. Mirrors the Rust `DebriefingPlayer`. */
export interface DebriefingPlayer {
  name: string;
  /** Which side they were on. */
  ally: number;
  won: boolean;
  /** What the game did to their rating, in whole points. Null on a game that
   * counted toward no rating. */
  ratingChange: number | null;
  /** Their rating now, in whole points. Null on an unrated game. */
  rating: number | null;
  /** Their rank now, 0 to 7. */
  rank: number;
  rankedUp: boolean;
  rankedDown: boolean;
  /** The rating that would take them up a rank, and the one that would take
   * them down. Null on an unrated game. */
  nextRankRating: number | null;
  prevRankRating: number | null;
  /** Experience, which goes up for playing rather than for winning. */
  xpChange: number;
  xp: number;
  awards: DebriefingAward[];
}

/** One award a player earned. Mirrors the Rust `DebriefingAward`. */
export interface DebriefingAward {
  /** The server's identifier, such as `mostDamage`. */
  key: string;
  /** What to show, in the game's own words. */
  description: string;
}

/**
 * The phases of the login handshake (mirrors `LoginPhase`). The first ten are the
 * TASServer exchange. Tachyon has no login exchange at all, because it presents
 * its token on the HTTP upgrade, so it has only the two steps that happen before
 * its socket exists and then goes straight to `ready`, which is what the rest of
 * the app gates on.
 */
export type LoginPhase =
  | "awaitGreeting"
  | "tlsUpgrade"
  | "awaitCompFlags"
  | "awaitAccepted"
  | "awaitRegistration"
  | "awaitAgreement"
  | "streamingState"
  | "ready"
  | "registered"
  | "denied"
  | "tachyonAuthorizing"
  | "tachyonOpening"
  | "awaitRecoveryRequest"
  | "awaitRecoveryCode"
  | "recovered"
  | "recoveryRedirected";

// ---------------------------------------------------------------------------
// Deltas and events (tagged unions on `kind`).
// ---------------------------------------------------------------------------

/** A state change produced by the reducer (mirrors `Delta`). */
export type Delta =
  | { kind: "userAdded"; name: string }
  | { kind: "userRemoved"; name: string }
  | { kind: "userStatusChanged"; name: string }
  | { kind: "battleOpened"; id: number }
  | { kind: "battleClosed"; id: number }
  | { kind: "battleInfoChanged"; id: number }
  | { kind: "enteredBattle"; id: number; own: boolean }
  | { kind: "memberJoined"; battleId: number; name: string }
  | { kind: "memberLeft"; battleId: number; name: string }
  | { kind: "memberStatusChanged"; battleId: number; name: string }
  | { kind: "botChanged"; battleId: number; name: string }
  | { kind: "botRemoved"; battleId: number; name: string }
  | { kind: "chatMessage"; channel: string | null; index: number }
  | { kind: "privateMessage"; from: string }
  | { kind: "channelJoined"; channel: string }
  | { kind: "channelLeft"; channel: string }
  | { kind: "channelTopicChanged"; channel: string }
  | { kind: "channelOpsChanged"; channel: string }
  | { kind: "startRectChanged"; ally: number }
  | { kind: "scriptTagsChanged" }
  | { kind: "playerWentIngame"; name: string }
  | { kind: "hostPort"; port: number }
  /**
   * The lobby minted a credential for its relay. `expiresAt` is unix millis and
   * is the moment a relayed game would end, so it is the only part worth
   * carrying: the credential itself stays in Rust, where the relay agent is
   * started from.
   */
  | { kind: "turnCredentials"; expiresAt: number }
  | { kind: "turnCredentialsRefused"; reason: string }
  /**
   * The lobby would not take the address we said our relayed battle lives at, so
   * the battle it opened a breath later is at this machine's own address rather
   * than at the relay's. Raised for every `RELAYEDHOSTFAILED`, whether or not
   * anybody was still waiting on the battle, because a host who is told nothing
   * finds out from players saying they cannot connect.
   */
  | { kind: "relayedHostRefused"; reason: string }
  /**
   * A battle that is open has moved to a new address on the lobby's relay, and
   * the snapshot has moved with it. Sent to everybody who asked for relay
   * support at login, so this arrives for other people's battles as well as our
   * own: for a watcher it is what stops the battle list holding an address that
   * has gone, and for the host it is the lobby confirming the move.
   */
  | { kind: "battleHostMoved"; id: number }
  /** A battle goes through the lobby's relay, and the snapshot says so. */
  | { kind: "battleIsRelayed"; id: number }
  | { kind: "battleRelayAddress"; id: number }
  /**
   * The lobby would not move our battle to the address its relay came back at,
   * so the battle is still advertised where the allocation used to be. Worse
   * than `relayedHostRefused`: that one is a battle about to open, this one is a
   * battle that is open now and cannot be reached.
   */
  | { kind: "relayedHostMoveRefused"; reason: string }
  /**
   * The lobby never answered the move at all, so our battle is still advertised
   * where the allocation used to be and nobody can reach it. The same outcome as
   * `relayedHostMoveRefused` with nobody to quote, because a lobby that has never
   * heard of the command does not refuse it, and until a server ships the command
   * that is every lobby there is. Raised by the plugin once the lobby's time is
   * up, not by a line off the wire, and told once per battle rather than once per
   * rebuild.
   */
  | { kind: "relayedHostMoveUnanswered" }
  /**
   * The credential our relayed battle runs on has expired and the lobby would
   * not mint another before it did. The game carries on, because the relay
   * server checks the key it worked out when the allocation opened, but the
   * battle no longer survives losing that allocation: a rebuild is judged on the
   * dead credential and refused. Told once per battle.
   */
  | { kind: "relayCredentialExpired" }
  /**
   * Somebody joined a battle we are hosting through the relay and the relay
   * would not let their address through, so nothing their game sends will reach
   * ours. Raised by the plugin rather than by a line off the wire, and only ever
   * seen by the host: the joiner's own client knows nothing about the relay.
   */
  | { kind: "joinerNotLetThrough"; username: string; reason: string }
  /**
   * Somebody joined a battle we are hosting through the relay and the relay agent
   * on this computer has stopped. The player did nothing wrong and their
   * connection was never tested.
   */
  | { kind: "joinerMetStoppedRelay"; username: string; reason: string }
  /**
   * The relay agent behind the battle we are hosting has stopped for good. The
   * battle stays listed at an address nothing answers on until the host opens it
   * again.
   */
  | { kind: "relayStopped"; reason: string }
  /**
   * The relay behind the battle we are hosting has failed and the agent is trying
   * to reopen it. Told once per outage.
   */
  | { kind: "relayDown"; reason: string }
  /** The relay reported by `relayDown` has reopened. */
  | { kind: "relayBack" }
  | { kind: "loggedIn"; username: string }
  | { kind: "loginDenied"; reason: string }
  | { kind: "registrationDenied"; reason: string }
  | { kind: "recoveryCodeSent"; email: string }
  | { kind: "recoveryUrl"; url: string }
  | { kind: "recoveryDenied"; reason: string }
  /**
   * The server reset the password and emailed it. `username` is the only time the
   * protocol tells a locked-out user who they are, which is why it is carried.
   */
  | { kind: "passwordReset"; email: string; username: string }
  | { kind: "changeEmailCodeSent" }
  | { kind: "changeEmailAccepted"; email: string }
  | { kind: "changeEmailDenied"; reason: string }
  | { kind: "resendVerificationAccepted" }
  | { kind: "resendVerificationDenied"; reason: string }
  /**
   * One labelled line of a `GETUSERINFO` answer. The three arrive separately, so
   * every field is optional and the reader merges them.
   */
  | {
      kind: "accountInfo";
      registrationDate: string | null;
      email: string | null;
      ingameHours: string | null;
    }
  | { kind: "serverMessage"; text: string; boxed: boolean }
  /**
   * A staff `BROADCAST` (issue #2775). Kept apart from `serverMessage` so it
   * can't be mistaken for the reply a command like `CHANGEPASSWORD` is
   * waiting on, and so the toast can be titled as a staff announcement.
   */
  | { kind: "broadcast"; text: string }
  | { kind: "motd"; line: string }
  | { kind: "ring"; from: string }
  | { kind: "joinBattleFailed"; reason: string }
  | { kind: "openBattleFailed"; reason: string }
  | { kind: "joinChannelFailed"; channel: string; reason: string }
  | { kind: "commandFailed"; command: string; reason: string }
  | { kind: "channelListReceived" }
  | { kind: "ignored"; name: string }
  | { kind: "unignored"; name: string }
  | { kind: "serverIgnoreList"; ignores: string[] }
  | { kind: "friendsChanged" }
  | { kind: "friendRequestsChanged" }
  | { kind: "partyChanged" }
  | { kind: "matchmakingChanged" }
  | { kind: "voteChanged" }
  /**
   * A game we played has finished and the server has said what it did to
   * everybody's rating. `state.debriefing` carries the result. Zero-K only, and
   * `battleId` is the server's number for the game, so a repeat of the same
   * debriefing can be told from the next game's.
   */
  | { kind: "debriefingReceived"; battleId: number };

/** An event streamed over the connect `Channel` (mirrors `LobbyEvent`). */
export type LobbyEvent =
  | { kind: "connected" }
  | { kind: "phase"; phase: LoginPhase; agreement: string | null }
  | { kind: "delta"; delta: Delta }
  | { kind: "console"; direction: "in" | "out"; line: string }
  /**
   * A Tachyon server has told us where the match is and the connection has said
   * we will be there. The room launches off this. The config comes from
   * `mpBuildBattleConfig`, so a relaunch after our engine exits reads the same one.
   */
  | { kind: "battleStarting" }
  /**
   * A Zero-K server says we are still in a running match we left, and offers the
   * way back (`RejoinOption`). Nothing launches until the player accepts and
   * `mpZerokRequestConnectSpring` is sent for `battleId`.
   */
  | { kind: "rejoinOffered"; battleId: number }
  | { kind: "disconnected"; reason: string | null };

// ---------------------------------------------------------------------------
// Commands.
// ---------------------------------------------------------------------------

/**
 * Open a lobby connection. Streams `LobbyEvent`s over `onEvent` until disconnect;
 * the password is hashed server-side and never sent in plaintext.
 */
export const mpConnect = defineCommand<
  {
    serverKey: string;
    host: string;
    port: number;
    tlsMode: TlsMode;
    allowSelfSigned: boolean;
    username: string;
    password: string;
    /** The per-install `LOGIN` userID (see `clientId.ts`). */
    clientId: string;
    compatFlags: string[];
    onEvent: Channel<LobbyEvent>;
  },
  { connected: boolean }
>("coilbox-multiplayer", "mp_connect");

/**
 * Open a lobby connection to a Tachyon server. Streams the same `LobbyEvent`s over
 * `onEvent` as `mpConnect` does, so everything above the connection is unchanged.
 *
 * There is no password. The credential is a bearer token the Rust side holds and
 * presents on the HTTP upgrade, refreshed from the sign-in `mpTachyonSignIn`
 * stored, so this never opens a browser. It fails if the user has not signed in.
 */
export const mpConnectTachyon = defineCommand<
  {
    serverKey: string;
    host: string;
    port: number;
    tls: boolean;
    /** The server entry's id, which is half the key the sign-in is stored under. */
    serverId: string;
    username: string;
    onEvent: Channel<LobbyEvent>;
  },
  { connected: boolean }
>("coilbox-multiplayer", "mp_connect_tachyon");

/**
 * Open a lobby connection to Zero-K's server. Streams the same `LobbyEvent`s over
 * `onEvent` as `mpConnect` does, so everything above the connection is unchanged.
 *
 * The server speaks first: a `Welcome` arrives unprompted and the Rust side
 * answers it with `Login`, so there is no handshake to drive from here. Success
 * is the `ready` phase, a refusal arrives as a `loginDenied` delta followed by
 * `disconnected`.
 *
 * A refusal must not be retried on a loop. Zero-K's server logs failed attempts
 * per IP address, so a retry walks into a ban on the address rather than on the
 * account.
 */
export const mpConnectZerok = defineCommand<
  {
    serverKey: string;
    host: string;
    port: number;
    username: string;
    password: string;
    /** The per-install `InstallID` (see `clientId.ts`). */
    installId: string;
    onEvent: Channel<LobbyEvent>;
  },
  { connected: boolean }
>("coilbox-multiplayer", "mp_connect_zerok");

/**
 * Create a new Zero-K account, then disconnect. Streams the same `LobbyEvent`s as
 * `mpRegister`: success is the `registered` phase, a refusal arrives as a
 * `registrationDenied` delta ahead of the `disconnected` that follows it.
 *
 * Runs on a connection of its own and does NOT log in, so the caller drops it and
 * connects normally afterwards. Unlike the TASServer servers, Zero-K stores the
 * email against the account without checking it, so there is no verification code
 * and the login that follows is an ordinary one.
 *
 * A refusal must not be retried on a loop, for the same reason a refused login
 * must not be: attempts are counted per IP address.
 */
export const mpRegisterZerok = defineCommand<
  {
    serverKey: string;
    host: string;
    port: number;
    username: string;
    password: string;
    email: string | null;
    /** The per-install `InstallID` (see `clientId.ts`). */
    installId: string;
    onEvent: Channel<LobbyEvent>;
  },
  { connected: boolean }
>("coilbox-multiplayer", "mp_register_zerok");

/**
 * Sign in to a Tachyon server through the system browser, and keep the result.
 * Resolves only once the user has finished there, which can take a minute, and
 * rejects if they never do.
 *
 * `baseUrl` is the server's own origin (see `tachyonBaseUrl`). No token comes back
 * over IPC: the refresh token goes to the OS keychain and the access token stays
 * in memory on the Rust side.
 */
export const mpTachyonSignIn = defineCommand<
  { baseUrl: string; serverId: string; username: string },
  Record<string, never>
>("coilbox-multiplayer", "mp_tachyon_sign_in");

/**
 * Forget a Tachyon sign-in on this machine, both the stored refresh token and any
 * access token.
 *
 * This machine is as far as it goes. Teiserver has no token revocation endpoint,
 * so the refresh token stays valid on the server whatever we do here.
 */
export const mpTachyonSignOut = defineCommand<
  { serverId: string; username: string },
  Record<string, never>
>("coilbox-multiplayer", "mp_tachyon_sign_out");

/**
 * Whether a connect for this account can get a token without opening a browser.
 * False once the server has refused the stored sign-in, which is what tells the
 * auto-reconnect loop to stop rather than retry.
 */
export const mpTachyonSignedIn = defineCommand<
  { serverId: string; username: string },
  { signedIn: boolean }
>("coilbox-multiplayer", "mp_tachyon_signed_in");

/**
 * Send one Tachyon request over a live connection and wait for its answer. Only
 * the protocol console drawer uses this: every other command sends what it needs
 * from the connection task, where it can act on the reply.
 *
 * The Rust side builds the envelope and the `messageId`, so a frame sent here goes
 * out the same way every other request does. Rejects when the key names no live
 * Tachyon connection, when the server refuses the command, and when the request
 * timed out or was never sent.
 */
export const mpTachyonRequest = defineCommand<
  { serverKey: string; commandId: string; data: unknown },
  { response: string }
>("coilbox-multiplayer", "mp_tachyon_request");

/**
 * Register a new account on a server, then disconnect. Streams `LobbyEvent`s over
 * `onEvent`; success is the `registered` phase, denial arrives as `disconnected`
 * with the server's reason. Does NOT log in — connect normally afterwards.
 */
export const mpRegister = defineCommand<
  {
    serverKey: string;
    host: string;
    port: number;
    tlsMode: TlsMode;
    allowSelfSigned: boolean;
    username: string;
    password: string;
    email: string | null;
    clientId: string;
    compatFlags: string[];
    onEvent: Channel<LobbyEvent>;
  },
  { connected: boolean }
>("coilbox-multiplayer", "mp_register");

/**
 * Start account recovery on a throwaway connection. Streams `LobbyEvent`s over
 * `onEvent`. uberserver reaches the `awaitRecoveryCode` phase and waits for
 * `mpSubmitRecoveryCode`. teiserver sends a `recoveryUrl` delta and reaches
 * `recoveryRedirected`, where there is nothing further to send.
 */
export const mpRecoverPassword = defineCommand<
  {
    serverKey: string;
    host: string;
    port: number;
    tlsMode: TlsMode;
    allowSelfSigned: boolean;
    email: string;
    clientId: string;
    compatFlags: string[];
    onEvent: Channel<LobbyEvent>;
  },
  { connected: boolean }
>("coilbox-multiplayer", "mp_recover_password");

/**
 * Finish account recovery with the emailed code. Success arrives as a
 * `passwordReset` delta and the server then disconnects us, which is expected.
 */
export const mpSubmitRecoveryCode = defineCommand<
  { serverKey: string; code: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_submit_recovery_code");

/**
 * Change the signed-in account's password. Passwords are hashed on the Rust side.
 * There is no accept or deny reply, only a bare `SERVERMSG`, so the caller reads
 * the next server message to learn what happened.
 */
export const mpChangePassword = defineCommand<
  { serverKey: string; currentPassword: string; newPassword: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_change_password");

/** Ask for a code to confirm a new email address. */
export const mpChangeEmailRequest = defineCommand<
  { serverKey: string; email: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_change_email_request");

/** Confirm a new email address with the emailed code. */
export const mpChangeEmail = defineCommand<
  { serverKey: string; email: string; code: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_change_email");

/** Ask for the signup verification code again. */
export const mpResendVerification = defineCommand<
  { serverKey: string; email: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_resend_verification");

/** Request the account's details, answered as `accountInfo` deltas. */
export const mpGetUserInfo = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_get_user_info");

/**
 * The reply a moderator or admin command waits for. Mirrors the Rust
 * `AdminShape`.
 *
 * - `banList`: `LISTBANS`
 * - `blacklist`: `LISTBLACKLIST`
 * - `userInfo`: `GETUSERINFO <name>`
 * - `ipLookup`: `GETIP <name>`, silent when no address is known
 * - `ipSearch`: `FINDIP <address>`, silent when nothing matches, and only
 *   complete when the wait runs out
 * - `botMode`: `SETBOTMODE <name> <mode>`, silent for a missing user
 * - `createBotAccount`: `CREATEBOTACCOUNT <newname> <fromuser> [founder]`, a
 *   line on success. A refusal arrives as a tagged `FAILED` instead.
 * - `kick`: `KICK <name> [reason]`
 * - `ban`: `BAN <username> <days> <reason>`
 * - `banSpecific`: `BANSPECIFIC <target> <days> <reason>`
 * - `unban`: `UNBAN <target>`
 * - `blacklistDomain`: `BLACKLIST <domain> [reason]`
 * - `unblacklistDomain`: `UNBLACKLIST <domain>`
 * - `resetUserPassword`: `RESETUSERPASSWORD <username> [email]`
 * - `setMinSpringVersion`: `SETMINSPRINGVERSION <version>`
 * - `stats`: `STATS`, whose figures go to the server's own log, not to the
 *   reply
 * - `reload`: `RELOAD`
 * - `cleanup`: `CLEANUP`
 * - `listMods`: `LISTMODS`
 * - `setAccess`: `SETACCESS <username> user|mod|admin`. Success is a bare
 *   `OK`, which carries no data, so the frontend already knows what it
 *   asked for rather than reading it back.
 * - `noReply`: `BROADCAST`, `BROADCASTEX`, never answered, not even to the
 *   sender
 * - `adminBroadcast`: `ADMINBROADCAST <message>`, which answers the sender
 *   directly with `SERVERMSG Admin broadcast: <message>`
 *
 * The rest are ChanServ commands. Send the command word without its colon
 * (`register`), and the plugin sends `SAYPRIVATE ChanServ :register <args>`.
 * Channel commands take the bare channel name first, with no `#`.
 *
 * - `registerChannel`: `:register <chan> [founder]`
 * - `unregisterChannel`: `:unregister <chan>`
 * - `channelHistory`: `:history <chan> on|off`
 * - `channelAntispam`: `:antispam <chan> on|off`
 * - `channelBanList`: `:listbans <chan>`
 * - `channelMuteList`: `:listmutes <chan>`
 * - `channelUnban`: `:unban <chan> <nick>`
 * - `channelUnmute`: `:unmute <chan> <nick>`
 * - `channelInfo`: `:info <chan>`
 * - `showIp`: `:showip`
 * - `refreshIp`: `:refreship`, answered twice, and waits up to 70 seconds
 *   for the second line
 * - `deleteAccount`: `DELETEACCOUNT <username>`. Up to three lines: the
 *   email ban (only with an email on file), the kick, then the scheduling
 *   line from a database callback that can land a moment later. `User
 *   <username> does not exist` and `User <username> no longer exists` are
 *   read here as a refusal rather than as uberserver's generic
 *   `<COMMAND> failed.` shape.
 */
export type AdminShape =
  | "banList"
  | "blacklist"
  | "userInfo"
  | "ipLookup"
  | "ipSearch"
  | "botMode"
  | "createBotAccount"
  | "kick"
  | "ban"
  | "banSpecific"
  | "unban"
  | "blacklistDomain"
  | "unblacklistDomain"
  | "resetUserPassword"
  | "setMinSpringVersion"
  | "stats"
  | "reload"
  | "cleanup"
  | "listMods"
  | "setAccess"
  | "noReply"
  | "adminBroadcast"
  | "registerChannel"
  | "unregisterChannel"
  | "channelHistory"
  | "channelAntispam"
  | "channelBanList"
  | "channelMuteList"
  | "channelUnban"
  | "channelUnmute"
  | "channelInfo"
  | "showIp"
  | "refreshIp"
  | "deleteAccount";

/** One `LISTBANS` line. uberserver's `None` arrives as null. */
export interface BanEntry {
  username: string | null;
  ip: string | null;
  email: string | null;
  reason: string;
  ends: string;
  issuer: string;
}

/** One `LISTBLACKLIST` line. */
export interface BlacklistEntry {
  domain: string;
  reason: string;
  issuer: string;
}

/** One line of ChanServ's `:listbans <chan>`. */
export interface ChannelBanEntry {
  username: string;
  /** Null for a bridged user, whose ban names no address. */
  ip: string | null;
  reason: string;
  ends: string;
  issuer: string;
}

/** One line of ChanServ's `:listmutes <chan>`. */
export interface ChannelMuteEntry {
  username: string;
  reason: string;
  ends: string;
  issuer: string;
}

/** An account and an address it was seen on, from `GETIP` or `FINDIP`. */
export interface IpBinding {
  username: string;
  /** As written. Behind a trusted proxy: `<local> via proxy <proxy>`. */
  address: string;
  /** Logged in now, rather than seen before. */
  online: boolean;
  /** When `FINDIP` last saw an offline account there. */
  lastSeen: string | null;
}

/** What `GETUSERINFO <name>` said. Mirrors the Rust `UserInfo`. */
export type AdminUserInfo =
  | {
      kind: "account";
      username: string;
      online: boolean;
      userId: string;
      sessionId: string | null;
      agent: string | null;
      registered: string;
      lastLogin: string;
      access: string;
      bot: boolean;
      ingameHours: string;
      email: string | null;
      lastIp: string | null;
      lastSysId: string | null;
      lastMacId: string | null;
    }
  | {
      kind: "bridged";
      username: string;
      bridged: boolean;
      bridgedId: string;
      bridgeUserId: string | null;
      lastBridged: string;
      externalId: string;
      location: string;
      externalUsername: string;
    }
  | { kind: "missing"; username: string }
  | { kind: "bridgedMissing"; username: string }
  | { kind: "static"; username: string };

/** A parsed answer. Mirrors the Rust `AdminReply`. */
export type AdminReply =
  | { shape: "banList"; entries: BanEntry[] }
  | { shape: "blacklist"; entries: BlacklistEntry[] }
  | { shape: "userInfo"; info: AdminUserInfo }
  | { shape: "ipLookup"; binding: IpBinding }
  | { shape: "ipSearch"; bindings: IpBinding[] }
  | { shape: "botMode"; username: string; bot: boolean }
  | {
      shape: "createBotAccount";
      username: string;
      fromUsername: string;
      founder: string | null;
    }
  | { shape: "kick"; username: string; kicked: boolean }
  | { shape: "ban"; success: boolean; message: string }
  | { shape: "banSpecific"; success: boolean; message: string }
  | { shape: "unban"; success: boolean; message: string }
  | { shape: "blacklistDomain"; success: boolean; message: string }
  | { shape: "unblacklistDomain"; success: boolean; message: string }
  | { shape: "resetUserPassword"; success: boolean; message: string }
  | { shape: "setMinSpringVersion"; version: string }
  | { shape: "stats" }
  | { shape: "reload"; success: boolean; message: string }
  | { shape: "cleanup"; message: string }
  | { shape: "listMods"; admins: string[]; mods: string[] }
  | { shape: "setAccess"; success: boolean; message: string }
  | {
      shape: "adminBroadcast";
      /** As uberserver echoed it, with its `Admin broadcast: ` prefix
       * stripped. */
      message: string;
    }
  | { shape: "registerChannel"; channel: string; founder: string }
  | { shape: "unregisterChannel"; channel: string }
  | { shape: "channelHistory"; channel: string; on: boolean }
  | { shape: "channelAntispam"; channel: string; on: boolean }
  | { shape: "channelBanList"; entries: ChannelBanEntry[] }
  | { shape: "channelMuteList"; entries: ChannelMuteEntry[] }
  | { shape: "channelUnban"; channel: string; username: string }
  | { shape: "channelUnmute"; channel: string; username: string }
  | {
      shape: "channelInfo";
      channel: string;
      historyOn: boolean;
      antispamOn: boolean;
    }
  | {
      shape: "showIp";
      onlineIp: string;
      /** Null when the server looks the address up itself. */
      onlineOverride: string | null;
      localIp: string;
      localOverride: string | null;
    }
  | {
      shape: "refreshIp";
      /** ChanServ's first line. */
      started: string;
      /** ChanServ's second line, or null if it had not arrived in time. */
      result: string | null;
      failed: boolean;
    }
  | {
      shape: "deleteAccount";
      /** `User <username> does not exist` or `User <username> no longer
       * exists`, uberserver's own wording. Null on success. */
      refusal: string | null;
      /** The email ban's line, only when the account had an email on file. */
      banMessage: string | null;
      /** Whether the kick line said it was kicked, rather than not online.
       * Null when refused before it ran. */
      kicked: boolean | null;
      /** The scheduling line, from a database callback that can land a
       * moment after the ban and kick lines. Null when refused, or when
       * the wait ran out first. */
      scheduled: string | null;
    };

/** How an admin command ended. Mirrors the Rust `AdminOutcome`. */
export type AdminOutcome =
  | { outcome: "answered"; reply: AdminReply }
  | { outcome: "refused"; reason: string }
  | { outcome: "unanswered" };

/**
 * Send a moderator or admin command and wait for how it ended. Commands on
 * one connection go one at a time, so this can wait behind others. The lines
 * that answer never arrive as deltas, so none of them becomes a toast. Only
 * the last of `args` may contain spaces.
 */
export const mpAdminCommand = defineCommand<
  { serverKey: string; command: string; args: string[]; shape: AdminShape },
  AdminOutcome
>("coilbox-multiplayer", "mp_admin_command");

/**
 * Resume a login parked awaiting the emailed verification code: sends
 * `CONFIRMAGREEMENT [code]`, and the server logs the connection in. Omit `code` for
 * agreements that need none.
 */
export const mpConfirmAgreement = defineCommand<
  { serverKey: string; code?: string | null },
  { sent: boolean }
>("coilbox-multiplayer", "mp_confirm_agreement");

/** Disconnect and tear down the connection task. */
export const mpDisconnect = defineCommand<
  { serverKey: string },
  { disconnected: boolean }
>("coilbox-multiplayer", "mp_disconnect");

/**
 * Abort a connect still mid-handshake (before it becomes a live connection).
 * Fires the pending cancel token so the in-flight `mpConnect` rejects promptly and
 * no socket lingers. A no-op if the connect already completed.
 */
export const mpCancelConnect = defineCommand<
  { serverKey: string },
  { cancelled: boolean }
>("coilbox-multiplayer", "mp_cancel_connect");

/**
 * Resolve once a connection has finished logging in.
 *
 * `mpConnect` resolves when the socket is up and the connection task is running,
 * which is not the same as being logged in. Anything sent in between is sent by a
 * client the server does not know yet, and is refused. For a caller that connects
 * and then acts in one breath, with no render in between to watch the phase for
 * it. Rejects on a login that is refused, dropped, or never finishes.
 */
export const mpWaitUntilReady = defineCommand<
  { serverKey: string },
  { ready: boolean }
>("coilbox-multiplayer", "mp_wait_until_ready");

/**
 * Re-adopt a still-live connection after a webview reload: swap in a fresh event
 * `Channel`. The backend replays `Connected` + the current phase over it, then the
 * caller pulls `mpSnapshot` to refill its mirror.
 */
export const mpReattach = defineCommand<
  { serverKey: string; onEvent: Channel<LobbyEvent> },
  { reattached: boolean }
>("coilbox-multiplayer", "mp_reattach");

/** The server keys of all live connections (to re-adopt one after a reload). */
export const mpActiveKeys = defineCommand<
  Record<string, never>,
  { keys: string[] }
>("coilbox-multiplayer", "mp_active_keys");

/** Clone the authoritative state for one connection (to seed/resync the mirror). */
export const mpSnapshot = defineCommand<
  { serverKey: string },
  { state: LobbyState }
>("coilbox-multiplayer", "mp_snapshot");

/** A DM peer or channel thread in a saved chat log. `name` is the peer/channel. */
export interface ChatLogThread {
  kind: "dm" | "channel";
  name: string;
  messageCount: number;
  /** Latest message time, epoch-millis. */
  lastAt: number;
}

/** One account's saved chat logs. `account` is the (sanitized) log-file key. */
export interface ChatLogAccount {
  account: string;
  threads: ChatLogThread[];
}

/** List every saved chat log (DM + channel threads) across accounts. Reads disk,
 * so it works with no active connection. */
export const mpChatLogs = defineCommand<
  Record<string, never>,
  { accounts: ChatLogAccount[] }
>("coilbox-multiplayer", "mp_chat_logs");

/** Load one saved thread's messages (a DM peer or a channel). */
export const mpChatLogOpen = defineCommand<
  { account: string; kind: "dm" | "channel"; name: string },
  { messages: ChatMsg[] }
>("coilbox-multiplayer", "mp_chat_log_open");

/** Move a login's DM and channel logs to a new server key. Never overwrites. */
export const mpMoveChatLogs = defineCommand<
  { oldKey: string; newKey: string },
  { moved: number }
>("coilbox-multiplayer", "mp_move_chat_logs");

/** Raw escape hatch: send an arbitrary wire line. */
export const mpSend = defineCommand<
  { serverKey: string; line: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_send");

export const mpSay = defineCommand<
  { serverKey: string; channel: string; message: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_say");

export const mpSayPrivate = defineCommand<
  { serverKey: string; username: string; message: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_say_private");

export const mpSayBattle = defineCommand<
  { serverKey: string; message: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_say_battle");

/** `/me` action to a channel (SAYEX). */
export const mpSayEx = defineCommand<
  { serverKey: string; channel: string; message: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_say_ex");

/** `/me` action to the current battle (SAYBATTLEEX). */
export const mpSayBattleEx = defineCommand<
  { serverKey: string; message: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_say_battle_ex");

/** `/me` action in a private message (SAYPRIVATEEX). */
export const mpSayPrivateEx = defineCommand<
  { serverKey: string; username: string; message: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_say_private_ex");

export const mpJoinChannel = defineCommand<
  { serverKey: string; channel: string; key?: string | null },
  { sent: boolean }
>("coilbox-multiplayer", "mp_join_channel");

export const mpLeaveChannel = defineCommand<
  { serverKey: string; channel: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_leave_channel");

export const mpListChannels = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_list_channels");

/**
 * Ask the server to ignore a user (`IGNORE`), so it stops relaying their chat and
 * rings. Best-effort — servers without ignore support drop it and the client's
 * local hiding still applies.
 */
export const mpIgnore = defineCommand<
  { serverKey: string; username: string; reason?: string | null },
  { sent: boolean }
>("coilbox-multiplayer", "mp_ignore");

/** Ask the server to stop ignoring a user (`UNIGNORE`). */
export const mpUnignore = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_unignore");

/** Request the server's stored ignore list (`IGNORELIST`); arrives as a
 * `serverIgnoreList` delta once it finishes streaming. */
export const mpIgnoreList = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_ignore_list");

/** Send a friend request to `username` (optional message). */
export const mpFriendRequest = defineCommand<
  { serverKey: string; username: string; message?: string | null },
  { sent: boolean }
>("coilbox-multiplayer", "mp_friend_request");

/** Accept an incoming friend request from `username`. */
export const mpAcceptFriendRequest = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_accept_friend_request");

/** Decline an incoming friend request from `username`. */
export const mpDeclineFriendRequest = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_decline_friend_request");

/** Remove an existing friendship with `username`. */
export const mpUnfriend = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_unfriend");

/** Request the mutual-friend list (syncs `state.friends`); no-ops if unsupported. */
export const mpFriendList = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_friend_list");

/** Request pending incoming friend requests (syncs `state.friendRequests`). */
export const mpFriendRequestList = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_friend_request_list");

/** Tachyon only: start a party of your own. */
export const mpPartyCreate = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_create");

/** Tachyon only: leave the party you are in. */
export const mpPartyLeave = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_leave");

/** Tachyon only: ask `username` into your party. */
export const mpPartyInvite = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_invite");

/** Tachyon only: withdraw the invitation you sent `username`. */
export const mpPartyCancelInvite = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_cancel_invite");

/** Tachyon only: put `username` out of your party. */
export const mpPartyKickMember = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_kick_member");

/** Tachyon only: take up an invitation. A party has no name, so it is named by
 * the id `state.partyInvites` carries. */
export const mpPartyAcceptInvite = defineCommand<
  { serverKey: string; partyId: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_accept_invite");

/** Tachyon only: turn an invitation down. */
export const mpPartyDeclineInvite = defineCommand<
  { serverKey: string; partyId: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_party_decline_invite");

/** Tachyon only: fetch the queues on offer. The connection asks once as it comes
 * up, so this is the screen asking again. */
export const mpMatchmakingList = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_matchmaking_list");

/** Tachyon only: start searching in one queue. A party searches as one, so this
 * puts every member of yours in it. */
export const mpMatchmakingQueue = defineCommand<
  { serverKey: string; queueId: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_matchmaking_queue");

/** Tachyon only: accept the match the server has found. */
export const mpMatchmakingReady = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_matchmaking_ready");

/** Tachyon only: stop searching, or turn down a match that has been found. */
export const mpMatchmakingCancel = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_matchmaking_cancel");

export const mpJoinBattle = defineCommand<
  {
    serverKey: string;
    id: number;
    key?: string | null;
    scriptPassword?: string | null;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_join_battle");

export const mpLeaveBattle = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_leave_battle");

export const mpSetStatus = defineCommand<
  { serverKey: string; ingame: boolean; away: boolean },
  { sent: boolean }
>("coilbox-multiplayer", "mp_set_status");

export const mpSetBattleStatus = defineCommand<
  {
    serverKey: string;
    ready: boolean;
    teamId: number;
    ally: number;
    mode: boolean;
    handicap: number;
    sync: number;
    side: number;
    color: number;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_set_battle_status");

/**
 * Host a battle on a TASServer connection.
 *
 * `port` is the port this machine's engine will bind. On the relay route that is
 * not the port anybody dials: the battle is advertised at the relay's allocation
 * instead, and this port goes to the relay agent so it knows where to deliver
 * every player's traffic.
 *
 * `relay` is the hosting route from {@link hostingRoute} reduced to the one bit
 * the backend acts on. Setting it turns one line on the wire into the whole of
 * relay hosting: a credential from the lobby, a relay agent, an allocation, and
 * only then a battle. It rejects with the reason if any of that fails, and
 * nothing is advertised when it does.
 *
 * That means this call hears back from the lobby, and when `relay` is set also
 * waits for a TURN allocation, rather than returning as soon as a line is
 * queued. It waits for the answer because a battle the lobby refuses leaves a
 * relay agent holding an allocation for nothing, and the agent has to be told
 * (issue #2058). A direct host waits too, so the form can show a refusal
 * (issue #3534). A refusal comes back here as well as arriving as an
 * `openBattleFailed` delta.
 */
export const mpOpenBattle = defineCommand<
  {
    serverKey: string;
    battleType: number;
    natType: number;
    key: string;
    port: number;
    maxPlayers: number;
    modhash: number;
    rank: number;
    maphash: number;
    engine: string;
    version: string;
    map: string;
    title: string;
    modname: string;
    relay: boolean;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_open_battle");

/** The battle modes a Zero-K room can be opened in, as `mp_zerok_open_battle`
 * names them. Planet Wars is not one: the server runs that campaign itself. */
export type ZerokBattleMode = "custom" | "teams" | "1v1" | "ffa" | "coop";

/**
 * Zero-K only: ask the server to open a room founded in our name.
 *
 * The server runs every Zero-K match on its own machine, so this is not hosting
 * either, and it carries no port, no NAT mode and no content hash. The map is a
 * request the server resolves against its own content, and the game is not asked
 * for at all. Being the founder means the room's commands run for us without
 * going to a vote.
 */
export const mpZerokOpenBattle = defineCommand<
  {
    serverKey: string;
    title: string;
    map: string | null;
    mode: ZerokBattleMode;
    maxPlayers: number;
    password: string | null;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_zerok_open_battle");

/**
 * Zero-K only: ask the server where the running match in a battle is.
 *
 * The answer is a `ConnectSpring`, which advances `battleStartSeq` like the one
 * sent at a match's start, so the battle room launches it the same way. This is
 * the way back into a match whose engine exited, and the way in to watch one.
 */
export const mpZerokRequestConnectSpring = defineCommand<
  { serverKey: string; battleId: number },
  { sent: boolean }
>("coilbox-multiplayer", "mp_zerok_request_connect_spring");

/**
 * Tachyon only: create a lobby, which is a room the server owns and puts us in
 * as its first player. It is not hosting. Nothing runs on this machine until a
 * member starts the match and the server hands out an autohost's address, so
 * there is no port, no NAT mode and no content hash to send.
 */
export const mpCreateLobby = defineCommand<
  {
    serverKey: string;
    name: string;
    mapName: string;
    allyTeams: number;
    playersPerTeam: number;
    bossesEnabled: boolean;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_create_lobby");

/**
 * Ask for the match to begin. On Tachyon that is `lobby/startBattle`, which any
 * member may send. SPADS has no command for it, so on the line protocol it is
 * `!start` in battle chat for the autohost bot in the room to read.
 */
export const mpStartBattle = defineCommand<
  { serverKey: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_start_battle");

/**
 * Host: change the open battle's map, lock flag and advertised spectator count
 * (`UPDATEBATTLEINFO`). The four fields travel together, so resend the current
 * values for whatever isn't changing. `maphash` is the signed 32-bit map CRC.
 */
export const mpUpdateBattleInfo = defineCommand<
  {
    serverKey: string;
    spectators: number;
    locked: boolean;
    maphash: number;
    map: string;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_update_battle_info");

export const mpAddBot = defineCommand<
  {
    serverKey: string;
    name: string;
    ready: boolean;
    teamId: number;
    ally: number;
    mode: boolean;
    handicap: number;
    sync: number;
    side: number;
    color: number;
    aiDll: string;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_add_bot");

export const mpUpdateBot = defineCommand<
  {
    serverKey: string;
    name: string;
    ready: boolean;
    teamId: number;
    ally: number;
    mode: boolean;
    handicap: number;
    sync: number;
    side: number;
    color: number;
    /**
     * Change which AI the bot runs, keeping its seat. Tachyon and Zero-K: the
     * TASServer protocol carries the AI on the add alone, so there the caller
     * removes the bot and adds it back instead.
     */
    aiDll?: string;
    /** The name the bot takes with its new AI. Tachyon only. */
    newName?: string;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_update_bot");

export const mpRemoveBot = defineCommand<
  { serverKey: string; name: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_remove_bot");

export const mpForceTeam = defineCommand<
  { serverKey: string; username: string; team: number },
  { sent: boolean }
>("coilbox-multiplayer", "mp_force_team");

export const mpForceAlly = defineCommand<
  { serverKey: string; username: string; ally: number },
  { sent: boolean }
>("coilbox-multiplayer", "mp_force_ally");

export const mpForceColor = defineCommand<
  { serverKey: string; username: string; color: number },
  { sent: boolean }
>("coilbox-multiplayer", "mp_force_color");

export const mpForceSpectator = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_force_spectator");

export const mpKick = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_kick");

/** Host: ring one member, or with no `username` everybody who is not ready.
 *  Fails with the reason when there is nobody to ring. */
export const mpRing = defineCommand<
  { serverKey: string; username?: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_ring");

/** How a member votes, in the words `lobby/voteSubmit` uses. */
export type VoteChoice = "yes" | "no" | "abstain";

/**
 * Vote in the battle's open vote. Tachyon holds the vote itself, so this is
 * `lobby/voteSubmit`. SPADS has no command for it, so there it is `!vote` in
 * battle chat, which is what the scraper reads back.
 */
export const mpCastVote = defineCommand<
  { serverKey: string; choice: VoteChoice },
  { sent: boolean }
>("coilbox-multiplayer", "mp_cast_vote");

/** Tachyon only: make a member a boss, so they may change the lobby. */
export const mpAppointBoss = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_appoint_boss");

/** Tachyon only: stand a boss down. */
export const mpUnboss = defineCommand<
  { serverKey: string; username: string },
  { sent: boolean }
>("coilbox-multiplayer", "mp_unboss");

export const mpSetStartRect = defineCommand<
  {
    serverKey: string;
    ally: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  },
  { sent: boolean }
>("coilbox-multiplayer", "mp_set_start_rect");

export const mpRemoveStartRect = defineCommand<
  { serverKey: string; ally: number },
  { sent: boolean }
>("coilbox-multiplayer", "mp_remove_start_rect");

export const mpSetScriptTags = defineCommand<
  { serverKey: string; tags: Record<string, string> },
  { sent: boolean }
>("coilbox-multiplayer", "mp_set_script_tags");

export const mpRemoveScriptTags = defineCommand<
  { serverKey: string; tags: string[] },
  { sent: boolean }
>("coilbox-multiplayer", "mp_remove_script_tags");

/**
 * Map the current battle to a `play` `BattleConfig` ready to pass to `playLaunch`,
 * plus the host's declared NAT mode, which the engine's script has no slot for but
 * the launcher needs in order to warn about a host we cannot reach.
 */
export const mpBuildBattleConfig = defineCommand<
  { serverKey: string },
  { config: BattleConfig; natType: string }
>("coilbox-multiplayer", "mp_build_battle_config");

/**
 * Map the battle WE host into a host-mode `BattleConfig` (`isHost:true`, bound to
 * our assigned `HOSTPORT`, teams/allies renumbered contiguously). Errors if we are
 * not the founder of the current battle.
 *
 * `relayed` says whether this connection's battle is going through this
 * machine's relay sidecar. It comes back with the config rather than being
 * asked for separately because the launch needs both and they have to be about
 * the same battle (issue #2099).
 */
export const mpBuildHostConfig = defineCommand<
  {
    serverKey: string;
    /** Whether the battle is in a direct room, where the config carries each
     *  player's script password. */
    direct: boolean;
  },
  { config: BattleConfig; relayed: boolean }
>("coilbox-multiplayer", "mp_build_host_config");

/** What a single UDP probe found out about a battle host's game port. */
export type HostProbeOutcome = "unresolved" | "refused" | "silent" | "replied";

/**
 * Probe a battle host's game port with one empty datagram. Only `"refused"` and
 * `"unresolved"` are evidence of a problem. `"silent"` is what a perfectly
 * healthy host returns, because the engine answers unrecognised datagrams with
 * nothing, so it must never be reported as a failure.
 */
export const mpProbeHost = defineCommand<
  { host: string; port: number },
  { outcome: HostProbeOutcome }
>("coilbox-multiplayer", "mp_probe_host");

/**
 * Whether a relay on this machine is carrying the game that is running, and how
 * much it carried in the last second, both directions together (issue #2024).
 *
 * Two answers rather than one, because they go missing separately (issue
 * #2094). `relaying` is the fact that decides what ending the game does to
 * everybody else, and it holds while the sidecar does. `bytesPerSecond` is
 * evidence that it is working, and it is null whenever coilbox cannot read a
 * current figure. Zero is a real answer and a different one: the relay is there
 * and nothing is going through it.
 *
 * `letThrough` and `heardFrom` are who the relay is carrying: how many addresses
 * coilbox has let through it, and how many players it has heard from in the
 * last 15 seconds. Both are null whenever coilbox cannot read a current count,
 * which includes a relay it is reading off disk.
 *
 * `overTls` is whether the relay is reached over TLS because UDP got no answer,
 * which can add delay (issue #1698). False for a relay read off disk.
 *
 * No server key, because there is at most one relay sidecar on the machine
 * whatever is connected. The Rust command's doc says why.
 */
/**
 * How long a STUN round trip to this connection's relay takes right now,
 * timed rather than assumed (issue #2798).
 *
 * Works before a battle is open, where it mints a credential the ordinary
 * way to learn the relay's address, and while one is open through the relay,
 * where a credential is already held and this only measures. Either way the
 * credential itself never reaches the frontend, only the timing.
 *
 * `milliseconds` is null whenever there is nothing to report: the lobby has
 * no relay to ask about, could not mint a credential, or the relay's own
 * STUN said nothing back. All three read as "could not be measured", never
 * as "the relay is down", because a coturn operator can turn STUN replies
 * off with `no-stun` and still be relaying perfectly well.
 */
export const mpRelayPing = defineCommand<
  { serverKey: string },
  { milliseconds: number | null }
>("coilbox-multiplayer", "mp_relay_ping");

/**
 * The round trip from a joiner to the relay their battle goes through (issue
 * #2869), timed against the address the lobby sent for that battle. No
 * credential is spent. `milliseconds` is null when the lobby named no address
 * or the relay's STUN did not answer, which says nothing about whether the
 * relay is working.
 */
export const mpBattleRelayPing = defineCommand<
  { serverKey: string; battleId: number },
  { milliseconds: number | null }
>("coilbox-multiplayer", "mp_battle_relay_ping");

export const mpRelayTraffic = defineCommand<
  Record<string, never>,
  {
    relaying: boolean;
    bytesPerSecond: number | null;
    letThrough: number | null;
    heardFrom: number | null;
    overTls: boolean;
  }
>("coilbox-multiplayer", "mp_relay_traffic");

/**
 * Whether a relay this coilbox did not start is running on this machine, and
 * what it says it is carrying (issue #2074).
 *
 * Somebody who closes coilbox during a relayed game and opens it again is still
 * carrying every other player's traffic, and coilbox has no pipe to the sidecar
 * doing it. `relaying` is proved rather than guessed: the sidecar holds a lock
 * on its run file for as long as it lives.
 *
 * `bytesPerSecond` is the sidecar's own measurement, read from a record it
 * writes beside that run file once a second, and it is null whenever there is no
 * current one to read. Draw nothing for null rather than a zero, because zero
 * means the relay is there and quiet and is a different thing to say.
 *
 * Nothing here says a game is running or offers to end one. coilbox did not
 * launch that engine and holds no handle on it, so it cannot honestly claim
 * either. The relay ends by itself when the game does.
 */
export const mpRelayLeftRunning = defineCommand<
  Record<string, never>,
  { relaying: boolean; bytesPerSecond: number | null }
>("coilbox-multiplayer", "mp_relay_left_running");

/**
 * Whether a relay agent from an earlier session is still running on this
 * machine (issue #2062).
 *
 * A relayed battle will not open while one is, because a second agent would
 * relay the same game to a second address. The host is told which process it is
 * and, until now, nothing else.
 *
 * `pid` is null when there is nothing running. `ours` means the agent belongs
 * to a battle this coilbox is hosting, which is not a leftover and needs the
 * opposite advice.
 */
export const mpLeftoverRelayAgent = defineCommand<
  Record<string, never>,
  { pid: number | null; ours: boolean }
>("coilbox-multiplayer", "mp_leftover_relay_agent");

/** One program Windows Defender Firewall has to let in, and what it says now. */
export interface FirewallProgram {
  /** What the rule is called, in Windows Defender Firewall and on screen. */
  name: string;
  /** The program file. Windows remembers an answer per file. */
  path: string;
  /**
   * Whether an inbound allow rule for it is there, and null when coilbox could
   * not look. Null is not "no": saying somebody is blocked when nothing was
   * read would send them to an administrator prompt for no reason.
   */
  allowed: boolean | null;
}

/**
 * Why the panel cannot say what it usually says.
 *
 * Split in two because PowerShell's half of this is an error record: six lines
 * of file, offending source and category, only the first of which says
 * anything. The whole thing used to go straight into the hosting drawer.
 */
export interface FirewallProblem {
  /** The one line, in coilbox's words rather than PowerShell's. */
  title: string;
  /** What Windows said, for whoever is writing a bug report. Folded away. */
  details: string[];
  /**
   * Whether something went wrong, as against a machine that will not answer or
   * a host who said no. Only a fault is drawn in red: a refused administrator
   * prompt is a decision, and a firewall coilbox may not read is a fact about
   * the machine that the button below still fixes.
   */
  fault: boolean;
}

/** What Windows Defender Firewall says about the programs hosting needs. */
export interface Firewall {
  /** False on every platform but Windows, where there is nothing to draw. */
  supported: boolean;
  programs: FirewallProgram[];
  /** Why coilbox could not read or change the rules, if it could not. */
  problem: FirewallProblem | null;
  /**
   * What Windows said when it would not let coilbox read the rules. Set when any
   * program's answer is still unknown because of that, which is not a problem:
   * nothing is known to be wrong.
   */
  unread: string[] | null;
}

/**
 * Which programs Windows Defender Firewall has to let in before this host can
 * host, and whether it already does (issue #2799).
 *
 * Hosting can set off a firewall prompt for three separate programs, and the
 * last is the engine, which asks while the game is starting. A host who
 * dismisses that one gets a battle nobody can join and nothing on the machine
 * can say why.
 *
 * `engine` is the engine the form is about to launch, because Windows remembers
 * an answer per program file and each engine version is its own file. Leave it
 * out and the answer covers the two coilbox programs.
 *
 * Answers everywhere. Off Windows `supported` is false, which is how the panel
 * knows to draw nothing, rather than the frontend reading the user agent.
 */
export const mpFirewall = defineCommand<{ engine?: string | null }, Firewall>(
  "coilbox-multiplayer",
  "mp_firewall",
);

/**
 * Add the inbound rules, behind one Windows administrator prompt, and answer
 * with what the rules say afterwards (issue #2799).
 *
 * The answer is read back from Windows rather than assumed from a command that
 * worked, so a panel saying the programs are allowed is reporting the rules. The
 * exception is a machine that refuses the read, where the programs coilbox added
 * are all there is to go on.
 *
 * A host who refuses the administrator prompt gets `problem` saying so, and
 * nothing was changed. Waits for them to answer it.
 */
export const mpFirewallAllow = defineCommand<
  { engine?: string | null },
  Firewall
>("coilbox-multiplayer", "mp_firewall_allow");

/**
 * Ask a leftover relay agent to stop, and say what it did (issue #2062).
 *
 * It asks rather than ends, and that is the whole design. A running relay agent
 * may be carrying a game other people are still playing, which is the reason it
 * outlives coilbox at all, and coilbox has no pipe to it and no way of telling
 * from out here. So the agent decides: one no player was ever heard through
 * stops at once, and one carrying a game keeps going.
 *
 * Five outcomes, and the caller has something different to say for each:
 *
 * - `stopped`: it has gone, and hosting will work now.
 * - `carrying`: it read the note and kept relaying, because a game is being
 *   played through it. Nobody was cut off.
 * - `noAnswer`: nothing read the note, so the process id in the record is no
 *   longer the relay agent's.
 * - `ours`: it is this coilbox's own relay, for a battle it is hosting.
 * - `gone`: there was nothing running to ask.
 *
 * Takes a few seconds, because it waits to see what the agent did.
 */
export const mpAskLeftoverRelayToStop = defineCommand<
  Record<string, never>,
  { outcome: "stopped" | "carrying" | "noAnswer" | "ours" | "gone" }
>("coilbox-multiplayer", "mp_ask_leftover_relay_to_stop");

/**
 * Tell the relay sidecar which process the engine of a relayed battle is, so it
 * can give the relay back a second after the game ends rather than four minutes
 * later (issue #2065).
 *
 * Takes the run id of the launch, never a process id. The sidecar stops
 * relaying when the process it was told about exits, so the pid is looked up in
 * Rust at the moment of asking rather than travelling out here and back: a run
 * that has already finished has no pid to give and this fails instead. The Rust
 * command's doc has the argument in full.
 *
 * The server key names the relay the other half of the pairing, so an engine
 * can only ever be named to the relay carrying its own battle. A connection
 * hosting through no relay answers `watching: false` and nothing is sent
 * (issue #2099).
 *
 * Only worth calling for a battle this coilbox is hosting through the relay.
 * `watching` is false when there was no relay to tell.
 */
export const mpWatchEngine = defineCommand<
  { serverKey: string; runId: string },
  { watching: boolean }
>("coilbox-multiplayer", "mp_watch_engine");

/**
 * Tie the game just launched to the lobby connection its battle is on, so a
 * player who joins the battle again while it runs can get back into the game.
 *
 * Only for a battle this coilbox hosts on a lobby server. A direct room needs
 * nothing said. `following` is false when the game lets everybody back in as it
 * is.
 */
export const mpFollowHostedGame = defineCommand<
  { serverKey: string; runId: string },
  { following: boolean }
>("coilbox-multiplayer", "mp_follow_hosted_game");
