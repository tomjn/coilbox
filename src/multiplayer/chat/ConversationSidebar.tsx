import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import {
  Bot,
  Check,
  Footprints,
  Hash,
  History,
  MessageSquare,
  Plus,
  Star,
  Swords,
  UserPlus,
  X,
} from "lucide-react";
import { useNavigate } from "react-router";
import { LobbyServerIcon } from "@/components/LobbyServerIcon";
import {
  type ChatMsg,
  type LobbyState,
  mpAcceptFriendRequest,
  mpDeclineFriendRequest,
} from "../bindings";
import { isFollowing, toggleFollow, useFollow } from "../follow/followStore";
import { favouritesFor, useFavourites } from "../friends";
import { battleOf, mergeFriends } from "../friendsAcrossServers";
import { isIgnored, useIgnored } from "../ignore";
import { useNoteActions } from "../notes";
import { protocolForKey } from "../protocol";
import { useServerLookForKey } from "../serverLook";
import {
  useConnection,
  useMultiplayer,
  useProtocolServers,
  usernameFromKey,
} from "../store";
import {
  type ActiveConversation,
  type ConversationDescriptor,
  convId,
  isBattleChannel,
} from "./conversation";
import { FriendBattleButton } from "./FriendBattleButton";
import { FriendRow } from "./FriendRow";
import { stripIrcFormatting } from "./ircFormatting";
import { MemberActionsMenu } from "./MemberActionsMenu";
import { PartySection } from "./PartySection";
import { userPresence } from "./presence";
import { Section } from "./Section";
import { UserPicker } from "./UserPicker";
import { unreadNews } from "./unreadSummary";
import { usePlayerActions } from "./usePlayerActions";

function Badge({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-xs text-primary-foreground">
      {n > 99 ? "99+" : n}
    </span>
  );
}

/**
 * A star toggle that makes a DM peer a friend, or stops them being one. Filled
 * for a friend. It is absolutely positioned over the right of its row rather than
 * nested inside the row's button (nesting buttons is invalid), so its wrapping
 * `<li>` must be `relative`. Rows carry right padding so it can't overlap text.
 * The 24px hit area (glyph stays small) meets the WCAG target size, and an
 * unfavourited star only appears on row hover / keyboard focus to avoid clutter.
 */
function FavStar({
  name,
  active,
  onToggle,
}: {
  name: string;
  active: boolean;
  onToggle: () => void;
}) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={
        active ? t`Remove ${name} from friends` : t`Add ${name} to friends`
      }
      aria-pressed={active}
      className={cn(
        "absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100",
        active ? "opacity-100" : "opacity-0",
      )}
    >
      <Star className={cn("size-4", active && "fill-current text-amber-400")} />
    </button>
  );
}

/**
 * Follow or unfollow a friend from their row (issue #3696). Hover-revealed like
 * the row's other actions, and shown all the time for the friend being
 * followed. `className` places it beside whatever else the row has.
 */
function FollowAction({
  serverKey,
  name,
  className,
}: {
  serverKey: string;
  name: string;
  className: string;
}) {
  const { t } = useLingui();
  const following = isFollowing(useFollow(), serverKey, name);
  const label = following ? t`Unfollow ${name}` : t`Follow ${name}`;
  return (
    <button
      type="button"
      onClick={() => toggleFollow(serverKey, name)}
      aria-label={label}
      aria-pressed={following}
      title={
        following
          ? label
          : t`${label}: join the battles they join and leave when they leave`
      }
      className={cn(
        "absolute top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded hover:bg-muted-foreground/10 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100",
        following
          ? "text-sky-500 opacity-100"
          : "text-muted-foreground opacity-0",
        className,
      )}
    >
      <Footprints className="size-4" />
    </button>
  );
}

/**
 * A friend's `⋮` menu: follow, remove, a private note and ignore. A component
 * of its own because the all-servers list has a row per server, and each needs
 * that server's actions.
 */
function FriendMenu({ serverKey, name }: { serverKey: string; name: string }) {
  const playerActions = usePlayerActions(serverKey);
  const { get: getNote, set: setNote } = useNoteActions(serverKey);
  // Absent for a friend who is offline, where the note falls back to the name.
  const userId = useConnection(serverKey)?.mirror.state?.users[name]?.userId;
  return (
    // Over the right of the row, like the row's other actions.
    <div className="absolute top-0 right-0">
      <MemberActionsMenu
        nick={name}
        note={{
          text: getNote(userId, name),
          onSave: (text) => setNote(userId, name, text),
        }}
        {...playerActions(name)}
      />
    </div>
  );
}

/**
 * One connection's Battle/Channels/Party/Friends/Direct-messages sections
 * (issue #2843), broken out of `ConversationSidebar` so the exact same body
 * runs once per live connection. With two or more connections open each copy
 * gets a heading naming the account and server it belongs to. With one,
 * `ConversationSidebar` renders exactly this and nothing else, so a
 * single-connection player's sidebar is unchanged.
 */
function ConnectionGroup({
  serverKey,
  showHeading,
  divided,
  active,
  onSelect,
  onBrowse,
}: {
  serverKey: string;
  showHeading: boolean;
  /** Draw a rule above the heading, to part this server from the one above. */
  divided: boolean;
  active: ActiveConversation | null;
  onSelect: (serverKey: string, d: ConversationDescriptor) => void;
  onBrowse: (serverKey: string) => void;
}) {
  const { t } = useLingui();
  const { unreadFor } = useMultiplayer();
  const connection = useConnection(serverKey);
  const servers = useProtocolServers();
  const protocol = protocolForKey(serverKey, servers);
  // Tachyon can only address a player, a party or a lobby, so there are no named
  // channels to list or browse. Upstream means this, so the section is replaced by
  // a standing note rather than left empty. See `docs/internal/tachyon-protocol.md`.
  const hasChannels = protocol !== "tachyon";
  // Parties are the other way round: Tachyon has them and TASServer has nothing
  // like them, so the section is only there on a Tachyon connection.
  const hasParties = protocol === "tachyon";
  const [ignored] = useIgnored();
  const [favourites] = useFavourites();
  const playerActions = usePlayerActions(serverKey);
  const { get: getNote, set: setNote } = useNoteActions(serverKey);
  const state = connection?.mirror.state;
  const me = state?.myUsername ?? null;
  const headingUser = usernameFromKey(serverKey);
  const serverLook = useServerLookForKey();
  const { name: headingServer, iconUrl: headingIcon } = serverLook(
    serverKey,
    servers,
  );

  // Friends starred on this client for this connection. Offline ones still
  // show so you can jump to a past conversation.
  const favPeers = favouritesFor(favourites, serverKey);

  // Server-side friends (#187) merged with the starred ones above: the Friends
  // section shows their UNION, with server friends distinguished by a check
  // badge. Either kind is a friend, so neither row offers a friend request:
  // adding a friend sends one, see `usePlayerActions`. Incoming requests get
  // Accept/Decline. All friend commands no-op on servers without support, so
  // failures are swallowed and never disrupt the UI.
  const serverFriends = state?.friends ?? [];
  const serverFriendSet = new Set(serverFriends);
  const friendRequests = state?.friendRequests ?? [];
  const friendNames = [...new Set([...favPeers, ...serverFriends])].sort();
  function acceptRequest(name: string) {
    mpAcceptFriendRequest({ serverKey, username: name }).catch(() => {});
  }
  function declineRequest(name: string) {
    mpDeclineFriendRequest({ serverKey, username: name }).catch(() => {});
  }

  // Unread count worth badging: what `unreadNews` counts since last seen, which
  // leaves out the user's own lines and people joining and leaving. Seen index
  // is recovered from `unreadFor` so this reuses the store's read bookkeeping
  // rather than duplicating it.
  function unreadBadge(id: string, msgs: ChatMsg[]): number {
    const total = msgs.length;
    return unreadNews(msgs, total - unreadFor(id, total, serverKey), me);
  }
  // Battle chat lives in a synthetic `__battle__<id>` channel, so it's surfaced
  // in its own section rather than among joined channels.
  const channels = state
    ? Object.keys(state.channels)
        .filter((n) => !isBattleChannel(n))
        .sort()
    : [];
  // Ignored peers are dropped from the DM list so they don't clutter it. Their
  // messages are already hidden in the conversation.
  const peers = state
    ? Object.keys(state.dms ?? {})
        .filter((p) => !isIgnored(ignored, serverKey, p))
        .sort()
    : [];
  const currentBattle =
    state?.currentBattle != null
      ? state.battles[String(state.currentBattle)]
      : undefined;
  const battleChannel = currentBattle?.channel ?? null;

  const activeId =
    active && active.serverKey === serverKey ? convId(active.desc) : null;

  function rowClass(id: string): string {
    return `flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
      id === activeId ? "bg-muted font-medium" : "hover:bg-muted"
    }`;
  }

  return (
    <>
      {showHeading && (
        <div
          className={cn(
            "flex items-center gap-1.5 px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
            divided && "mt-2 border-t border-border",
          )}
        >
          <LobbyServerIcon url={headingIcon} className="size-3.5" />
          <Trans>
            {headingUser} on {headingServer}
          </Trans>
        </div>
      )}

      {currentBattle && battleChannel && (
        <Section title={t`Battle`}>
          <ul className="flex flex-col gap-0.5 px-2">
            {(() => {
              const desc: ConversationDescriptor = {
                kind: "battle",
                id: currentBattle.id,
                channel: battleChannel,
              };
              const id = convId(desc);
              const msgs = state?.channels[battleChannel]?.messages ?? [];
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={rowClass(id)}
                    onClick={() => onSelect(serverKey, desc)}
                  >
                    <Swords className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">
                      {currentBattle.title || t`Battle ${currentBattle.id}`}
                    </span>
                    <Badge n={unreadBadge(id, msgs)} />
                  </button>
                </li>
              );
            })()}
          </ul>
        </Section>
      )}

      {!hasChannels && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          <Trans>
            This server has direct messages and battle chat, but no channels.
          </Trans>
        </p>
      )}

      {hasChannels && (
        <Section
          title={t`Channels`}
          action={
            <Button
              variant="secondary"
              onClick={() => onBrowse(serverKey)}
              aria-label={t`Browse channels`}
              className="h-7 px-2"
            >
              <Plus className="size-4" />
            </Button>
          }
        >
          <ul className="flex flex-col gap-0.5 px-2">
            {channels.map((name) => {
              const id = `channel:${name}`;
              const msgs = state?.channels[name].messages ?? [];
              const topic = state?.channels[name].topic;
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={rowClass(id)}
                    onClick={() =>
                      onSelect(serverKey, { kind: "channel", name })
                    }
                  >
                    <Hash className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{name}</span>
                      {topic && (
                        <span className="truncate text-xs font-normal text-muted-foreground">
                          {stripIrcFormatting(topic)}
                        </span>
                      )}
                    </span>
                    <Badge n={unreadBadge(id, msgs)} />
                  </button>
                </li>
              );
            })}
            {channels.length === 0 && (
              <li className="px-2 py-1.5 text-xs text-muted-foreground">
                <Trans>No channels joined. Browse to join one.</Trans>
              </li>
            )}
          </ul>
        </Section>
      )}

      {hasParties && <PartySection serverKey={serverKey} />}

      {(friendNames.length > 0 || friendRequests.length > 0) && (
        <Section title={t`Friends`}>
          {friendRequests.length > 0 && (
            <ul className="flex flex-col gap-1 px-2 pb-1">
              {friendRequests.map((name) => (
                <li
                  key={`req:${name}`}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm"
                >
                  <UserPlus className="size-4 shrink-0 text-muted-foreground" />
                  <span
                    className="truncate"
                    title={t`${name} wants to be friends`}
                  >
                    {name}
                  </span>
                  <div className="ml-auto flex gap-1">
                    <Button
                      variant="secondary"
                      onClick={() => acceptRequest(name)}
                      aria-label={t`Accept friend request from ${name}`}
                      className="h-6 px-2"
                    >
                      <Check className="size-4" />
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => declineRequest(name)}
                      aria-label={t`Decline friend request from ${name}`}
                      className="h-6 px-2"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <ul className="flex flex-col gap-0.5 px-2">
            {friendNames.map((peer) => {
              const id = `dm:${peer}`;
              const msgs = state?.dms?.[peer] ?? [];
              const presence = state ? userPresence(state, peer) : "offline";
              const isServerFriend = serverFriendSet.has(peer);
              const friendBattle = state ? battleOf(state, peer) : null;
              return (
                <FriendRow
                  key={id}
                  name={peer}
                  status={presence}
                  battle={friendBattle}
                  battleAction={
                    friendBattle && (
                      <FriendBattleButton
                        serverKey={serverKey}
                        status={presence}
                        battleId={friendBattle.id}
                      />
                    )
                  }
                  serverFriend={isServerFriend}
                  active={id === activeId}
                  trailing={<Badge n={unreadBadge(id, msgs)} />}
                  onOpen={() => onSelect(serverKey, { kind: "dm", peer })}
                >
                  <FriendMenu serverKey={serverKey} name={peer} />
                  <FollowAction
                    serverKey={serverKey}
                    name={peer}
                    className="right-9"
                  />
                </FriendRow>
              );
            })}
          </ul>
        </Section>
      )}

      <Section
        title={t`Direct messages`}
        action={
          <UserPicker
            serverKey={serverKey}
            onPick={(peer) => onSelect(serverKey, { kind: "dm", peer })}
          />
        }
      >
        <ul className="flex flex-col gap-0.5 px-2">
          {peers.map((peer) => {
            const id = `dm:${peer}`;
            const msgs = state?.dms[peer] ?? [];
            // Autohosts (SPADS bots) are DM'd to configure them. A bot glyph
            // marks them apart from human conversations at a glance.
            const bot = state?.users[peer]?.status.bot ?? false;
            // Absent for a peer who has gone offline, where the note falls
            // back to the name.
            const userId = state?.users[peer]?.userId;
            const actions = playerActions(peer);
            return (
              <li key={id} className="group flex items-center gap-1">
                {/* Holds the star, which is placed over the row's right edge. */}
                <div className="relative min-w-0 flex-1">
                  <button
                    type="button"
                    className={cn(rowClass(id), "pr-9")}
                    onClick={() => onSelect(serverKey, { kind: "dm", peer })}
                  >
                    {bot ? (
                      <Bot
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-label={t`Bot`}
                      />
                    ) : (
                      <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">{peer}</span>
                    <Badge n={unreadBadge(id, msgs)} />
                  </button>
                  {actions.friend && (
                    <FavStar
                      name={peer}
                      active={actions.friend.isFriend}
                      onToggle={actions.friend.onToggle}
                    />
                  )}
                </div>
                <MemberActionsMenu
                  nick={peer}
                  note={{
                    text: getNote(userId, peer),
                    onSave: (text) => setNote(userId, peer, text),
                  }}
                  {...actions}
                />
              </li>
            );
          })}
          {peers.length === 0 && (
            <li className="px-2 py-1.5 text-xs text-muted-foreground">
              <Trans>
                No direct messages. Use + to message an online user.
              </Trans>
            </li>
          )}
        </ul>
      </Section>
    </>
  );
}

/**
 * Friends from every server in one list, with the server named on each row.
 * Only shown when the friends span two or more servers, since with one server
 * the connection's own Friends section already says the same thing. A friend on
 * a server that is not connected is listed as unknown and cannot be opened.
 */
function AllFriendsSection({
  active,
  onSelect,
}: {
  active: ActiveConversation | null;
  onSelect: (serverKey: string, d: ConversationDescriptor) => void;
}) {
  const { connections } = useMultiplayer();
  const { t } = useLingui();
  const servers = useProtocolServers();
  const serverLook = useServerLookForKey();
  const [favourites] = useFavourites();
  const states: Record<string, LobbyState | null> = {};
  for (const [key, c] of Object.entries(connections)) {
    if (c.live) states[key] = c.mirror.state;
  }
  const entries = mergeFriends(favourites, states);
  if (new Set(entries.map((e) => e.serverKey)).size < 2) return null;
  return (
    <Section title={t`All friends`}>
      <ul className="flex flex-col gap-0.5 px-2">
        {entries.map((e) => {
          const user = usernameFromKey(e.serverKey);
          const { name: server, iconUrl } = serverLook(e.serverKey, servers);
          return (
            <FriendRow
              key={`${e.serverKey}:${e.name}`}
              name={e.name}
              status={e.status}
              battle={e.battle}
              serverLabel={server}
              serverIconUrl={iconUrl}
              serverTitle={
                e.status === "unknown"
                  ? t`Not connected as ${user} on ${server}`
                  : t`${user} on ${server}`
              }
              serverFriend={e.serverFriend}
              disabled={e.status === "unknown"}
              battleAction={
                e.battle && (
                  <FriendBattleButton
                    serverKey={e.serverKey}
                    status={e.status}
                    battleId={e.battle.id}
                  />
                )
              }
              active={
                active?.serverKey === e.serverKey &&
                convId(active.desc) === `dm:${e.name}`
              }
              onOpen={() => onSelect(e.serverKey, { kind: "dm", peer: e.name })}
            >
              {/* Nothing can be done on a server that is not connected. */}
              {e.status !== "unknown" && (
                <FriendMenu serverKey={e.serverKey} name={e.name} />
              )}
              {e.status !== "unknown" && (
                <FollowAction
                  serverKey={e.serverKey}
                  name={e.name}
                  className="right-9"
                />
              )}
            </FriendRow>
          );
        })}
      </ul>
    </Section>
  );
}

/**
 * The left rail: collapsible Channels and Direct messages sections with unread
 * badges. New DMs are started either from the "+" picker here (search online
 * users) or by selecting a user from a channel's member list.
 *
 * Grouped by connection (issue #2843): every live connection gets its own copy
 * of `ConnectionGroup`, headed with the account and server name once there is
 * more than one, so a `#main` on one server and a `#main` on another never
 * merge into one list.
 */
export function ConversationSidebar({
  active,
  onSelect,
  onBrowse,
}: {
  active: ActiveConversation | null;
  onSelect: (serverKey: string, d: ConversationDescriptor) => void;
  onBrowse: (serverKey: string) => void;
}) {
  const { connections } = useMultiplayer();
  const navigate = useNavigate();
  const liveKeys = Object.keys(connections).filter((k) => connections[k].live);
  const showHeadings = liveKeys.length > 1;

  return (
    <nav className="flex w-60 shrink-0 flex-col border-r border-border">
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <AllFriendsSection active={active} onSelect={onSelect} />
        {liveKeys.map((serverKey, i) => (
          <ConnectionGroup
            key={serverKey}
            serverKey={serverKey}
            showHeading={showHeadings}
            divided={i > 0}
            active={active}
            onSelect={onSelect}
            onBrowse={onBrowse}
          />
        ))}
      </div>

      <div className="border-t border-border p-2">
        <Button
          variant="secondary"
          className="h-8 w-full justify-start gap-2"
          onClick={() => navigate("/chatlogs")}
        >
          <History className="size-4" />
          <Trans>Chat logs</Trans>
        </Button>
      </div>
    </nav>
  );
}
