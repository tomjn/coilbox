import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowUp, ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { CoilboxGlyph } from "@/components/CoilboxGlyph";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useHubAccount } from "@/hub/account";
import { startReplayUpload } from "@/hub/archiveUploads";
import { useHubUrl } from "@/hub/config";
import { beginReplaySend, endManualSend } from "@/hub/manualSend/grant";
import { sendReplayMapFacts } from "@/hub/replaySend/mapFacts";
import { describeSummaryProblem } from "@/hub/replaySend/messages";
import {
  replayOnHub,
  replayRemoved,
  useReplaysOnHub,
  useReplaysRemoved,
} from "@/hub/replaysOnHub";
import { describeUploadEnd } from "@/hub/upload/messages";
import {
  rememberUpload,
  uploadOf,
  useArchiveUploads,
} from "@/hub/upload/store";
import { useCanSeedReplays } from "@/hub/useCanSeedReplays";
import { describeError } from "@/i18n/uiError";
import { notify } from "@/notify/notify";
import { useLastLogin, useLobbyAccounts } from "../../../lobby-servers/config";
import type { DemoInfo } from "../../bindings";
import { hubPickUnitIds } from "../../hubPlayedFactions";
import { signedInLobbyNames, userNameInReplay } from "../../replayHubName";
import { buildReplaySummary } from "../../replaySummary";
import type { ReplayLobbyServer } from "../../replayUserState";
import { useMatchStats } from "../../useMatchStats";
import { useReplayBuildOrders } from "../../useReplayBuildOrders";
import { useRecordedGameSides } from "../../useReplayFactions";
import { useReplayUnits } from "../../useReplayUnits";

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * "Send to hub" on a replay's page (issue #5493).
 *
 * Offered to a player signed in to the hub, for a replay of a battle they were
 * in: one of the lobby names they have signed in to Coilbox with is a player or
 * a spectator in it. A replay seeder, whom a moderator lets send matches they
 * were not in, is offered any replay, and sends it under their hub name. For
 * any other replay the button is shown off, with the reason in a tooltip, so a
 * player can tell why it is not offered. Nothing is
 * read until the panel opens, and nothing leaves the machine until its Send
 * button is pressed.
 *
 * The transfer belongs to the app, as an archive upload's does. The button
 * says how it is going: sending, waiting for the hub's check, on the hub with a
 * link, or not sent with the hub's reason in the panel. A replay a moderator
 * took down cannot be sent again.
 */
export function SendReplayToHub({
  info,
  replayPath,
  lobbyServer,
  enginePath,
  dataDir,
}: {
  info: DemoInfo;
  replayPath: string;
  /** The install the page is showing, which the map's facts are read from. */
  enginePath?: string;
  dataDir?: string;
  /** The lobby server the match was played on, known only for a match
   * Coilbox saw finish (issue #5576). */
  lobbyServer?: ReplayLobbyServer;
}) {
  const { t } = useLingui();
  const hubUrl = useHubUrl();
  const account = useHubAccount(hubUrl);
  const [accounts] = useLobbyAccounts();
  const [lastLogin] = useLastLogin();
  const uploads = useArchiveUploads();
  const held = useReplaysOnHub();
  const removed = useReplaysRemoved();
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const playedAs = userNameInReplay(
    info,
    signedInLobbyNames(accounts.accounts, lastLogin),
  );
  // Asked only for a match the user was not in.
  const canSeed = useCanSeedReplays(
    hubUrl,
    playedAs === null &&
      account.signedIn &&
      info.gameId !== undefined &&
      !info.remixed,
  );
  const name = playedAs ?? (canSeed ? (account.account?.name ?? null) : null);
  const upload = uploadOf(uploads, hubUrl, "replay", fileName(replayPath));
  const known = replayOnHub(held, hubUrl, info.gameId);
  const running = upload !== undefined && upload.phase !== "done";
  const ending =
    upload?.phase === "done" && upload.outcome && upload.opId !== dismissed
      ? upload.outcome
      : null;
  const listedUrl =
    ending?.kind === "listed" ? (upload?.pageUrl ?? null) : null;
  const takenDown =
    (ending?.kind === "stopped" && ending.code === "replay_removed") ||
    (info.gameId !== undefined && replayRemoved(removed, hubUrl, info.gameId));
  const onHub = ending?.kind === "listed" || known !== undefined;

  // The reads the summary is made of, asked for only once the panel is open.
  const wanted = open && !onHub && !takenDown && !running;
  const stats = useMatchStats(wanted ? replayPath : null);
  const builds = useReplayBuildOrders(replayPath);
  const { load } = builds;
  useEffect(() => {
    if (wanted) load();
  }, [wanted, load]);
  const orders = builds.result;
  const units = useReplayUnits(
    info,
    wanted && orders !== null,
    "stream",
    orders?.unitNames,
  );
  // A picked start unit needs the game's sides to say which faction it is.
  const picksUnit = hubPickUnitIds(info.players).length > 0;
  const sides = useRecordedGameSides(info, wanted && picksUnit);

  const icons = (text: string) => (
    <>
      <CoilboxGlyph size={16} />
      {text}
      <ArrowUp className="size-4" aria-hidden />
    </>
  );

  // A disabled button gets no pointer events, so the reason is a tooltip on a
  // wrapper that takes focus.
  const unavailable = (reason: string) => (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows why the button is off */}
          <span tabIndex={0}>
            <Button size="sm" variant="outline" className="gap-1.5" disabled>
              {icons(t`Send to hub`)}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  if (!info.gameId) {
    return unavailable(
      t`This replay has no game ID, so the hub cannot take it.`,
    );
  }
  if (info.remixed) {
    return unavailable(t`A remixed replay cannot be sent to the hub.`);
  }
  if (!name) {
    return unavailable(
      t`Only someone who played in or watched this match can send it.`,
    );
  }
  const gameId = info.gameId;
  const { mapName } = info;

  if (running) {
    return (
      <Button size="sm" variant="outline" className="gap-1.5" disabled>
        {icons(
          upload.phase === "waiting"
            ? t`The hub is checking it…`
            : t`Sending to hub…`,
        )}
      </Button>
    );
  }

  if (takenDown) {
    return (
      <Button size="sm" variant="outline" className="gap-1.5" disabled>
        <CoilboxGlyph size={16} />
        {t`Taken down from the hub`}
      </Button>
    );
  }

  if (onHub) {
    const url = listedUrl ?? known?.url ?? null;
    return (
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5"
        disabled={!url}
        onClick={() => url && void openUrl(url).catch(() => {})}
      >
        <CoilboxGlyph size={16} />
        {t`On the hub`}
        <ExternalLink className="size-4" aria-hidden />
      </Button>
    );
  }

  // Only a signed in player can send.
  if (!ending && !account.signedIn) {
    return unavailable(t`Sign in to the hub to send this replay.`);
  }

  const failed = stats.error !== null || builds.failed;
  // A match with no build orders and no picked unit names no units, so it
  // waits for nothing more.
  const needsUnits = picksUnit || (orders?.orders.length ?? 0) > 0;
  const unitsReady =
    !needsUnits || (units.source !== null && units.status !== "loading");
  // Another version's ids can name the wrong unit, which the hub would refuse.
  const otherBuild = needsUnits && units.source?.kind === "differentBuild";
  const sidesReady =
    !picksUnit || (sides.scanned && sides.status !== "loading");
  // With no sides to read, the hub would refuse a picked faction sent as none.
  const sidesFailed =
    picksUnit &&
    sides.scanned &&
    (!sides.installed || sides.status === "error");
  const made =
    !failed &&
    !sidesFailed &&
    stats.data &&
    orders &&
    unitsReady &&
    sidesReady &&
    !otherBuild
      ? buildReplaySummary(
          info,
          stats.data.trailer,
          orders,
          units.described ?? [],
          sides.sides,
        )
      : null;

  const send = async () => {
    if (!made || !("summary" in made)) return;
    setStarting(true);
    let grant: string | null = null;
    try {
      // First, because the hub reads the map's size as it takes the replay.
      if (enginePath && dataDir) {
        await sendReplayMapFacts({ hubUrl, enginePath, dataDir }, info.mapName);
      }
      // Pressing Send is the agreement, as it is for a map or game upload.
      grant = await beginReplaySend(gameId);
      const state = await startReplayUpload(
        hubUrl,
        replayPath,
        gameId,
        name,
        made.summary,
        grant,
        lobbyServer,
      );
      rememberUpload(state, { kind: "replay", label: mapName, gameId });
      setOpen(false);
    } catch (e) {
      void notify({
        title: t`The replay on ${mapName} was not sent`,
        body: describeError(e),
        level: "error",
      });
    } finally {
      setStarting(false);
      if (grant) {
        await endManualSend(grant).catch((e: unknown) => {
          console.warn("could not end replay send grant", e);
        });
      }
    }
  };

  let body: ReactNode;
  if (ending) {
    const said = describeUploadEnd(
      ending,
      { kind: "replay", name: mapName },
      { listed: null, game: null },
    );
    body = (
      <>
        <p className="font-medium">{said.title}</p>
        {said.body && <p>{said.body}</p>}
        <div className="flex flex-wrap gap-2">
          {said.retry && (
            <Button
              size="sm"
              onClick={() => upload && setDismissed(upload.opId)}
            >
              {t`Send again`}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
            {t`Close`}
          </Button>
        </div>
      </>
    );
  } else if (otherBuild) {
    body = <p>{describeSummaryProblem({ kind: "otherBuild" })}</p>;
  } else if (failed) {
    body = (
      <p>
        {stats.error ??
          t`Coilbox could not read the build orders in this replay.`}
      </p>
    );
  } else if (sidesFailed) {
    body = <p>{describeSummaryProblem({ kind: "noSides" })}</p>;
  } else if (!made) {
    body = <p aria-busy>{t`Reading the replay…`}</p>;
  } else if ("problem" in made) {
    body = <p>{describeSummaryProblem(made.problem)}</p>;
  } else {
    body = (
      <>
        <p className="font-medium">{t`Send this replay to the hub?`}</p>
        <p>
          {t`It will be public. Anyone can download it and see the players, the build orders and the totals.`}
        </p>
        <p>{t`The hub notes that you sent it, as ${name}.`}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={starting} onClick={() => void send()}>
            {t`Send`}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
            {t`Cancel`}
          </Button>
        </div>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5">
          {icons(ending ? t`Not sent` : t`Send to hub`)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 text-sm">
        {body}
      </PopoverContent>
    </Popover>
  );
}
