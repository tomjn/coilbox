import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Eye, Link as LinkIcon, Lock, LogIn, LogOut, Play } from "lucide-react";
import { useState } from "react";
import { LobbyServerIcon } from "@/components/LobbyServerIcon";
import { Badge } from "@/components/ui/badge";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { copyDeepLink } from "@/deeplink/copyLink";
import type { DirectRoomStatus } from "@/direct/bindings";
import {
  battleRouteLabel,
  joinedBattleRouteLabel,
  useChosenHostingRoute,
} from "@/direct/hostingRoute";
import { inviteLink, inviteLinkProblem } from "@/direct/invite";
import { ShareRoomButton } from "@/direct/ShareRoomButton";
import type { Battle, MemberStatus } from "../bindings";
import { relayPingLabel, useBattleRelayPing } from "../relayPing";
import { serverAddressFromKey } from "../store";
import type { SyncState } from "./config";
import { linkifyTitle } from "./linkifyTitle";
import type { MatchAction } from "./matchAction";
import { startedAgo, useNow } from "./runningMatch";
import { SyncStatusPill } from "./SyncStatusPill";
import { startAnywayWarning } from "./startBlockers";
import { startButtonLabel } from "./startButtonLabel";

/**
 * The battle room's top bar: the battle name (replacing the singleplayer
 * "Singleplayer" heading), the sync pill, our own spectate/ready toggles, and the
 * Leave + Start actions. Start asks the autohost to begin (`!start`) — it never
 * launches the engine directly; that happens automatically once the host goes
 * in-game (driven by lobby protocol, not this button).
 *
 * When we host the battle ourselves (`selfHost`), the bar also carries a native
 * Lock toggle, and Leave becomes "Close" (leaving tears the battle down
 * for everyone, so it confirms first). In a LAN room of our own it takes the
 * room down too, and says so, because the room and the battle in it were started
 * together and are read as one thing (issue #2057).
 *
 * Start confirms too when somebody in the room says they cannot play it
 * (issue #1605), because in a room coilbox hosts itself there is no server
 * between that button and the engine.
 */
export function BattleRoomHeader({
  battle,
  myStatus,
  sync,
  blockShort,
  blockReason,
  unsynced,
  action,
  allReady,
  onToggleReady,
  onToggleSpectate,
  onLeave,
  onStart,
  onJoinMatch,
  selfHost,
  canStartDirectly,
  closesRoom,
  locked,
  onToggleLock,
  serverKey,
  directRoom,
  sharedRoom = null,
  connectionLabel = null,
  serverIconUrl = null,
}: {
  battle: Battle;
  myStatus: MemberStatus | undefined;
  sync: SyncState;
  /** What the local install is missing, in a few words, for the sync pill. */
  blockShort: string | null;
  /** The same thing said in full, for the disabled Start button's tooltip. */
  blockReason: string | null;
  /** Other people in the room whose own sync bit says they cannot play this
   * battle (issue #1605). Start asks before leaving them behind. */
  unsynced: string[];
  /** What the main button does: start the match, or get into the running one.
   * See `matchAction`. */
  action: MatchAction;
  allReady: boolean;
  onToggleReady: (ready: boolean) => void;
  onToggleSpectate: (spectator: boolean) => void;
  onLeave: () => void;
  onStart: () => void;
  /** Launch the engine into the running match, to rejoin it or to watch. */
  onJoinMatch: () => void;
  selfHost: boolean;
  /** Whether the click actually starts the match rather than asking the room
   * to vote on it: the founder, or a Tachyon lobby's boss (issue #3198). */
  canStartDirectly: boolean;
  /** Whether closing this battle takes down the LAN room it is in as well, which
   * is what the confirmation has to promise (issue #2057). */
  closesRoom: boolean;
  locked: boolean;
  onToggleLock: (locked: boolean) => void;
  /** This room's connection key (issue #498), for a "Copy invite link"
   * action. `null` hides the action rather than building a broken link. */
  serverKey: string | null;
  /** Whether that connection is a room somebody is hosting rather than a
   * server, which decides what kind of link there is to give (issue #1617). */
  directRoom: boolean;
  /** The room on this computer whose join addresses the Share button hands out,
   * or null when this battle is not in a room of our own (issue #3460). */
  sharedRoom?: DirectRoomStatus | null;
  /** The account and server this battle is on, drawn above its name. Given
   * only while several connections are live, which is when a player can lose
   * track of which one they are in. */
  connectionLabel?: string | null;
  /** The hub's icon for this battle's server, drawn before the battle name.
   * Null for a server the hub does not list, and for a room of our own. */
  serverIconUrl?: string | null;
}) {
  const { t } = useLingui();
  const battleId = battle.id;
  const ready = myStatus?.battleStatus.ready ?? false;
  // The route the battle hosted on this room's connection took. Read here
  // rather than handed down from the page, because the check that it belongs to
  // the battle on screen is right below and the two should not be able to drift
  // apart.
  const hostingRoute = useChosenHostingRoute(serverKey);
  const spectator = myStatus ? !myStatus.battleStatus.mode : false;
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  // Somebody in the room cannot play this battle. Not a reason to refuse the
  // start: with no server there is nobody to kick them with, and a room can
  // want to play without whoever is still downloading. So Start asks first and
  // names them, rather than either going ahead in silence or seizing up.
  const startWarning = startAnywayWarning(unsynced);
  // A room and a server are passed on differently, and a connection with nothing
  // worth handing out shows no button at all.
  const address = serverKey ? serverAddressFromKey(serverKey) : null;
  const invite = serverKey
    ? inviteLink(address, directRoom, String(battle.id))
    : null;
  // A server saved under a link-local address with a zone id gets no link, and
  // says why rather than leaving the player looking for a missing button.
  const inviteProblem =
    !invite && !directRoom ? inviteLinkProblem(address) : null;
  // How this battle is connected, for the host who wants to know why the pings
  // in it look the way they do (issue #2022).
  //
  // `selfHost` is doing the work of "this record is about the battle you are
  // looking at". The record holds a route and no battle id, and it outlives the
  // battle it describes, so something has to vouch for it. `selfHost` is true
  // only while this client is the founder that runs the battle now on screen,
  // and this header is rendered only once there is a battle at all. Every way
  // of becoming that founder goes through one of the two hosting forms, and
  // both drop the record before they try and set it once the battle is open, so
  // the route a `selfHost` reader sees was recorded for this battle and no
  // earlier one. Founding a Zero-K room is not that, because the server runs
  // the match rather than the founder, so a route left behind by a battle on
  // another server cannot surface in a room that never recorded one.
  //
  // The record is kept per connection, and this room's `serverKey` is the
  // connection its battle is on (issue #2844), so a battle hosted on another
  // server never lends this one its route.
  //
  // A joiner is told only whether the battle is relayed, which is the one route
  // the lobby names. A relayed battle is advertised at the relay's own address
  // with `natType` 0, exactly like a direct one (issue #2017), so the lobby says
  // it separately, with `BATTLEISRELAYED`, to clients that asked for relay
  // support (issue #2133). `joinedBattleRouteLabel` says why nothing else gets a
  // word.
  //
  // A lobby that also sends the relay's address (issue #2869) lets the joiner
  // time their half of the ping to it, which the detail then reports. One that
  // does not is never asked, and the detail says nothing about a figure.
  const joinedRelayAddress =
    !selfHost && battle.relayed ? battle.relayAddress : null;
  const joinerPing = useBattleRelayPing(
    serverKey,
    battle.id,
    joinedRelayAddress !== null,
  );
  const baseLabel = selfHost
    ? battleRouteLabel(hostingRoute, { lanRoom: directRoom })
    : joinedBattleRouteLabel(battle.relayed);
  const routeLabel =
    baseLabel && joinedRelayAddress !== null
      ? {
          ...baseLabel,
          detail: `${baseLabel.detail} ${relayPingLabel(joinerPing)}`,
        }
      : baseLabel;
  // A match is running. Zero-K says so on the battle, where there is no host
  // whose in-game bit could.
  const routeWord = routeLabel?.word;
  const matchRunning = action !== "start" || battle.inProgress;
  const now = useNow(matchRunning);
  // The one thing worth asking before the click goes ahead: leaving somebody
  // behind at a start.
  const warning = action === "start" ? startWarning : null;
  const go = action === "start" ? onStart : onJoinMatch;
  const mainDisabled =
    action === "ingame" || !!blockReason || (action === "start" && !allReady);
  const mainTitle = (() => {
    if (blockReason) return blockReason;
    if (action === "ingame") return t`The match is already running`;
    if (action === "rejoin") return t`Return to the running match`;
    if (action === "watch") return t`Join the running match to watch`;
    if (!allReady) return t`All players must be ready first`;
    return (
      warning ??
      (canStartDirectly
        ? t`Ask the autohost to start the match`
        : t`Ask the room to vote on starting the match`)
    );
  })();
  const mainButton = (
    <Button
      onClick={warning ? undefined : go}
      disabled={mainDisabled}
      title={mainTitle}
    >
      {action === "rejoin" ? (
        <LogIn className="size-4" />
      ) : action === "watch" ? (
        <Eye className="size-4" />
      ) : (
        <Play className="size-4 fill-current" />
      )}
      {action === "start"
        ? startButtonLabel(canStartDirectly)
        : action === "rejoin"
          ? t`Rejoin`
          : action === "watch"
            ? t`Watch`
            : t`In game`}
    </Button>
  );

  return (
    <header className="flex items-center justify-between gap-4 border-b border-border p-4 @max-4xl:flex-col @max-4xl:items-stretch @max-4xl:gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3 @max-4xl:flex-none">
        <LobbyServerIcon url={serverIconUrl} className="size-6" />
        <div>
          {connectionLabel && (
            <p className="break-words text-xs text-muted-foreground">
              {connectionLabel}
            </p>
          )}
          <h1 className="break-words text-lg font-semibold">
            {battle.title
              ? linkifyTitle(battle.title).map((part, i) =>
                  part.url ? (
                    <a
                      // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived fresh from the title on every render and never reorder
                      key={i}
                      href={part.url}
                      className="underline"
                      onClick={(e) => {
                        e.preventDefault();
                        openUrl(part.url as string).catch(() => {});
                      }}
                    >
                      <bdi dir="ltr">{part.text}</bdi>
                    </a>
                  ) : (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived fresh from the title on every render and never reorder
                    <span key={i}>{part.text}</span>
                  ),
                )
              : t`Battle ${battleId}`}
          </h1>
        </div>
        {/* "Out of sync" on its own leaves the player hunting. Name the thing,
            but never on a green pill, where the label collapses into a tooltip
            and would read as a problem on a room that has none. */}
        <SyncStatusPill
          state={sync}
          detail={sync === "synced" ? undefined : (blockShort ?? undefined)}
        />
        {invite && (
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label={t`Copy an invite link for this battle`}
            title={t`Copy invite link`}
            onClick={() => copyDeepLink(invite)}
          >
            <LinkIcon className="size-4" />
          </Button>
        )}
        {inviteProblem && (
          // A disabled button gets no hover, so the reason sits on the wrapper.
          <span title={inviteProblem} className="shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground"
              aria-label={t`No invite link for this battle. ${inviteProblem}`}
              disabled
            >
              <LinkIcon className="size-4" />
            </Button>
          </span>
        )}
        {routeLabel && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge
                  asChild
                  variant="outline"
                  className="h-6 shrink-0 text-muted-foreground"
                >
                  {/* The word alone is meaningless read out of the bar it
                      sits in, so the label says what it is a word about. It
                      still contains the visible word, so somebody speaking to
                      the screen asks for the thing they can see. */}
                  <button
                    type="button"
                    className="cursor-help"
                    aria-label={t`How this battle is connected: ${routeWord}`}
                  >
                    {routeLabel.word}
                  </button>
                </Badge>
              </TooltipTrigger>
              {/* Pretty rather than the tooltip's balanced wrap, which evens the
                  lines out and leaves the box wider than the words in it. */}
              <TooltipContent className="max-w-xs text-left leading-snug text-pretty">
                {routeLabel.detail}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-4 @max-4xl:flex-wrap @max-4xl:gap-y-2">
        <label
          htmlFor="battle-spectate"
          className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"
        >
          <Switch
            id="battle-spectate"
            checked={spectator}
            disabled={!myStatus}
            onCheckedChange={(v) => onToggleSpectate(v === true)}
          />
          <Trans>Spectate</Trans>
        </label>
        {!spectator && (
          <label
            htmlFor="battle-ready"
            className="flex cursor-pointer items-center gap-2 text-sm"
          >
            <Switch
              id="battle-ready"
              checked={ready}
              disabled={!myStatus}
              onCheckedChange={(v) => onToggleReady(v === true)}
            />
            <Trans>Ready</Trans>
          </label>
        )}
        {selfHost && (
          <label
            htmlFor="battle-lock"
            className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"
          >
            <Switch
              id="battle-lock"
              checked={locked}
              onCheckedChange={(v) => onToggleLock(v === true)}
            />
            <Lock className="size-3.5" />
            <Trans>Locked</Trans>
          </label>
        )}
        {matchRunning && (
          <span className="text-sm text-muted-foreground">
            {startedAgo(battle.runningSince, now)}
          </span>
        )}
        <ButtonGroup>
          {sharedRoom && <ShareRoomButton room={sharedRoom} />}
          {selfHost ? (
            <Popover open={confirmClose} onOpenChange={setConfirmClose}>
              <PopoverTrigger asChild>
                <Button variant="outline">
                  <LogOut className="size-4" />
                  <Trans>Close</Trans>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 space-y-3">
                <p className="text-sm">
                  {closesRoom
                    ? t`Close this battle? Everyone will be removed, and the room it is in will stop hosting and give its port back.`
                    : t`Close this battle? Everyone will be removed and it will disappear from the battle list.`}
                </p>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmClose(false)}
                  >
                    <Trans>Cancel</Trans>
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      setConfirmClose(false);
                      onLeave();
                    }}
                  >
                    <Trans>Close battle</Trans>
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          ) : (
            <Button variant="outline" onClick={onLeave}>
              <LogOut className="size-4" />
              <Trans>Leave</Trans>
            </Button>
          )}
          {warning && !mainDisabled ? (
            <Popover open={confirmStart} onOpenChange={setConfirmStart}>
              <PopoverTrigger asChild>{mainButton}</PopoverTrigger>
              <PopoverContent align="end" className="w-72 space-y-3">
                <p className="text-sm">{warning}</p>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmStart(false)}
                  >
                    {action === "start" ? t`Wait for them` : t`Not now`}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setConfirmStart(false);
                      go();
                    }}
                  >
                    {action === "start" ? t`Start anyway` : t`Watch anyway`}
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          ) : (
            mainButton
          )}
        </ButtonGroup>
      </div>
    </header>
  );
}
