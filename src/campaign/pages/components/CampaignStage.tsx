import { plural } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { buttonVariants, cn } from "@picoframe/frame";
import { CircleCheck, Lock } from "lucide-react";
import type { Ref } from "react";
import { Link } from "react-router";
import { GameIcon } from "@/components/GameIcon";
import type { LoadedCampaign } from "../../campaigns";
import { campaignGame, campaignSourceBadge } from "../../listing";
import { shownMissions } from "../../release";
import { type CampaignStatus, missionsWon } from "../../status";
import { answersTo, canBypassLock } from "../../unlock";
import { useCampaignArt } from "../../useCampaignArt";
import { useBuilderOn } from "./CampaignLockNotice";
import { CampaignProgressBar } from "./CampaignProgressBar";
import { PlaythroughsButton } from "./PlaythroughsDrawer";
import { StageBackdrop } from "./StageBackdrop";

const BUTTON_CLASS = "h-11 px-6 text-base";

/**
 * The selected campaign. Its art is the page's backdrop, and its title, how far
 * the player has got and what they can do next sit over the art at the left.
 */
export function CampaignStage({
  loaded,
  status,
  campaigns,
  onSelect,
  ref,
}: {
  loaded: LoadedCampaign;
  status: CampaignStatus;
  campaigns: readonly LoadedCampaign[];
  onSelect: (campaignId: string) => void;
  /** The text and buttons, which the page looks in for the first button. */
  ref: Ref<HTMLElement>;
}) {
  const { campaign } = loaded;
  const art = useCampaignArt(loaded, "stage");
  const { state } = status;
  const game = campaignGame(loaded);
  const badge = campaignSourceBadge(loaded);
  const builderOn = useBuilderOn();
  const count = status.total;
  // Whether the campaign's page has anything to list, hidden missions included
  // for an author.
  const listed =
    shownMissions(campaign, canBypassLock(loaded, builderOn)).length > 0;
  const completed = status.completed ?? 0;
  const page = `/campaign/${encodeURIComponent(campaign.id)}`;
  const missionTitle = "next" in state && state.next?.title;
  const playable =
    state.kind === "new" ||
    state.kind === "playing" ||
    state.kind === "finished";

  return (
    <>
      <StageBackdrop
        picture={{
          key: campaign.id,
          art,
          playback: campaign.backgroundPlayback,
          onError: art?.onError,
        }}
      />
      <section
        ref={ref}
        aria-label={campaign.title}
        className="relative flex max-w-lg flex-1 flex-col justify-end gap-4 px-6 py-4"
      >
        <div className="flex items-center gap-4">
          {game && <GameIcon name={game} size={52} />}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 text-balance font-display text-4xl font-semibold leading-tight [overflow-wrap:anywhere]">
              {campaign.title}
            </h2>
            {badge && (
              <span className="rounded bg-foreground/15 px-2 py-0.5 text-xs">
                {badge}
              </span>
            )}
          </div>
        </div>

        {playable && campaign.description && (
          <p className="line-clamp-4 max-w-md text-base leading-relaxed text-foreground/85">
            {campaign.description}
          </p>
        )}

        {state.kind === "new" && (
          <p className="text-sm text-foreground/85">
            {plural(count, { one: "# mission", other: "# missions" })}
          </p>
        )}
        {state.kind === "playing" && (
          <div className="flex max-w-sm flex-col gap-2 text-sm">
            {missionTitle && (
              <p>
                <Trans>Next: {missionTitle}</Trans>
              </p>
            )}
            <CampaignProgressBar
              campaign={campaign}
              completed={completed}
              total={count}
            />
            <p className="tabular-nums text-foreground/85">
              {missionsWon(completed, count)}
            </p>
          </div>
        )}
        {state.kind === "finished" && (
          <p className="flex items-center gap-2 text-sm">
            <CircleCheck className="size-5 text-emerald-400" aria-hidden />
            <span className="font-medium">
              <Trans>Complete</Trans>
            </span>
            <span className="tabular-nums text-foreground/85">
              {missionsWon(completed, count)}
            </span>
          </p>
        )}
        {state.kind === "draft" && (
          <p className="text-sm text-foreground/85">{state.reason}</p>
        )}
        {state.kind === "locked" && (
          <div className="flex flex-col gap-3 text-sm">
            <p className="flex items-center gap-2">
              <Lock className="size-4 shrink-0" aria-hidden />
              <Trans>Finish these campaigns to unlock this one:</Trans>
            </p>
            <ul className="flex flex-wrap gap-2">
              {state.unmet.map((req) => {
                const needed = campaigns.find((l) => answersTo(l, req.id));
                return (
                  <li key={req.id} className="flex min-w-0 items-center">
                    {needed ? (
                      <button
                        type="button"
                        onClick={() => onSelect(needed.campaign.id)}
                        className={cn(
                          buttonVariants({ variant: "secondary" }),
                          "h-auto min-h-9 whitespace-normal text-left",
                        )}
                      >
                        {needed.campaign.title}
                      </button>
                    ) : (
                      <span className="rounded-md border border-foreground/25 px-4 py-2 font-medium">
                        {req.title || req.id}{" "}
                        <span className="font-normal text-foreground/75">
                          <Trans>(not installed)</Trans>
                        </span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Kept at its height when there is nothing to press, so the title does
            not jump as the selection moves along the shelf. */}
        <div className="flex min-h-11 flex-wrap gap-3">
          {(state.kind === "new" || state.kind === "playing") && state.next && (
            <Link
              to={`${page}/${encodeURIComponent(state.next.id)}`}
              className={cn(buttonVariants(), BUTTON_CLASS)}
            >
              {state.kind === "new" ? (
                <Trans>Start</Trans>
              ) : (
                <Trans>Continue</Trans>
              )}
            </Link>
          )}
          {state.kind !== "locked" && listed && (
            <Link
              to={page}
              className={cn(
                buttonVariants({ variant: "secondary" }),
                BUTTON_CLASS,
              )}
            >
              <Trans>All missions</Trans>
            </Link>
          )}
          {/* After the links, because Enter presses the first one here. */}
          {state.kind !== "locked" && listed && (
            <PlaythroughsButton
              key={campaign.id}
              campaign={campaign}
              variant="secondary"
              className={BUTTON_CLASS}
            />
          )}
          {state.kind === "locked" && canBypassLock(loaded, builderOn) && (
            <Link
              to={page}
              className={cn(
                buttonVariants({ variant: "outline" }),
                BUTTON_CLASS,
              )}
            >
              <Trans>Open anyway</Trans>
            </Link>
          )}
        </div>
      </section>
    </>
  );
}
