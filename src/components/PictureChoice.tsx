import { Check, Lock } from "lucide-react";
import { type ReactNode, useId } from "react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** One choice of a {@link PictureChoice}. */
export interface PictureOption<V extends string> {
  value: V;
  /** The name a screen reader reads, and the words under the picture. */
  label: string;
  /** Drawn above the label. Decoration, so it is hidden from a screen reader. */
  picture?: ReactNode;
  /** Said under the label, and read after it. */
  description?: string;
  /** Shown, and marked with a lock, but cannot be chosen. */
  disabled?: boolean;
  /** Words only a screen reader needs, such as a size's number of locations. */
  hidden?: string;
  /** Two columns wide, for a label too long for one. */
  wide?: boolean;
}

/**
 * A choice made by picture: a radio group whose items are tiles. The group is
 * named by `legend`, so a screen reader hears what is being chosen, the arrow
 * keys move between the tiles and the chosen one has a check mark as well as a
 * border. Each tile is at least 24 by 24 CSS pixels (WCAG 2.2, SC 2.5.8).
 *
 * `compact` drops the picture's height so a row of words can use it for steps.
 */
export function PictureChoice<V extends string>({
  legend,
  aside,
  value,
  onValueChange,
  options,
  columns,
  compact,
  quietLegend,
  hideLegend,
  disabled,
}: {
  legend: string;
  /** Said beside the legend, such as the chosen planet's name. */
  aside?: string;
  value: V;
  onValueChange: (value: V) => void;
  options: readonly PictureOption<V>[];
  /** The most columns. Four become two where the names do not fit in four.
   *  Without it the tiles wrap at their own width. */
  columns?: 2 | 4;
  /** A row of words, with each description said under the row. */
  compact?: boolean;
  /** The smaller, grey legend the warpath's other fields have. */
  quietLegend?: boolean;
  /** Leaves the legend to a screen reader, under a heading that says the same. */
  hideLegend?: boolean;
  /** Nothing can be chosen for now. No tile gets a lock. */
  disabled?: boolean;
}) {
  const id = useId();
  const noteId = (v: string) => `${id}-note-${v}`;
  // A name such as "Kriegsschauplatz" needs a wider tile than most do.
  const longWord = options.some((o) =>
    o.label.split(/\s/).some((word) => word.length > 11),
  );
  return (
    <div className="@container flex flex-col gap-1.5 text-sm">
      <div
        className={cn(
          "flex items-baseline justify-between gap-2",
          hideLegend && "sr-only",
        )}
      >
        <span
          id={id}
          className={cn(
            "font-medium",
            quietLegend && "text-xs text-muted-foreground",
          )}
        >
          {legend}
        </span>
        {aside && (
          <span className="text-xs text-muted-foreground">{aside}</span>
        )}
      </div>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        disabled={disabled}
        onValueChange={(v) => onValueChange(v as V)}
        className={cn(
          // WebKit keeps an auto row at the old height of a wide tile when the
          // width changes, so its second line hung out below.
          "auto-rows-min gap-2",
          columns === undefined &&
            (compact
              ? "flex flex-wrap"
              : "grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))]"),
          columns && "grid-cols-2",
          columns === 4 &&
            (longWord ? "@[28rem]:grid-cols-4" : "@[22.5rem]:grid-cols-4"),
        )}
      >
        {options.map((o) => (
          <PictureTile
            key={o.value}
            option={o}
            compact={compact}
            noteId={noteId(o.value)}
          />
        ))}
      </RadioGroup>
      {compact &&
        options.map(
          (o) =>
            o.description && (
              <span
                key={o.value}
                id={noteId(o.value)}
                className="text-xs text-muted-foreground"
              >
                {o.label}: {o.description}
              </span>
            ),
        )}
    </div>
  );
}

function PictureTile<V extends string>({
  option,
  compact,
  noteId,
}: {
  option: PictureOption<V>;
  compact?: boolean;
  noteId: string;
}) {
  const { picture, label, description, disabled, hidden, wide } = option;
  const itemId = useId();
  return (
    <label
      htmlFor={itemId}
      className={cn(
        "group relative flex min-h-8 min-w-8 cursor-pointer flex-col items-center gap-1 rounded-md border border-border/60 bg-background/50 px-0.5 py-1.5 text-center text-xs hover:border-foreground/50",
        compact && "flex-row justify-center px-2.5 py-1",
        wide && "col-span-2",
        // The chosen tile, and the one the keyboard is on.
        "has-[[data-state=checked]]:border-foreground has-[[data-state=checked]]:bg-background/85 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
        "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:disabled]:hover:border-border/60",
      )}
    >
      {/* Covers the tile, so a click anywhere on it chooses it. The tile draws
          the focus ring and the check, so this is not seen. */}
      <RadioGroupItem
        id={itemId}
        value={option.value}
        disabled={disabled}
        // A compact tile's note is under the row. Another tile's own note is
        // in its label, so it is already in its name.
        aria-describedby={description && compact ? noteId : undefined}
        className="absolute inset-0 aspect-auto size-full rounded-md border-0 opacity-0 shadow-none disabled:opacity-0"
      />
      {picture && (
        <span aria-hidden className="flex items-center justify-center">
          {picture}
        </span>
      )}
      {/* A badge on the corner. The check is the second mark of the chosen
          tile, after the border, and the lock is what a locked one has. */}
      {disabled ? (
        <Lock
          aria-hidden
          className="absolute -right-1 -top-1 size-4 rounded-full bg-muted p-0.5 text-muted-foreground"
        />
      ) : (
        <Check
          aria-hidden
          className="absolute -right-1 -top-1 hidden size-4 rounded-full bg-foreground p-0.5 text-background group-has-[[data-state=checked]]:block"
        />
      )}
      <span
        className={cn(
          "max-w-full font-medium leading-tight [overflow-wrap:anywhere]",
          compact && "capitalize",
        )}
      >
        {label}
      </span>
      {hidden && <span className="sr-only"> {hidden}</span>}
      {description && !compact && (
        <span id={noteId} className="text-[11px] text-muted-foreground">
          {description}
        </span>
      )}
    </label>
  );
}
