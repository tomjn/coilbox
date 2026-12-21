import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Milestone, Orbit, Rocket } from "lucide-react";
import { useNavigate } from "react-router";
import { useFeature } from "../../../general/features";
import { isProfileHidden } from "../../../profile/hidden";

/**
 * Game detail's cross-mode launch row (issue #372): "Start a conquest",
 * "Start a warpath run" and "New campaign" each navigate to that mode's setup
 * with this game preselected via a one-shot `?game=` query param (see
 * `useGamePresetParam`). Each action is hidden when the distribution profile
 * hides that mode's own nav item, matching the sidebar. Campaign creation is
 * also behind the mission builders toggle, like the Campaign builder nav item itself.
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
  const toOperations = (mode: "conquest" | "warpath") =>
    navigate(`/operations?game=${encodeURIComponent(gameName)}&mode=${mode}`);

  return (
    <div className="flex flex-wrap gap-2">
      {showConquest && (
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => toOperations("conquest")}
        >
          <Orbit className="size-4" /> <Trans>Start a conquest</Trans>
        </Button>
      )}
      {showWarpath && (
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => toOperations("warpath")}
        >
          <Rocket className="size-4" /> <Trans>Start a warpath run</Trans>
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
