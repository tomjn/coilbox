import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { CONTINUE_BADGE_CLASS } from "@/components/ContinueBadge";
import { Badge } from "@/components/ui/badge";
import { mostRecentOpen } from "@/lib/recency";
import { cn } from "@/lib/utils";
import {
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import { useCampaignProgress, useCampaigns } from "../campaigns";
import { campaignSourceBadge, campaignUnplayableReason } from "../listing";
import type { Campaign } from "../model";
import { activePlaythrough, resumeMissionId } from "../progress";
import { CampaignIconBox } from "./components/CampaignImage";

/** The single most recently touched campaign with an incomplete mission to
 * resume (issue #374's "continue playing" affordance), or `undefined` if none
 * qualify. Nothing qualifies when no campaign has been played, or when every
 * last-played mission was itself finished. */
function findResumeTarget(
  campaigns: { campaign: Campaign }[],
  progress: ReturnType<typeof useCampaignProgress>["progress"],
): { campaignId: string; missionId: string } | undefined {
  const candidates = campaigns.flatMap(({ campaign }) => {
    const entry = activePlaythrough(progress, campaign.id);
    const missionId = resumeMissionId(campaign, entry);
    if (!missionId || !entry) return [];
    return [{ campaignId: campaign.id, missionId, updatedAt: entry.updatedAt }];
  });
  return mostRecentOpen(
    candidates,
    () => true,
    (c) => Date.parse(c.updatedAt),
  );
}

/**
 * The Campaigns landing page: lists every campaign (local, bundled and game),
 * each card linking to its detail page and showing how many missions are
 * complete. Progress comes from {@link useCampaignProgress}, which reloads on
 * mount so returning here after a mission reflects the new count.
 *
 * A campaign nobody can play end to end is listed too, badged Draft and told
 * why (issue #2219). Hiding it was the alternative, and it is the wrong one
 * here: `useHasCampaigns` puts the Campaigns nav item there as soon as any
 * campaign is stored, so a reader whose only campaign was unfinished would
 * follow a nav item onto a page reading "No campaigns yet". In an app where the
 * author and the player are usually the same person, that is indistinguishable
 * from having lost the campaign.
 */
export default function CampaignsPage() {
  const { t } = useLingui();
  const { campaigns, loading, error } = useCampaigns();
  const { progress } = useCampaignProgress();

  const resumeTarget = useMemo(
    () => findResumeTarget(campaigns, progress),
    [campaigns, progress],
  );

  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">
          <Trans>Campaigns</Trans>
        </h1>
        <p className="text-sm text-muted-foreground">
          <Trans>
            Authored sequences of skirmish missions. Play a campaign mission by
            mission, tracking your progress as you go.
          </Trans>
        </p>
      </header>

      {error && <ErrorBanner message={error} />}

      {loading ? (
        <SkeletonList />
      ) : campaigns.length === 0 ? (
        <EmptyState label={t`No campaigns yet.`} />
      ) : (
        <ul className="flex flex-col gap-2">
          {campaigns.map((loaded) => (
            <li key={loaded.campaign.id}>
              <CampaignCard
                campaign={loaded.campaign}
                badge={campaignSourceBadge(loaded)}
                completed={completedCount(
                  loaded.campaign,
                  activePlaythrough(progress, loaded.campaign.id),
                )}
                continueMissionId={
                  resumeTarget?.campaignId === loaded.campaign.id
                    ? resumeTarget.missionId
                    : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Count how many of a campaign's missions are recorded complete. */
function completedCount(
  campaign: Campaign,
  entry: { completedMissionIds: string[] } | undefined,
): number {
  if (!entry) return 0;
  const done = new Set(entry.completedMissionIds);
  return campaign.missions.filter((m) => done.has(m.id)).length;
}

function CampaignCard({
  campaign,
  badge,
  completed,
  continueMissionId,
}: {
  campaign: Campaign;
  /** "Bundled" or the game a campaign ships in, or null for the player's own. */
  badge: string | null;
  completed: number;
  /** Set only for the single most-recently-touched campaign with something to
   * resume (issue #374): swaps the trailing chevron for a "Continue" link
   * straight into that mission's briefing, skipping the detail page. */
  continueMissionId?: string;
}) {
  const total = campaign.missions.length;
  const reason = campaignUnplayableReason(campaign);
  // The two ways a campaign is unplayable want different rows. A campaign short
  // a game or a map still has missions to read and earlier ones to play, so its
  // row keeps its link and the reason tells the reader where it stops. A
  // campaign with no missions has a detail page holding a title, a 0% bar and an
  // empty list, so the row says so here and does not offer the click.
  const empty = total === 0;

  const body = (
    <>
      <div
        className={cn(
          "transition-transform duration-300 motion-reduce:transform-none",
          !empty && "group-hover:scale-105",
        )}
      >
        <CampaignIconBox campaignId={campaign.id} icon={campaign.icon} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{campaign.title}</span>
          {/* The word the builder list already uses for this campaign, so an
              author who saw it there recognises it here. */}
          {reason && (
            <Badge variant="outline" className="shrink-0 text-[10px]">
              <Trans>Draft</Trans>
            </Badge>
          )}
          {badge && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {badge}
            </span>
          )}
        </div>
        {campaign.description && (
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {campaign.description}
          </p>
        )}
        {/* "0/0 missions" is a score for a game nobody is playing. The reason
            below says the same thing and says what to do about it. */}
        {!empty && (
          <span className="text-xs text-muted-foreground">
            {plural(total, {
              one: `${completed}/# mission`,
              other: `${completed}/# missions`,
            })}
          </span>
        )}
        {reason && (
          <span className="text-xs text-muted-foreground">{reason}</span>
        )}
      </div>
    </>
  );

  return (
    <div
      className={cn(
        "group flex items-center gap-3 rounded-lg border border-border/50 bg-card p-3 transition-colors",
        !empty && "hover:border-primary/40 hover:bg-accent/50",
      )}
    >
      {empty ? (
        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
      ) : (
        <Link
          to={`/campaign/${encodeURIComponent(campaign.id)}`}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          {body}
        </Link>
      )}
      {continueMissionId ? (
        <Link
          to={`/campaign/${encodeURIComponent(campaign.id)}/${encodeURIComponent(continueMissionId)}`}
          className={cn(CONTINUE_BADGE_CLASS, "hover:bg-primary/25")}
        >
          <Trans>Continue</Trans>
        </Link>
      ) : (
        !empty && (
          <ChevronRight
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
        )
      )}
    </div>
  );
}
