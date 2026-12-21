import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { GameIcon } from "@/components/GameIcon";
import { gameLabel } from "../campaign/listing";

/** One chip of the switcher. `key` is what `onSelect` hands back. */
export interface GameChip {
  key: string;
  /** The game's name, or null for operations or campaigns that name none. */
  game: string | null;
  inProgress: boolean;
}

/** One chip per game, shown only when there is more than one to choose from. */
export function GameSwitcher({
  chips,
  selectedKey,
  onSelect,
}: {
  chips: readonly GameChip[];
  selectedKey: string | undefined;
  onSelect: (key: string) => void;
}) {
  const { t } = useLingui();
  if (chips.length < 2) return null;
  return (
    <fieldset
      aria-label={t`Games`}
      className="relative flex flex-wrap gap-2 py-4 pl-6 pr-16"
    >
      {chips.map((chip) => {
        const selected = chip.key === selectedKey;
        return (
          <button
            key={chip.key}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(chip.key)}
            className={cn(
              "flex h-11 items-center gap-2.5 rounded-lg border px-2 pr-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              selected
                ? "border-foreground bg-background/85"
                : "border-foreground/20 bg-background/65 text-foreground/85 hover:border-foreground/50 hover:text-foreground",
            )}
          >
            <GameIcon name={chip.game ?? ""} size={28} />
            {chip.game ? gameLabel(chip.game) : <Trans>Other</Trans>}
            {chip.inProgress && (
              <span className="size-2 rounded-full bg-emerald-400">
                <span className="sr-only">
                  <Trans>In progress</Trans>
                </span>
              </span>
            )}
          </button>
        );
      })}
    </fieldset>
  );
}
