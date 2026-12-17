import { Trans } from "@lingui/react/macro";
import { Lock } from "lucide-react";
import { Link, useParams } from "react-router";
import { useFeature } from "../../../general/features";
import { isProfileHidden } from "../../../profile/hidden";
import type { LoadedCampaign } from "../../campaigns";
import {
  type CampaignRequirement,
  campaignLineage,
  type ProgressFile,
} from "../../model";
import { campaignsPath } from "../../status";
import { campaignLock, canBypassLock } from "../../unlock";

/** Whether the campaign builder is on, which lets an author past a lock. */
export function useBuilderOn(): boolean {
  return useFeature("missions") && !isProfileHidden("campaign.builder");
}

/**
 * The requirements still keeping this campaign shut for this player, or null
 * when it opens. An author with the builder on opens their own campaigns
 * regardless, see {@link canBypassLock}.
 */
export function useCampaignLock(
  loaded: LoadedCampaign | undefined,
  campaigns: readonly LoadedCampaign[],
  progress: ProgressFile,
): CampaignRequirement[] | null {
  const builderOn = useBuilderOn();
  if (!loaded || canBypassLock(loaded, builderOn)) return null;
  return campaignLock(loaded.campaign, campaigns, progress);
}

/**
 * Shown in place of a locked campaign's page or briefing, so a link from Home
 * or a bookmark cannot open it. Names each campaign still to finish, by its
 * current title when it is installed and its stored title when it is not.
 */
export function CampaignLockNotice({
  unmet,
  campaigns,
}: {
  unmet: readonly CampaignRequirement[];
  campaigns: readonly LoadedCampaign[];
}) {
  const { id } = useParams();
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
      <Lock className="size-6 text-muted-foreground" aria-hidden />
      <p className="text-sm">
        <Trans>Finish these campaigns to unlock this one:</Trans>
      </p>
      <ul className="flex flex-col gap-1 text-sm font-medium">
        {unmet.map((req) => {
          const installed = campaigns.find(
            (l) => campaignLineage(l.campaign) === req.id,
          );
          return (
            <li key={req.id}>
              {installed ? (
                installed.campaign.title
              ) : (
                <>
                  {req.title || req.id}{" "}
                  <span className="font-normal text-muted-foreground">
                    <Trans>(not installed)</Trans>
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <Link
        to={campaignsPath(id)}
        className="text-sm text-primary-ink hover:underline"
      >
        <Trans>Back to Campaigns</Trans>
      </Link>
    </div>
  );
}
