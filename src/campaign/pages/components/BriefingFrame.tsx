import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { Film, History, Play } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ReplayHistoryList } from "../../../content/pages/components/ReplayHistoryList";
import {
  DependencyBlocked,
  ScanFailed,
} from "../../../content/pages/components/states";
import { usePreferredTarget } from "../../../play/config";
import { useCampaignProgress } from "../../campaigns";
import type { Campaign, CampaignMission } from "../../model";
import { missionAttempt } from "../../playthroughs";
import { activePlaythrough, missionStates } from "../../progress";
import { shownMissions } from "../../release";
import type { useMissionRun } from "../../run";
import { BackLink } from "./BackLink";
import { CampaignProgressBar } from "./CampaignProgressBar";
import { LaunchingPanel } from "./LaunchingPanel";
import { RunDifficulty } from "./RunDifficulty";

/**
 * What every briefing layout shares: a top line saying which campaign and which
 * mission this is, the layout's own panel (`children`), the reasons Start might
 * not work, and a bar pinned to the bottom of the page holding the difficulty
 * choice, the battle history, the cutscene and Start. The panel scrolls inside itself, so the
 * bar stays where it is however long the briefing is.
 */
export function BriefingFrame({
  campaign,
  mission,
  run,
  onStart,
  kept,
  skip,
  onWatchCutscene,
  children,
}: {
  campaign: Campaign;
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
  /** Called as Start is pressed, before the mission starts. */
  onStart?: () => void;
  /** Stays mounted while the launching panel replaces `children`. */
  kept?: ReactNode;
  /** A layout that delivers the briefing a piece at a time offers Skip briefing
   * in the start bar. */
  skip?: SkipBriefing;
  /** Absent when the mission has no cutscene. */
  onWatchCutscene?: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const busy = run.launching || run.running;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopLine campaign={campaign} mission={mission} />
      {kept}
      <div className="flex min-h-0 flex-1 items-end px-4 pb-4">
        {busy ? (
          <LaunchingPanel
            mission={mission}
            stage={run.stage}
            running={run.running}
          />
        ) : (
          children
        )}
      </div>
      <div className="flex flex-col gap-2 px-4 pb-2">
        {run.error && (
          <Alert variant="destructive" className="p-3">
            <AlertDescription className="text-destructive">
              {run.error}
            </AlertDescription>
          </Alert>
        )}
        {run.scanError && <ScanFailed noun={t`games`} reason={run.scanError} />}
        {run.dependencyBlock && (
          <DependencyBlocked reason={run.dependencyBlock} />
        )}
        {run.leftOut.map((line) => (
          <p key={line} className="text-xs text-muted-foreground">
            <Trans>Left out: {line}</Trans>
          </p>
        ))}
      </div>
      <StartBar
        campaign={campaign}
        mission={mission}
        run={run}
        onStart={onStart}
        skip={skip}
        onWatchCutscene={onWatchCutscene}
      />
    </div>
  );
}

/** What the start bar needs to offer Skip briefing. */
export interface SkipBriefing {
  onSkip: () => void;
  /** True when there is nothing left to skip. */
  disabled: boolean;
}

/**
 * The way back, with the campaign's title on it, and how far through the
 * campaign this mission is. The count is over the missions the campaign shows a
 * player, so a hidden mission an author opens has none.
 */
function TopLine({
  campaign,
  mission,
}: {
  campaign: Campaign;
  mission: CampaignMission;
}) {
  const { progress } = useCampaignProgress();
  const record = activePlaythrough(progress, campaign.id);
  const shown = shownMissions(campaign);
  const position = shown.findIndex((m) => m.id === mission.id) + 1;
  const states = missionStates(campaign, record);
  const completed = shown.filter((m) => states.get(m.id) === "complete").length;

  return (
    <div className="flex items-center justify-between gap-4 p-4">
      <BackLink campaignId={campaign.id} missionId={mission.id}>
        <span className="truncate">{campaign.title}</span>
      </BackLink>
      <div className="flex shrink-0 items-center gap-3">
        {position > 0 && (
          <span className="rounded bg-black/30 px-2 py-1 text-xs tabular-nums text-white backdrop-blur-sm">
            <Trans>
              Mission {position} of {shown.length}
            </Trans>
          </span>
        )}
        {record && (
          <div className="w-24">
            <CampaignProgressBar
              campaign={campaign}
              completed={completed}
              total={shown.length}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function StartBar({
  campaign,
  mission,
  run,
  onStart,
  skip,
  onWatchCutscene,
}: {
  campaign: Campaign;
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
  onStart?: () => void;
  skip?: SkipBriefing;
  onWatchCutscene?: () => void;
}) {
  const { t } = useLingui();
  const { target } = usePreferredTarget();
  const { progress } = useCampaignProgress();
  const [historyOpen, setHistoryOpen] = useState(false);
  const busy = run.launching || run.running;
  const bar = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);
  // A launch that ends with the briefing still here (it failed) leaves focus
  // on the page body, because the control that had it was disabled. Start is
  // the next thing the player wants.
  useEffect(() => {
    if (wasBusy.current && !busy)
      bar.current?.querySelector<HTMLButtonElement>("[data-start]")?.focus();
    wasBusy.current = busy;
  }, [busy]);

  // Skip briefing disables itself once it has been used, which would drop focus
  // to the page body. Start is the next thing the player wants, or the battle
  // history when Start is not available.
  const skipBriefing = () => {
    const enabled = (selector: string) => {
      const button = bar.current?.querySelector<HTMLButtonElement>(selector);
      return button && !button.disabled ? button : undefined;
    };
    (enabled("[data-start]") ?? enabled("[data-history]"))?.focus();
    skip?.onSkip();
  };

  return (
    <div
      ref={bar}
      data-testid="start-bar"
      className="flex flex-wrap items-center gap-3 border-t border-border/50 bg-background/80 px-4 py-3 backdrop-blur-sm"
    >
      {/* Only for a mission that actually plays differently at each level
          (issue #2220). The choice is the run's, and it reaches the engine
          through the same `launchScenario` call the mission launches by. */}
      {run.variesByDifficulty && (
        <RunDifficulty
          compact
          value={run.difficulty}
          onChange={run.setDifficulty}
          disabled={busy}
        />
      )}
      <Button
        data-history
        type="button"
        variant="ghost"
        onClick={() => setHistoryOpen(true)}
        disabled={busy}
      >
        <History className="size-4" aria-hidden />
        <Trans>Battle history</Trans>
      </Button>
      <Drawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        title={t`Battle history`}
        description={mission.title}
      >
        <ReplayHistoryList
          dataDir={target?.dataDir}
          match={missionAttempt(
            campaign.id,
            mission.id,
            activePlaythrough(progress, campaign.id)?.id,
          )}
          emptyLabel={t`No attempts recorded yet.`}
        />
      </Drawer>
      {onWatchCutscene && (
        <Button
          data-watch-cutscene
          type="button"
          variant="ghost"
          onClick={onWatchCutscene}
          disabled={busy}
        >
          <Film className="size-4" aria-hidden />
          <Trans>Watch cutscene</Trans>
        </Button>
      )}
      {skip && (
        <Button
          type="button"
          variant="ghost"
          className="ml-auto"
          onClick={skipBriefing}
          disabled={busy || skip.disabled}
        >
          <Trans>Skip briefing</Trans>
        </Button>
      )}
      <Button
        data-start
        className={skip ? undefined : "ml-auto"}
        onClick={() => {
          onStart?.();
          run.start();
        }}
        disabled={busy || !run.canStart}
      >
        <Play className="size-4 fill-current" />{" "}
        {run.running
          ? t`Game running…`
          : run.scanLoading
            ? t`Loading content…`
            : t`Start mission`}
      </Button>
    </div>
  );
}
