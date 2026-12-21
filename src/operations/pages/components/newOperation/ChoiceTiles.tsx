import { cn } from "@picoframe/frame";
import type { LucideIcon } from "lucide-react";

/** One large tile of a choice. */
export interface Tile<K extends string> {
  key: K;
  icon: LucideIcon;
  title: string;
  /** One line under the title. */
  line?: string;
  /** False when the tile is shown but cannot be chosen. */
  disabled?: boolean;
}

/**
 * A choice made with large tiles, as buttons that say which is pressed. It is a
 * fieldset with a legend, so a screen reader hears what is being chosen.
 */
export function ChoiceTiles<K extends string>({
  legend,
  tiles,
  value,
  onChoose,
}: {
  legend: string;
  tiles: readonly Tile<K>[];
  value: K | null;
  onChoose: (key: K) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
        {tiles.map(({ key, icon: Icon, title, line, disabled }) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            disabled={disabled}
            onClick={() => onChoose(key)}
            className={cn(
              "flex min-h-24 flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
              value === key
                ? "border-foreground bg-background/85"
                : "border-foreground/20 bg-background/50 hover:border-foreground/50",
            )}
          >
            <Icon className="size-5" aria-hidden />
            <span className="text-sm font-semibold">{title}</span>
            {line && <span className="text-xs text-foreground/80">{line}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
