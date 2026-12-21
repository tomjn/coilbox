import { cn } from "@picoframe/frame";
import type { HandmadeMapSummary } from "../../../../conquest/handmade/library";

/**
 * A game's hand-made maps as picture cards. A card is a button that says
 * whether it is pressed. A map that cannot be played in the chosen mode is shown
 * and cannot be chosen.
 */
export function MapPicker({
  legend,
  maps,
  value,
  onChoose,
  playable,
}: {
  legend: string;
  maps: readonly HandmadeMapSummary[];
  value: string | null;
  onChoose: (id: string) => void;
  playable: (map: HandmadeMapSummary) => boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2">
        {maps.map((map) => (
          <button
            key={map.id}
            type="button"
            aria-pressed={value === map.id}
            disabled={!playable(map)}
            onClick={() => onChoose(map.id)}
            className={cn(
              "relative flex aspect-[3/4] flex-col justify-end overflow-hidden rounded-lg bg-muted text-left ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
              value === map.id
                ? "ring-2 ring-foreground"
                : "ring-foreground/20 hover:ring-foreground/60",
            )}
          >
            {map.pictureUrl && (
              <img
                src={map.pictureUrl}
                alt=""
                className="absolute inset-0 size-full object-cover"
              />
            )}
            <span className="relative bg-linear-to-t from-background via-background/80 to-transparent p-2 pt-8 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
              {map.title}
            </span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
