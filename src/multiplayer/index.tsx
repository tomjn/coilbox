import { msg, t } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import {
  AtSign,
  BarChart3,
  Crosshair,
  Gamepad2,
  History,
  LogIn,
  MessagesSquare,
  ShieldCheck,
  Swords,
  Users,
  UserX,
} from "lucide-react";
import type { ReactNode } from "react";
import { HostedRoomProvider } from "../direct/HostedRoomProvider";
import { lazyText } from "../i18n/pluginText";
import { DrawerNavigator } from "../lobby-servers/DrawerNavigator";
import { isProfileHidden } from "../profile/hidden";
import { RECORDS_GROUP } from "../recordsGroup";
import FollowIndicator from "./follow/FollowIndicator";
import { InviteLinkHost } from "./invite/InviteLinkHost";
import LobbyStatusButton from "./LobbyStatusButton";
import { BattleNavBadge, ChatNavBadge } from "./nav/navBadges";
import {
  useBattleRoomLabel,
  useMpChatLogsVisible,
  useMpDisconnected,
  useMpInBattle,
  useMpMatchmaking,
  useMpRevealed,
  useMpServerAdmin,
} from "./navPredicates";
import { OpenAnnihilationIcon } from "./OpenAnnihilationIcon";
import HighlightsSettings from "./pages/HighlightsSettings";
import IgnoreSettings from "./pages/IgnoreSettings";
import OpenAnnihilationSettings from "./pages/OpenAnnihilationSettings";
import RelayIndicator from "./RelayIndicator";
import { RunAwareMultiplayerProvider } from "./RunAwareMultiplayerProvider";

/**
 * The multiplayer plugin's frontend half: a "Lobby" nav group and its routes,
 * backed by the `tauri-plugin-coilbox-multiplayer` crate (ACL id
 * `coilbox-multiplayer`). Connection state / mirror store and the battle-list, chat
 * and battle-room pages are filled in during implementation; UI/UX is a follow-up.
 *
 * "Player stats" (list + player dossier) moved here from Content in #467, renamed
 * from "Stats"; the pages themselves still live in `content/pages` (built on the
 * content plugin's local replay-stats database) — only the nav item and route
 * registration moved.
 */
/**
 * The two things that have to outlive every route: the lobby connection and its
 * state mirror, and the room this client hosts. The invite link host sits
 * inside both, because an invite waits for a login whichever page is showing.
 */
function LobbyProviders({ children }: { children: ReactNode }) {
  return (
    <RunAwareMultiplayerProvider>
      <HostedRoomProvider>
        {children}
        <InviteLinkHost />
        <DrawerNavigator />
      </HostedRoomProvider>
    </RunAwareMultiplayerProvider>
  );
}

const multiplayerPlugin: FramePlugin = {
  id: "multiplayer",
  version: "0.0.0",
  nav: [
    {
      id: "multiplayer",
      label: lazyText(msg`Multiplayer`),
      // Directly under Singleplayer (play = 5), above Content (15).
      order: 10,
      items: [
        {
          id: "multiplayer.lobby",
          label: lazyText(msg`Login`),
          to: "/lobby",
          end: true,
          order: 0,
          icon: LogIn,
          // Only while logged out; disappears once connected.
          useVisible: useMpDisconnected,
        },
        {
          id: "multiplayer.chat",
          label: lazyText(msg`Chat`),
          to: "/chat",
          end: true,
          order: 1,
          icon: MessagesSquare,
          // Revealed on first connect, then sticky for the session.
          useVisible: useMpRevealed,
          // Unread DMs + highlight-word hits (issue #273).
          badge: () => <ChatNavBadge />,
        },
        {
          id: "multiplayer.battles",
          label: lazyText(msg`Battles`),
          to: "/battles",
          end: true,
          order: 2,
          icon: Swords,
          // Not gated on having connected: a direct room is hosted from this page
          // with no server and no login, so gating it on a login would put the
          // one entry point to serverless hosting behind the servers being up
          // (issue #1580). A distribution profile can still hide it.
          useVisible: () => !isProfileHidden("multiplayer.battles"),
        },
        {
          id: "multiplayer.matchmaking",
          label: lazyText(msg`Matchmaking`),
          to: "/matchmaking",
          end: true,
          order: 3,
          icon: Crosshair,
          // Tachyon only, because TASServer has no matchmaking at all.
          useVisible: useMpMatchmaking,
        },
        {
          id: "multiplayer.battle",
          // Static fallback; the live battle title comes from `useLabel`.
          label: lazyText(msg`Battle room`),
          to: "/battle",
          end: true,
          order: 4,
          icon: Gamepad2,
          // Only while in a battle; label tracks the joined battle's title.
          useVisible: useMpInBattle,
          useLabel: useBattleRoomLabel,
          // Unread battle chat + a status dot when the game is running (#273).
          badge: () => <BattleNavBadge />,
        },
        {
          id: "multiplayer.chatlogs",
          label: lazyText(msg`Chat logs`),
          to: "/chatlogs",
          end: true,
          order: 5,
          icon: History,
          // Saved chat is read from disk, so this needs no connection. It shows
          // once connected or when there is a saved log to read (issue #4082).
          useVisible: useMpChatLogsVisible,
        },
        {
          id: "multiplayer.admin",
          label: lazyText(msg`Server admin`),
          to: "/admin",
          end: true,
          order: 6,
          icon: ShieldCheck,
          // uberserver moderators and admins only (issue #2772). Also folds in
          // isProfileHidden("multiplayer.admin"), same as the page's NavGate.
          useVisible: useMpServerAdmin,
        },
      ],
    },
    {
      ...RECORDS_GROUP,
      items: [
        {
          id: "multiplayer.stats",
          label: lazyText(msg`Player stats`),
          to: "/stats",
          // Between Career (0) and Replays (2): the detail behind the summary.
          order: 1,
          icon: BarChart3,
          // A distribution profile can hide the stats view like any other nav item.
          useVisible: () => !isProfileHidden("multiplayer.stats"),
        },
      ],
    },
  ],
  routes: [
    {
      path: "lobby",
      lazy: () => import("./pages/LobbyPage"),
      crumb: lazyText(msg`Login`),
    },
    {
      path: "chat",
      lazy: () => import("./pages/ChatPage"),
      crumb: lazyText(msg`Chat`),
    },
    {
      path: "battles",
      lazy: () => import("./pages/BattlesPage"),
      crumb: lazyText(msg`Battles`),
    },
    {
      path: "matchmaking",
      lazy: () => import("./pages/MatchmakingPage"),
      crumb: lazyText(msg`Matchmaking`),
    },
    {
      path: "chatlogs",
      lazy: () => import("./pages/ChatLogPage"),
      crumb: lazyText(msg`Chat logs`),
    },
    {
      path: "stats",
      lazy: () => import("../content/pages/StatsPage"),
      crumb: lazyText(msg`Player stats`),
    },
    {
      path: "stats/:name",
      lazy: () => import("../content/pages/PlayerDossierPage"),
      crumb: (c) => c.params.name ?? t`Player`,
    },
    {
      path: "stats/:name/matchup",
      lazy: () => import("../content/pages/MatchupPage"),
      crumb: lazyText(msg`Matchup`),
    },
    {
      path: "battle",
      lazy: () => import("./pages/BattleRoomPage"),
      crumb: lazyText(msg`Battle room`),
    },
    {
      path: "admin",
      lazy: () => import("./pages/ServerAdminPage"),
      crumb: lazyText(msg`Server admin`),
    },
  ],
  settings: [
    // The group the three multiplayer sections hang off. Declared here because
    // this plugin owns two of them. `lobby-servers` is its own plugin and joins
    // by naming this id as its parent.
    {
      id: "multiplayer",
      title: lazyText(msg`Multiplayer`),
      description: lazyText(
        msg`The servers you play on, and who you hear from there.`,
      ),
      order: 70,
      icon: Users,
    },
    {
      id: "chat-highlights",
      title: lazyText(msg`Chat highlights`),
      description: lazyText(
        msg`Words that light up a chat tab when somebody says them.`,
      ),
      parent: "multiplayer",
      order: 20,
      icon: AtSign,
      Component: HighlightsSettings,
    },
    {
      id: "ignored-users",
      title: lazyText(msg`Ignored users`),
      description: lazyText(msg`People whose messages coilbox hides from you.`),
      parent: "multiplayer",
      order: 30,
      icon: UserX,
      Component: IgnoreSettings,
    },
    {
      id: "open-annihilation",
      title: lazyText(msg`Open Annihilation`),
      description: lazyText(
        msg`Where the Open Annihilation program is, and which version it is.`,
      ),
      parent: "multiplayer",
      order: 50,
      icon: OpenAnnihilationIcon,
      Component: OpenAnnihilationSettings,
    },
  ],
  slots: [
    { slot: "topbar.right", order: 100, Component: LobbyStatusButton },
    // One pill for the relay on this machine, whichever battle it carries.
    // Where the old pill for a relay left running sat, beside the game indicator.
    { slot: "topbar.right", order: -9, Component: RelayIndicator },
    // Who the player is following, if anyone, and the way to stop.
    { slot: "topbar.right", order: -8, Component: FollowIndicator },
  ],
  // App-level: the live connection + its state mirror must outlive the Lobby route
  // so navigating away doesn't drop the UI's view of a still-open connection. The
  // room this client hosts is here for the same reason (issue #1600): somebody
  // waiting at its door has to reach a host who is anywhere in the app.
  Provider: LobbyProviders,
};

export default multiplayerPlugin;
