import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Compass, Milestone } from "lucide-react";
import { useNavigate } from "react-router";
import { useFeature } from "../../../general/features";
import { isProfileHidden } from "../../../profile/hidden";

/**
 * Game detail's cross-mode launch row (issue #372): "Start an operation" opens
 * the New operation page and "New campaign" the campaign builder, each with this
 * game preselected through a `?game=` query param. Start an operation is hidden
 * when the distribution profile hides both Conquest and Warpath, matching the
 * Operations page. Campaign creation is also behind the mission builders toggle,
 * like the Campaign builder nav item itself.
 */
export function StartModeActions({ gameName }: { gameName: string }) {
  const navigate = useNavigate();
  const missions = useFeature("missions");

  const showConquest = !isProfileHidden("conquest.list");
  const showWarpath = !isProfileHidden("runlite.list");
  const showCampaign = missions && !isProfileHidden("campaign.builder");

  if (!showConquest && !showWarpath && !showCampaign) return null;

  const withGame = (path: string) =>
    `${path}?game=${encodeURIComponent(gameName)}`;

  return (
    <div className="flex flex-wrap gap-2">
      {(showConquest || showWarpath) && (
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => navigate(withGame("/operations/new"))}
        >
          <Compass className="size-4" /> <Trans>Start an operation</Trans>
        </Button>
      )}
      {showCampaign && (
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => navigate(withGame("/campaign-builder"))}
        >
          <Milestone className="size-4" /> <Trans>New campaign</Trans>
        </Button>
      )}
    </div>
  );
}
