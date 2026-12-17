import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Check, Lock } from "lucide-react";
import { type Ref, useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { useReduceMotion } from "../../../general/display";
import type { LoadedScenario } from "../../../scenario/storage";
import type { ScenarioWins } from "../../../scenario/wins";
import type { LoadedCampaign } from "../../campaigns";
import { type CampaignStatus, missionsWon } from "../../status";
import { useCampaignArt } from "../../useCampaignArt";
import { CampaignArtImage } from "./CampaignArtImage";
import { CampaignProgressBar } from "./CampaignProgressBar";
import { StandaloneCard } from "./StandaloneCard";

const CARD_CLASS = "aspect-[3/4] h-[clamp(10rem,28vh,17rem)] shrink-0";

/**
 * One game's campaigns as a row of portrait cards, and last a card for its
 * standalone scenarios when it has any. It scrolls sideways when they do not
 * fit, and keeps the selected card in view. Only the selected card is a tab
 * stop, because Left and Right move along the row.
 */
export function CampaignShelf({
  campaigns,
  scenarios,
  wins,
  selectedId,
  statusOf,
  onSelect,
  onSelectScenarios,
  ref,
}: {
  campaigns: readonly LoadedCampaign[];
  scenarios: readonly LoadedScenario[];
  wins: ScenarioWins;
  /** The selected campaign, or null when a scenario is selected. */
  selectedId: string | null;
  statusOf: (loaded: LoadedCampaign) => CampaignStatus;
  onSelect: (campaignId: string) => void;
  onSelectScenarios: () => void;
  ref: Ref<HTMLDivElement>;
}) {
  const { t } = useLingui();
  const reduceMotion = useReduceMotion();
  const list = useRef<HTMLUListElement>(null);
  const opened = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the selection is what moves the row. The effect reads the card it landed on from the page.
  useEffect(() => {
    const row = list.current;
    const card = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !card) return;
    row.scrollTo({
      left: card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2,
      behavior: opened.current && !reduceMotion ? "smooth" : "auto",
    });
    opened.current = true;
  }, [selectedId, reduceMotion]);

  return (
    <div ref={ref} className="relative">
      <ul
        ref={list}
        aria-label={t`Campaigns`}
        className="relative flex gap-4 overflow-x-auto px-6 pb-6 pt-2"
      >
        {campaigns.map((loaded) => (
          <li key={loaded.campaign.id} className={CARD_CLASS}>
            <CampaignShelfCard
              loaded={loaded}
              status={statusOf(loaded)}
              selected={loaded.campaign.id === selectedId}
              onSelect={() => onSelect(loaded.campaign.id)}
            />
          </li>
        ))}
        {scenarios.length > 0 && (
          <li className={CARD_CLASS}>
            <StandaloneCard
              scenarios={scenarios}
              wins={wins}
              selected={selectedId === null}
              onSelect={onSelectScenarios}
            />
          </li>
        )}
      </ul>
    </div>
  );
}

function CampaignShelfCard({
  loaded,
  status,
  selected,
  onSelect,
}: {
  loaded: LoadedCampaign;
  status: CampaignStatus;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  const { campaign } = loaded;
  const { completed, everFinished, state, total } = status;
  const art = useCampaignArt(loaded, "card");
  const locked = state.kind === "locked";
  const draft = state.kind === "draft";
  const name = [
    campaign.title,
    locked && t`Locked`,
    draft && t`Draft`,
    everFinished && t`Complete`,
    state.kind === "new" && !everFinished && t`Not started`,
    state.kind === "playing" && missionsWon(completed ?? 0, total),
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <button
      type="button"
      aria-label={name}
      aria-current={selected || undefined}
      tabIndex={selected ? 0 : -1}
      onClick={(e) => {
        // WebKit does not focus a button that is clicked, and Left and Right
        // carry on from the card that has focus.
        e.currentTarget.focus({ preventScroll: true });
        onSelect();
      }}
      className={cn(
        "group relative flex size-full flex-col justify-end overflow-hidden rounded-lg bg-muted text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
        selected
          ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
          : "ring-1 ring-foreground/20 hover:ring-foreground/60",
      )}
    >
      {art ? (
        <CampaignArtImage
          art={art}
          onError={art.onError}
          className={cn(
            locked && "brightness-50 grayscale",
            draft && "opacity-45",
          )}
        />
      ) : (
        <span
          data-testid="card-art-loading"
          className="absolute inset-0 animate-pulse bg-foreground/10 motion-reduce:animate-none"
        />
      )}
      {locked && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-background/80">
            <Lock className="size-5" aria-hidden />
          </span>
        </span>
      )}
      {draft && (
        <Badge
          variant="outline"
          className="absolute left-2 top-2 bg-background/80"
        >
          <Trans>Draft</Trans>
        </Badge>
      )}
      {everFinished && (
        <span className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-emerald-400 text-black">
          <Check className="size-4" strokeWidth={3} aria-hidden />
        </span>
      )}
      <span className="relative flex flex-col gap-2 bg-linear-to-t from-background via-background/80 to-transparent p-3 pt-10">
        <span
          className={cn(
            "line-clamp-3 text-sm font-semibold leading-snug [overflow-wrap:anywhere]",
            locked && "text-foreground/75",
          )}
        >
          {campaign.title}
        </span>
        {completed !== undefined && (
          <CampaignProgressBar
            campaign={campaign}
            completed={completed}
            total={total}
          />
        )}
      </span>
    </button>
  );
}
