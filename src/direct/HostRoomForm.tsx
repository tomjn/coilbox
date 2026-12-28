/**
 * The "Host on LAN" form, as shown in the frame's drawer.
 *
 * It was a popover and did not fit in one: a room asks about a name, a game, a
 * map, a size, a port, a password and three toggles, and a popover is bounded by
 * whatever space Radix finds between the trigger and the edge of the window, so
 * the last third of the form was behind a scrollbar inside a floating panel
 * (issue #1586). A drawer is full height, which is the height this asks for.
 *
 * The drawer keeps whatever element it was opened with, so nothing here may
 * depend on a prop that changes while it is open. That is why the submission's
 * own busy and failed states are held here rather than passed in: the form is
 * the only thing that needs them, and it always knows them first hand.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, useDrawer } from "@picoframe/frame";
import { ChevronLeft, ImageOff } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Checkbox } from "@/components/ui/checkbox";
import {
  useUnitsyncGameHeaders,
  useUnitsyncThumbnails,
} from "@/content/config";
import { useThumbsWithMap } from "@/content/useMapThumbs";
import { describeError } from "@/i18n/uiError";
import { identifierFieldProps } from "@/lib/identifierField";
import { useSkirmishAis } from "@/play/config";
import type { SkirmishDraft } from "@/play/drafts";
import { GamePickerButton } from "@/play/pages/components/GamePickerButton";
import { GamePickerPanel } from "@/play/pages/components/GamePickerPanel";
import { MapPickerGrid } from "@/play/pages/components/MapPickerGrid";
import {
  DEFAULT_HOST_PORT,
  type OpenBattleArgs,
} from "../multiplayer/battles/HostBattleForm";
import { HostCompatChoice } from "../multiplayer/battles/HostCompatChoice";
import { hostEngineVersion } from "../multiplayer/battles/hostEngineVersion";
import { MaxPlayersInput } from "../multiplayer/battles/MaxPlayersInput";
import { leaveAndLabel } from "../multiplayer/battles/oneBattle";
import { useHostCompat } from "../multiplayer/battles/useHostCompat";
import {
  hashFailureMessage,
  useHostContent,
} from "../multiplayer/battles/useHostContent";
import {
  hostingRoute,
  hostingRouteSummary,
  recordHostingRoute,
} from "./hostingRoute";
import { OpenPortsToggle } from "./ReachablePorts";
import { ownPublicAddress, roomPorts } from "./reachability";
import {
  DEFAULT_ROOM_MAX_PLAYERS,
  DEFAULT_ROOM_PORT,
  playerNameProblem,
  roomPasswordProblem,
  roomPortProblem,
  startButtonLabel,
} from "./room";
import { draftToRoomSeed, roomSeedSummary } from "./roomSeed";
import { roomBattleArgs } from "./startRoomArgs";
import { usePortsUntilHosted } from "./usePortsUntilHosted";
import { useReachablePorts } from "./useReachablePorts";

/** Everything the page needs to start a room and open the host's battle in it. */
export interface StartRoomArgs {
  /** The name the host's own client logs in under, and the one that holds host
   *  powers in the room. */
  host: string;
  /** The lobby port the room listens on. */
  port: number;
  /** Announce the room on the local network, so people on it find it without
   *  being told an address. */
  advertise: boolean;
  /** Hold every join until the host answers it. */
  approveJoins: boolean;
  /** The address the internet sees this machine at, when the machine holds it
   *  itself, so the room can announce something somebody outside can dial. Null
   *  when nothing was measured, which is every host who left the reachability
   *  box unticked. */
  publicAddress: string | null;
  /** The battle to open once the host's client has connected. */
  battle: OpenBattleArgs;
  /** The skirmish setup to apply to the battle once the room is up, from "Host
   *  as battle". Absent for a room started from nothing. */
  draft?: SkirmishDraft;
}

/**
 * What the setup being hosted brings with it: how many bots, how many seats are
 * left for people, and any bot the game has no AI for. Its own component so the
 * game's AI list is only read for a room opened from a setup.
 */
function SeedNote({
  draft,
  enginePath,
  dataDir,
  archive,
  maxPlayers,
}: {
  draft: SkirmishDraft;
  enginePath?: string;
  dataDir?: string;
  archive?: string;
  maxPlayers: number;
}) {
  // The game's own AI list, so the note can say which bots the game cannot run,
  // as the battle room will find out for itself. Until it has loaded every bot
  // is shown as the setup had it.
  const { ais, loaded } = useSkirmishAis(enginePath, dataDir, archive);
  return (
    <p className="text-xs text-muted-foreground">
      {roomSeedSummary(
        draftToRoomSeed({ draft, ais: loaded ? ais : null, maxPlayers }),
      )}
    </p>
  );
}

export function HostRoomForm({
  blocked,
  leaves = null,
  defaultName,
  draft,
  onStart,
}: {
  /** Why hosting is unavailable, or null when it is available. Coilbox is in
   *  one room at a time, so a room already open is in the way (see
   *  `hostBlockedReason`). */
  blocked: string | null;
  /** What entering leaves behind under the one-battle rule (issue #2844), or
   *  null. Said above the button, which then confirms leaving. */
  leaves?: string | null;
  /** The name to offer as the host's, usually their last lobby login. */
  defaultName?: string;
  /** A skirmish setup to open the room with: its game and map are picked here,
   *  and its options and bots are applied once the room is up. */
  draft?: SkirmishDraft;
  /** Starts the room and opens the battle in it, resolving with the room's
   *  connection key. Rejects with what to tell the host when either half
   *  fails. */
  onStart: (args: StartRoomArgs) => Promise<string | undefined>;
}) {
  const drawer = useDrawer();
  const { t } = useLingui();
  const hostPort = DEFAULT_HOST_PORT;
  const content = useHostContent(
    draft?.gameName || undefined,
    draft?.mapName || undefined,
  );
  const compat = useHostCompat(content.target, content.selectedGame);
  const batch = useUnitsyncThumbnails(
    content.target?.enginePath,
    content.target?.dataDir,
  );
  const thumbs = useThumbsWithMap(
    batch.thumbs,
    content.target?.enginePath,
    content.target?.dataDir,
    content.mapName,
  );
  // Swaps the drawer's whole content for the map picker grid, with a back
  // button, rather than stacking a second drawer on top of the one this form
  // is already showing in (issue #2864, following #2796's HostBattleForm).
  const [pickingMap, setPickingMap] = useState(false);
  // The game picker takes over the drawer the same way (issue #2995).
  const { headers: gameHeaders } = useUnitsyncGameHeaders(
    content.target?.enginePath,
    content.target?.dataDir,
  );
  const [pickingGame, setPickingGame] = useState(false);
  const [name, setName] = useState(defaultName ?? "Player");
  const [title, setTitle] = useState("");
  const [password, setPassword] = useState("");
  // Held as typed rather than as a number, so the field can be emptied and a bad
  // value can be shown back to the host instead of being corrected under them.
  const [port, setPort] = useState(String(DEFAULT_ROOM_PORT));
  const [maxPlayers, setMaxPlayers] = useState(DEFAULT_ROOM_MAX_PLAYERS);
  // On by default: the point of hosting on a LAN is that the people on it find
  // the room without being read an address across the sofa.
  const [advertise, setAdvertise] = useState(true);
  // Off by default: on a LAN everybody in the room is somebody you can see, and
  // a host who has to watch the screen to let people in is worse than no gate at
  // all. It earns its keep once a forwarded port puts the room on the internet.
  const [approveJoins, setApproveJoins] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { form, holdingPorts } = usePortsUntilHosted("room");
  const portProblem = roomPortProblem(port);
  // Asked for here rather than in the toggle below, which is gone while a map or
  // a game is being chosen. The ports stay open meanwhile (issue #7090).
  const [openPorts, setOpenPorts] = useState(false);
  const ports = portProblem ? null : roomPorts(Number(port), hostPort);
  const net = useReachablePorts(form, openPorts ? ports : null);
  const reachability = net.report;

  // A room is its own lobby server, so there is no server to have a relay and
  // the ladder from issue #2020 ends at the port mapping. That is not a
  // shortcoming: the point of hosting on a LAN is the people on the LAN, so the
  // sentence below says so rather than reporting it as a failure.
  //
  // It is also why the relay preference from issue #2023 is not in this form,
  // only in the lobby one. A lobby server not having a relay is a fact about
  // today that a server upgrade changes. A room not having one is what a room
  // is. Asking here would put a checkbox in front of somebody that could never
  // change a single thing about the room they are starting, which is worse than
  // not asking. Nothing is lost by leaving it out, because the preference only
  // ever decides whether an available relay is used, and there is never one
  // here. Passed as "auto" rather than as the stored answer for the same reason
  // the false above is not a bare constant: it says what this call means.
  const route = hostingRoute(reachability, false, "auto");

  const trimmedName = name.trim();
  const nameProblem = playerNameProblem(name);
  const passwordProblem = roomPasswordProblem(password);
  const canStart =
    content.ready &&
    compat.ready &&
    !nameProblem &&
    !portProblem &&
    !passwordProblem &&
    !starting &&
    !content.noEngine;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canStart || !content.target) return;
    setStarting(true);
    setError(null);
    try {
      const { target } = content;
      const serverKey = await holdingPorts(async () => {
        const version = await hostEngineVersion(target);
        return onStart({
          host: trimmedName,
          port: Number(port),
          advertise,
          approveJoins,
          // The panel above already measured this and already tells this host
          // they are directly reachable. Handing it to the room is what makes
          // that true of the game as well as the room (issue #2130).
          publicAddress: ownPublicAddress(reachability),
          battle: roomBattleArgs({
            password,
            maxPlayers,
            title,
            host: trimmedName,
            route,
            version,
            gameName: compat.battleGame?.name ?? content.gameName,
            mapName: content.mapName,
            modhash: compat.battleGame?.modhash ?? content.modhash,
            maphash: content.maphash,
          }),
          draft,
        });
      });
      // Against the room's own connection, whose key only exists once the room
      // is up. A room that fails to start is taken down, so it leaves no battle
      // for a stale route to describe (issue #2844).
      if (serverKey) recordHostingRoute(serverKey, route);
      // Deliberately left open on success too. A room that starts lands the host
      // in its battle room, and that navigation closes every drawer, so there is
      // nothing here to close and nothing to race with.
    } catch (err) {
      setError(describeError(err));
    } finally {
      setStarting(false);
    }
  }

  if (blocked) {
    return <p className="text-sm text-muted-foreground">{blocked}</p>;
  }

  if (content.noEngine) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          No engine found. Add a content folder with an engine in{" "}
          <Link
            className="font-medium underline underline-offset-4"
            to="/settings/content-folders"
          >
            Settings → Content folders
          </Link>{" "}
          first.
        </Trans>
      </p>
    );
  }

  // The map picker takes over the whole drawer rather than opening a second
  // one on top of it (issue #2796, following the same shape here for #2864).
  // Picking a map, or the back button, drops back to the form with every
  // other field exactly as it was, since nothing here unmounts the form's own
  // state.
  if (pickingGame) {
    return (
      <GamePickerPanel
        games={content.games}
        headers={gameHeaders}
        selectedName={content.gameName}
        onSelect={content.setGameName}
        onBack={() => setPickingGame(false)}
        backLabel={t`Back to the room form`}
        gamesLoading={content.scanning}
        scanError={content.scanError}
      />
    );
  }

  if (pickingMap) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t`Back to the room form`}
            onClick={() => setPickingMap(false)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <h2 className="text-sm font-semibold">
            <Trans>Choose a map</Trans>
          </h2>
        </div>
        <MapPickerGrid
          maps={content.maps}
          thumbs={thumbs}
          selectedName={content.mapName}
          onSelect={(name) => {
            content.setMapName(name);
            setPickingMap(false);
          }}
          mapsLoading={content.scanning}
          scanError={content.scanError}
        />
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-2.5" onSubmit={submit}>
      {/* Paired, like the two numbers below, because the form is longer than a
          short laptop window and these are the two shortest answers in it. */}
      <div className="flex gap-2">
        {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the control (implicit label association) */}
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">
            <Trans>Room name</Trans>
          </span>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={trimmedName ? t`${trimmedName}'s room` : t`Your room`}
          />
        </label>

        {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the control (implicit label association) */}
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">
            <Trans>Your name</Trans>
          </span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t`The name others see`}
            {...identifierFieldProps}
          />
        </label>
      </div>
      {nameProblem && (
        <span className="text-xs text-destructive">{nameProblem}</span>
      )}

      <div className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          <Trans>Game</Trans>
        </span>
        <GamePickerButton
          value={content.gameName}
          games={content.games}
          headers={gameHeaders}
          placeholder={content.scanning ? t`Scanning…` : t`Select a game`}
          onClick={() => setPickingGame(true)}
        />
      </div>

      <HostCompatChoice compat={compat} />

      <div className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          <Trans>Map</Trans>
        </span>
        <button
          type="button"
          onClick={() => setPickingMap(true)}
          className="flex h-11 items-center gap-2 rounded-md border border-input bg-transparent px-2 text-left text-sm shadow-xs transition-colors hover:bg-accent/50 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50"
        >
          <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded bg-muted/40">
            {thumbs.get(content.mapName) ? (
              <img
                src={thumbs.get(content.mapName)?.url}
                alt=""
                className="size-full object-contain"
              />
            ) : (
              <ImageOff className="size-4 text-muted-foreground" />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">
            {content.mapName ||
              (content.scanning ? t`Scanning…` : t`Select a map`)}
          </span>
        </button>
      </div>

      <div className="flex gap-2">
        {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the control (implicit label association) */}
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">
            <Trans>Max players</Trans>
          </span>
          <MaxPlayersInput value={maxPlayers} onChange={setMaxPlayers} />
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the control (implicit label association) */}
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">
            <Trans>Room port</Trans>
          </span>
          <Input
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
          />
          {portProblem && (
            <span className="text-xs text-destructive">{portProblem}</span>
          )}
        </label>
      </div>

      {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the control (implicit label association) */}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          <Trans>Password (optional)</Trans>
        </span>
        <Input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t`Leave blank for an open room`}
          {...identifierFieldProps}
        />
        {passwordProblem && (
          <span className="text-xs text-destructive">{passwordProblem}</span>
        )}
      </label>

      {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the Checkbox control (implicit label association) */}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={advertise}
          onCheckedChange={(checked) => setAdvertise(checked === true)}
          className="mt-0.5"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">
            <Trans>Advertise on the local network</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>
              People on this network see your room without being told an
              address. Turn it off and they need your address and port.
            </Trans>
          </span>
        </span>
      </label>

      <OpenPortsToggle
        ticked={openPorts}
        onTicked={setOpenPorts}
        net={net}
        ports={ports}
        help={t`Asks your router to forward the room's port and the game's port ${hostPort} so people outside this network can join. Both, because opening only the room's gets everybody in and then fails at launch.`}
      />

      <p className="text-xs text-muted-foreground">
        {hostingRouteSummary(route, { lanRoom: true })}
      </p>

      {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the Checkbox control (implicit label association) */}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={approveJoins}
          onCheckedChange={(checked) => setApproveJoins(checked === true)}
          className="mt-0.5"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">
            <Trans>Approve joins</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            <Trans>
              Nobody gets in until you say so. You are asked in the battle room,
              and whoever is asking waits until you answer.
            </Trans>
          </span>
        </span>
      </label>

      {(content.gameFailed || content.mapFailed) && (
        <div className="flex flex-col gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive">
          {content.gameFailed && (
            <div className="flex items-center justify-between gap-2">
              <span>
                {hashFailureMessage(
                  "game",
                  content.gameInfo.status,
                  content.gameInfo.info?.errors?.[0],
                )}
              </span>
              <Button
                type="button"
                variant="secondary"
                className="h-6 shrink-0 px-2"
                onClick={content.gameInfo.reload}
              >
                <Trans>Retry</Trans>
              </Button>
            </div>
          )}
          {content.mapFailed && (
            <div className="flex items-center justify-between gap-2">
              <span>
                {hashFailureMessage(
                  "map",
                  content.mapInfo.status,
                  content.mapInfo.info?.errors?.[0],
                )}
              </span>
              <Button
                type="button"
                variant="secondary"
                className="h-6 shrink-0 px-2"
                onClick={content.mapInfo.reload}
              >
                <Trans>Retry</Trans>
              </Button>
            </div>
          )}
        </div>
      )}

      {draft && (
        <SeedNote
          draft={draft}
          enginePath={content.target?.enginePath}
          dataDir={content.target?.dataDir}
          archive={
            content.games.find((g) => g.name === content.gameName)
              ?.primaryArchive.name
          }
          maxPlayers={maxPlayers}
        />
      )}

      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}

      {leaves && <p className="text-sm">{leaves}</p>}

      <div className="flex justify-end gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          className="h-9"
          onClick={() => drawer.close()}
        >
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" className="h-9" disabled={!canStart}>
          {leaves && !starting && content.checksumsReady
            ? leaveAndLabel("host")
            : startButtonLabel(starting, content.checksumsReady)}
        </Button>
      </div>
    </form>
  );
}
