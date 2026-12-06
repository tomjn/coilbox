import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ArrowUp, Check } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { CoilboxGlyph } from "@/components/CoilboxGlyph";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useHubAccount } from "@/hub/account";
import { useHubUrl } from "@/hub/config";
import { beginReplayExtraSend, endManualSend } from "@/hub/manualSend/grant";
import {
  describeAnalysisRefusal,
  describeAnalysisStop,
  describeStatsRefusal,
  describeStatsStop,
  describeTrackEnd,
  statsWorthAnotherTry,
} from "@/hub/replayExtras/messages";
import {
  analysisPassed,
  hubHasTrack,
  replayExtrasOn,
  statsSentFor,
  useReplayExtras,
} from "@/hub/replayExtras/onHub";
import {
  ANALYSIS_RECHECK_MS,
  sendStoredAnalysis,
  sendStoredStats,
  startStoredTrack,
  trackFilename,
} from "@/hub/replayExtras/send";
import { replayOnHub, useReplaysOnHub } from "@/hub/replaysOnHub";
import { uploadOf, useArchiveUploads } from "@/hub/upload/store";
import { useCanSeedReplays } from "@/hub/useCanSeedReplays";
import { describeError } from "@/i18n/uiError";
import { notify } from "@/notify/notify";
import { useLastLogin, useLobbyAccounts } from "../../../lobby-servers/config";
import type { DemoInfo } from "../../bindings";
import { useStoredAnalyses } from "../../replayAnalysis";
import { signedInLobbyNames, userNameInReplay } from "../../replayHubName";
import { useStoredTracks } from "../../replayTracks";
import { useMatchStatsFile } from "../../useMatchStatsFile";

/** Run one send under a grant a press opened, and close the grant after. */
async function granted<T>(
  kind: "analysis" | "track" | "stats",
  gameId: string,
  send: (grant: string) => Promise<T>,
): Promise<T> {
  const grant = await beginReplayExtraSend(kind, gameId);
  try {
    return await send(grant);
  } finally {
    await endManualSend(grant).catch((e: unknown) => {
      console.warn("could not end replay extra send grant", e);
    });
  }
}

/**
 * Sending a match's analysis, then its track, to the hub from the replay's
 * page (issue #5495).
 *
 * Shown once the hub lists the replay, to a player signed in to the hub who
 * was in the battle, or to a replay seeder whether they were in it or not. It offers the analysis when one reproduced the match, and
 * the track once the hub's check has passed the analysis, and the match stats
 * file once the hub lists the track (issue #5647). A run that diverged
 * is never offered. While the hub checks an analysis the page sends it again
 * now and then, because that is how the hub says how the check went.
 */
export function SendReplayExtrasToHub({ info }: { info: DemoInfo }) {
  const { t } = useLingui();
  const hubUrl = useHubUrl();
  const account = useHubAccount(hubUrl);
  const [accounts] = useLobbyAccounts();
  const [lastLogin] = useLastLogin();
  const held = useReplaysOnHub();
  const extras = useReplayExtras();
  const analyses = useStoredAnalyses();
  const tracks = useStoredTracks();
  const uploads = useArchiveUploads();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [statsProblem, setStatsProblem] = useState<{
    said: string;
    retry: boolean;
  } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const gameId = info.remixed ? undefined : info.gameId;
  const playedIn =
    userNameInReplay(info, signedInLobbyNames(accounts.accounts, lastLogin)) !==
    null;
  const onHub = replayOnHub(held, hubUrl, gameId) !== undefined;
  // Asked only for a listed match the user was not in.
  const canSeed = useCanSeedReplays(
    hubUrl,
    !playedIn && account.signedIn && onHub,
  );
  const record = replayExtrasOn(extras, hubUrl, gameId);
  const stored = gameId ? analyses.get(gameId) : undefined;
  // The hub checks a run against the replay's team totals, so a run of a
  // replay with none is not offered.
  const reproduced =
    stored !== undefined &&
    stored.outcome === "reproduced" &&
    !stored.totalsUnchecked;
  const sentAnalysis =
    record?.analysis &&
    stored &&
    record.analysis.loggerVersion >= stored.loggerVersion
      ? record.analysis
      : undefined;
  const checking = sentAnalysis?.state === "checking";
  const shown =
    gameId !== undefined &&
    (playedIn || canSeed) &&
    onHub &&
    account.signedIn &&
    reproduced;
  // A file made since by a newer version is offered again (issue #5689).
  const local = useMatchStatsFile(
    shown && record?.stats ? (gameId ?? null) : null,
  );
  const sentStats = statsSentFor(record, local.stats?.statsVersion);
  const statsChecking = sentStats?.state === "checking";

  // The hub answers a repeat of the same log with how its check went.
  useEffect(() => {
    if (!shown || !checking || !gameId) return;
    const timer = setInterval(() => {
      void granted("analysis", gameId, (grant) =>
        sendStoredAnalysis(hubUrl, gameId, grant),
      ).catch((e: unknown) => {
        console.warn("could not ask the hub about an analysis", e);
      });
    }, ANALYSIS_RECHECK_MS);
    return () => clearInterval(timer);
  }, [shown, checking, gameId, hubUrl]);

  // A stats file is checked the same way.
  useEffect(() => {
    if (!shown || !statsChecking || !gameId) return;
    const timer = setInterval(() => {
      void granted("stats", gameId, (grant) =>
        sendStoredStats(hubUrl, gameId, grant),
      ).catch((e: unknown) => {
        console.warn("could not ask the hub about a stats file", e);
      });
    }, ANALYSIS_RECHECK_MS);
    return () => clearInterval(timer);
  }, [shown, statsChecking, gameId, hubUrl]);

  if (!shown || !gameId) return null;
  const label = t`the match on ${info.mapName}`;

  const icons = (text: string, done = false) => (
    <>
      <CoilboxGlyph size={16} />
      {text}
      {done ? (
        <Check className="size-4" aria-hidden />
      ) : (
        <ArrowUp className="size-4" aria-hidden />
      )}
    </>
  );
  const waiting = (text: string) => (
    <Button size="sm" variant="outline" className="gap-1.5" disabled>
      {icons(text)}
    </Button>
  );

  const sendAnalysis = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const answer = await granted("analysis", gameId, (grant) =>
        sendStoredAnalysis(hubUrl, gameId, grant),
      );
      if (answer.kind === "stopped") setProblem(describeAnalysisStop(answer));
    } catch (e) {
      setProblem(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const sendTrack = async () => {
    setBusy(true);
    try {
      const upload = await granted("track", gameId, (grant) =>
        startStoredTrack(hubUrl, gameId, label, grant),
      );
      if (!upload) {
        void notify({
          title: t`The track of ${label} was not sent`,
          body: t`This match has no track to send.`,
          level: "error",
        });
      }
      setOpen(false);
    } catch (e) {
      void notify({
        title: t`The track of ${label} was not sent`,
        body: describeError(e),
        level: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const sendStats = async () => {
    setBusy(true);
    setStatsProblem(null);
    try {
      const answer = await granted("stats", gameId, (grant) =>
        sendStoredStats(hubUrl, gameId, grant),
      );
      if (answer.kind === "none") {
        setStatsProblem({
          said: t`This match has no match stats to send.`,
          retry: false,
        });
      } else if (answer.kind === "stopped") {
        setStatsProblem({
          said: describeStatsStop(answer),
          retry: statsWorthAnotherTry(answer),
        });
      }
    } catch (e) {
      setStatsProblem({ said: describeError(e), retry: true });
    } finally {
      setBusy(false);
    }
  };

  const panel = (trigger: string, body: ReactNode, done = false) => (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5">
          {icons(trigger, done)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 text-sm">
        {body}
      </PopoverContent>
    </Popover>
  );

  if (!sentAnalysis) {
    if (busy) return waiting(t`Sending analysis…`);
    if (problem) {
      return panel(
        t`Analysis not sent`,
        <>
          <p>{problem}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void sendAnalysis()}>
              {t`Send again`}
            </Button>
          </div>
        </>,
      );
    }
    return (
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5"
        onClick={() => void sendAnalysis()}
      >
        {icons(t`Send analysis`)}
      </Button>
    );
  }

  if (checking) return waiting(t`The hub is checking the analysis…`);

  if (sentAnalysis.state === "refused") {
    return panel(
      t`Analysis refused`,
      <p>{describeAnalysisRefusal(sentAnalysis.reason)}</p>,
    );
  }

  if (!analysisPassed(sentAnalysis)) return null;
  const track = tracks.get(gameId);
  const upload = uploadOf(uploads, hubUrl, "track", trackFilename(gameId));
  const running = upload !== undefined && upload.phase !== "done";
  const ending =
    upload?.phase === "done" && upload.outcome && upload.opId !== dismissed
      ? upload.outcome
      : null;

  if (hubHasTrack(record, track) || ending?.kind === "listed") {
    // The stats file goes once the hub lists the track (issue #5647).
    if (sentStats?.state === "checking") {
      return waiting(t`The hub is checking the match stats…`);
    }
    if (sentStats?.state === "refused") {
      return panel(
        t`Match stats refused`,
        <p>{describeStatsRefusal(sentStats.reason)}</p>,
      );
    }
    if (sentStats) {
      // `older` passed too: the hub keeps a newer file of the match.
      return (
        <Button size="sm" variant="outline" className="gap-1.5" disabled>
          {icons(t`Match stats on the hub`, true)}
        </Button>
      );
    }
    if (busy) return waiting(t`Sending match stats…`);
    if (statsProblem?.retry) {
      return panel(
        t`Match stats not sent`,
        <>
          <p>{statsProblem.said}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void sendStats()}>
              {t`Send again`}
            </Button>
          </div>
        </>,
      );
    }
    if (statsProblem) {
      // Nothing to send, or a hub that cannot take it: the analysis and the
      // track are still on the hub.
      return panel(t`Track on the hub`, <p>{statsProblem.said}</p>, true);
    }
    return (
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5"
        onClick={() => void sendStats()}
      >
        {icons(t`Send match stats`)}
      </Button>
    );
  }
  if (running) {
    return waiting(
      upload.phase === "waiting"
        ? t`The hub is checking the track…`
        : t`Sending track…`,
    );
  }
  if (ending && ending.kind !== "cancelled") {
    const said = describeTrackEnd(ending, label, upload?.heldAlready ?? false);
    return panel(
      t`Track not sent`,
      <>
        <p className="font-medium">{said.title}</p>
        {said.body && <p>{said.body}</p>}
        {said.retry && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => upload && setDismissed(upload.opId)}
            >
              {t`Send again`}
            </Button>
          </div>
        )}
      </>,
    );
  }
  if (track?.state !== "current") {
    return (
      <Button size="sm" variant="outline" className="gap-1.5" disabled>
        {icons(t`Analysis on the hub`, true)}
      </Button>
    );
  }
  if (busy) return waiting(t`Sending track…`);
  return (
    <Button
      size="sm"
      variant="outline"
      className="gap-1.5"
      onClick={() => void sendTrack()}
    >
      {icons(t`Send track`)}
    </Button>
  );
}
