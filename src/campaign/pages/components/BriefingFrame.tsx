import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { History, Play } from "lucide-react";
import { type ReactNode, useState } from "react";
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
import { RunDifficulty } from "./RunDifficulty";

/**
 * What every briefing layout shares: a top line saying which campaign and which
 * mission this is, the layout's own panel (`children`), the reasons Start might
 * not work, and a bar pinned to the bottom of the page holding the difficulty
 * choice, the battle history and Start. The panel scrolls inside itself, so the
 * bar stays where it is however long the briefing is.
 */
export function BriefingFrame({
  campaign,
  mission,
  run,
  onStart,
  children,
}: {
  campaign: Campaign;
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
  /** Called as Start is pressed, before the mission starts. */
  onStart?: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopLine campaign={campaign} mission={mission} />
      <div className="flex min-h-0 flex-1 items-end px-4 pb-4">{children}</div>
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
      />
    </div>
  );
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
}: {
  campaign: Campaign;
  mission: CampaignMission;
  run: ReturnType<typeof useMissionRun>;
  onStart?: () => void;
}) {
  const { t } = useLingui();
  const { target } = usePreferredTarget();
  const { progress } = useCampaignProgress();
  const [historyOpen, setHistoryOpen] = useState(false);

  return (
    <div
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
          disabled={run.launching || run.running}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        onClick={() => setHistoryOpen(true)}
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
      <Button
        className="ml-auto"
        onClick={() => {
          onStart?.();
          run.start();
        }}
        disabled={!run.canStart}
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
