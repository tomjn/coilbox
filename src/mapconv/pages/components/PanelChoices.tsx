/** The rows of choices in the panel of the Rooms tool. */

import { cn } from "@picoframe/frame";
import type { LucideIcon } from "lucide-react";
import { OptionSelect } from "@/components/OptionSelect";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { BarTip } from "./BarTip";
import { TOGGLE } from "./ToolButtons";

export interface Choice {
  value: string;
  label: string;
  /** What it does, in its tooltip. */
  tip?: string;
  icon?: LucideIcon;
  /** The colour that it has on the map. */
  colour?: string;
}

/** One of a few, in a row with its name before it. */
export function Choices({
  label,
  hideLabel,
  value,
  choices,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  /** Empty where it is none of them. */
  value: string;
  choices: readonly Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      {!hideLabel && (
        <span aria-hidden className="w-12 shrink-0 text-xs">
          {label}
        </span>
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        // The names do not fit on one row in every language.
        className="min-w-0 flex-1 flex-wrap"
        aria-label={label}
        value={value}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        {choices.map(({ value, label, tip, icon: Icon, colour }) => {
          const item = (
            <ToggleGroupItem
              value={value}
              className={cn(TOGGLE, "w-full min-w-fit gap-1 px-1.5")}
              aria-description={tip}
            >
              {Icon && <Icon className="size-3.5" />}
              {colour && (
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-sm border border-border"
                  style={{ background: colour }}
                />
              )}
              {label}
            </ToggleGroupItem>
          );
          return (
            <span key={value} className="flex min-w-fit flex-1">
              {tip ? <BarTip tip={tip}>{item}</BarTip> : item}
            </span>
          );
        })}
      </ToggleGroup>
    </div>
  );
}

/** One of a list, with its name before it. */
export function Menu<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex min-w-36 grow items-center gap-2">
      <span aria-hidden className="shrink-0 text-xs">
        {label}
      </span>
      <OptionSelect
        size="sm"
        className="h-7 min-w-0 text-xs"
        ariaLabel={label}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        options={options}
      />
    </div>
  );
}
