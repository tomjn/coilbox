import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { MapOutline } from "../../../hub/assets/MapPicture";
import { isReady } from "../../../scenario/release";
import type { LoadedScenario } from "../../../scenario/storage";
import { useMapArt } from "../../../scenario/useMapArt";
import type { ScenarioWins } from "../../../scenario/wins";
import { CampaignArtImage } from "./CampaignArtImage";

/** Where each map of the pile lies, the front one first. */
const PILE = [
  "z-10",
  "-translate-x-[20%] translate-y-[6%] -rotate-12",
  "translate-x-[20%] translate-y-[6%] rotate-12",
];

/**
 * The shelf's last card, which stands for a game's standalone scenarios. It is
 * drawn as a pile of their maps, so it does not read as one more campaign.
 */
export function StandaloneCard({
  scenarios,
  wins,
  selected,
  onSelect,
}: {
  scenarios: readonly LoadedScenario[];
  wins: ScenarioWins;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useLingui();
  // An unreleased one can never be won.
  const released = scenarios.filter((l) => isReady(l.scenario));
  const total = released.length;
  const won = released.filter((l) => wins[l.scenario.id]).length;
  const count = total > 0 && t`${won} of ${total} won`;

  return (
    <button
      type="button"
      aria-label={[t`Standalone scenarios`, count].filter(Boolean).join(", ")}
      aria-current={selected || undefined}
      tabIndex={selected ? 0 : -1}
      onClick={(e) => {
        // WebKit does not focus a button that is clicked, and Left and Right
        // carry on from the card that has focus.
        e.currentTarget.focus({ preventScroll: true });
        onSelect();
      }}
      className={cn(
        "relative flex size-full flex-col justify-end overflow-hidden rounded-lg bg-muted text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
        selected
          ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
          : "ring-1 ring-foreground/20 hover:ring-foreground/60",
      )}
    >
      <span
        aria-hidden
        className="absolute left-1/2 top-[8%] aspect-square w-3/5 -translate-x-1/2"
      >
        {scenarios.slice(0, PILE.length).map(({ scenario }, i) => (
          <span
            key={scenario.id}
            data-testid="pile-map"
            className={cn(
              "absolute inset-0 overflow-hidden rounded-sm border-2 border-foreground/80 bg-background",
              PILE[i],
            )}
          >
            <PileMap mapName={scenario.setup.mapName} />
          </span>
        ))}
      </span>
      <span className="relative flex flex-col gap-1 p-3">
        <span className="text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
          <Trans>Standalone scenarios</Trans>
        </span>
        {count && (
          <span className="text-xs tabular-nums text-foreground/85">
            {count}
          </span>
        )}
      </span>
    </button>
  );
}

function PileMap({ mapName }: { mapName: string }) {
  const { art, missingMap, onError } = useMapArt(mapName);
  if (art) return <CampaignArtImage art={art} onError={onError} />;
  if (missingMap) {
    return <MapOutline picture={missingMap} className="size-full p-1" />;
  }
  return (
    <span className="absolute inset-0 animate-pulse bg-foreground/10 motion-reduce:animate-none" />
  );
}
