import { useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import type { CampaignMission } from "../../model";
import type { LaunchStage } from "../../run";
import { PhaseCard } from "./PhaseCard";

/**
 * Takes the briefing's place from Start until the launch ends: the mission's
 * title and one line saying how far the launch has got. Start is disabled as
 * this mounts, and the webview moves focus to the page body when a focused
 * control is disabled, so the panel takes focus itself.
 */
export function LaunchingPanel({
  mission,
  stage,
  running,
}: {
  mission: CampaignMission;
  /** Undefined when a game is running that this page did not launch. */
  stage: LaunchStage | undefined;
  running: boolean;
}) {
  const { t } = useLingui();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);

  const line =
    stage === "preparing"
      ? t`Preparing the mission`
      : stage === "finishing"
        ? t`Saving the result`
        : running
          ? t`Game running`
          : t`Starting the game`;

  return (
    <PhaseCard>
      <div
        ref={ref}
        tabIndex={-1}
        className="flex flex-col gap-2 outline-none"
        data-testid="launching-panel"
      >
        <h1 className="text-2xl font-semibold">{mission.title}</h1>
        <p role="status" className="flex items-center gap-2 text-sm">
          <Loader2
            className="size-4 animate-spin text-muted-foreground"
            aria-hidden
          />
          {line}
        </p>
      </div>
    </PhaseCard>
  );
}
