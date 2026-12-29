import { type ComponentProps, Fragment, type ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** One option, as `OptionSelect` renders it. */
type Option = {
  value: string;
  label: string;
  description?: string;
  /** Optional description shown in a tooltip beside the option, for a list
   * whose own lines stay short. */
  tooltip?: string;
  /** Optional leading glyph (e.g. a faction emblem). Rendered inside the item's
   * `ItemText`, so Radix mirrors it into the trigger's selected value too. */
  icon?: ReactNode;
  /**
   * Optional picture of what the option is (e.g. a base layout's plan), shown
   * to the left of the label in the dropdown only.
   *
   * Outside `ItemText`, unlike {@link icon}, so it is not mirrored into the
   * trigger: a thumbnail is what an author reads a list by, and the trigger has
   * room for a word rather than a drawing.
   */
  preview?: ReactNode;
  /** Optional badge pinned to the item's right edge (e.g. an AI's difficulty),
   * dropdown only. */
  trailing?: ReactNode;
  /**
   * Optional short dimmed text pinned to the right (e.g. a language code).
   * Shown in the dropdown and, for the selected option, in the trigger. Outside
   * `ItemText`, so Radix does not copy it into the trigger's value and
   * typeahead ignores it.
   */
  hint?: string;
  /** Offered but not pickable, for an option the document cannot use yet.
   * Shown greyed rather than left out, so the list says what exists. */
  disabled?: boolean;
  /**
   * The band this option sits under in the dropdown (e.g. "Units"), shown as a
   * `SelectLabel` a screen reader announces before the option's own name.
   * Options are grouped in first-appearance order of this value, so callers
   * that leave every option's `group` unset get today's flat list with no
   * `SelectGroup` wrapper at all: this is additive, not a new required field
   * (issue #2273).
   */
  group?: string;
};

function renderOption(o: Option) {
  const item = (
    <SelectItem
      key={o.value}
      value={o.value}
      description={o.description}
      icon={o.preview}
      trailing={
        o.hint ? (
          <span className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{o.hint}</span>
            {o.trailing}
          </span>
        ) : (
          o.trailing
        )
      }
      disabled={o.disabled}
    >
      {o.icon ? (
        // `min-w-0` plus `truncate` so a label too wide for the trigger ends in
        // an ellipsis rather than being sliced through a letter. The icon is
        // mirrored into the trigger, where the space is tightest, and without
        // these the text is what the trigger's hidden overflow cuts.
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 items-center">{o.icon}</span>
          <span className="truncate">{o.label}</span>
        </span>
      ) : (
        o.label
      )}
    </SelectItem>
  );
  if (!o.tooltip) return item;
  return (
    <TooltipProvider key={o.value}>
      <Tooltip>
        <TooltipTrigger asChild>{item}</TooltipTrigger>
        <TooltipContent side="right">{o.tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** `options`, split into runs by `group` in first-appearance order. An option
 *  with no group sits in its own ungrouped run, rendered with no `SelectLabel`
 *  wrapper, so a caller that groups only some of its options still gets a
 *  sensible list rather than an unlabelled group. */
function groupRuns(
  options: Option[],
): { group: string | undefined; items: Option[] }[] {
  const runs: { group: string | undefined; items: Option[] }[] = [];
  for (const option of options) {
    const last = runs[runs.length - 1];
    if (last && last.group === option.group) {
      last.items.push(option);
    } else {
      runs.push({ group: option.group, items: [option] });
    }
  }
  return runs;
}

/**
 * Thin convenience wrapper over the shadcn `Select` (from the `@picoframe`
 * registry) for the common "pick one of a list of options" case, so pages don't
 * repeat the Trigger/Content/Item composition. Composes the registry primitive
 * rather than re-implementing it.
 */
export function OptionSelect({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  className,
  size,
  id,
  ariaLabel,
  ariaInvalid,
  describedBy,
  position,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  size?: "sm" | "default";
  /** The trigger's id, so a `<label htmlFor>` elsewhere can name it. */
  id?: string;
  ariaLabel?: string;
  /** Marks the trigger invalid, for a field a validator has flagged (issue
   *  #2287). */
  ariaInvalid?: boolean;
  /** The id of a message paragraph explaining why, `FieldProblem`'s. */
  describedBy?: string;
  /** "popper" opens the list beside the trigger, from its first option. The default lays the
   *  chosen option over the trigger, which can push the ones before it out of sight. */
  position?: ComponentProps<typeof SelectContent>["position"];
}) {
  const hint = options.find((o) => o.value === value)?.hint;
  // Radix takes an empty value to mean that nothing is picked, and shows the
  // placeholder even when an option has that value.
  const emptyLabel = options.find((o) => o.value === "")?.label;
  const grouped = options.some((o) => o.group !== undefined);

  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger
        id={id}
        size={size}
        className={cn("w-full", className)}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        aria-describedby={describedBy}
      >
        <SelectValue placeholder={emptyLabel ?? placeholder} />
        {hint ? (
          <span
            data-slot="select-hint"
            className="ms-auto text-xs text-muted-foreground"
          >
            {hint}
          </span>
        ) : null}
      </SelectTrigger>
      <SelectContent position={position}>
        {grouped
          ? groupRuns(options).map((run, index) =>
              run.group === undefined ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: an ungrouped run has no name of its own, and its place among the other runs is what makes it distinct
                <Fragment key={`ungrouped-${index}`}>
                  {run.items.map(renderOption)}
                </Fragment>
              ) : (
                <SelectGroup key={run.group}>
                  <SelectLabel>{run.group}</SelectLabel>
                  {run.items.map(renderOption)}
                </SelectGroup>
              ),
            )
          : options.map(renderOption)}
      </SelectContent>
    </Select>
  );
}
