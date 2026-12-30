/**
 * The inventory's category menu (#4538): "All categories", then the entries the
 * tab offers, a colourway with its colour chip. The chosen entry's chip shows in
 * the closed menu too, because the chip is part of the entry's text.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type { ColourwayColours } from "../../colourwayColours";
import { EVERY_CATEGORY, type MenuGroup } from "../../inventoryCategory";
import { ColourwayChip } from "./ColourwayChip";

export function CategoryMenu({
  groups,
  value,
  onValueChange,
  colours,
  disabled,
  className,
}: {
  groups: MenuGroup[];
  value: string;
  onValueChange: (value: string) => void;
  colours: ColourwayColours;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useLingui();
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger
        size="sm"
        className={cn("w-fit min-w-44 shrink-0", className)}
        aria-label={t`Category`}
      >
        {/* As wide as "All categories" is in this language, whatever is chosen,
            so nothing beside the menu moves when that changes. */}
        <span className="grid min-w-0 flex-1 text-start">
          {/* A block, because text straight in a flex box gets no ellipsis. */}
          <span className="w-0 min-w-full *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate [&_[data-slot=select-value]>span]:me-2 [&_[data-slot=select-value]>span]:align-[-1px]">
            <SelectValue />
          </span>
          <span
            aria-hidden
            data-label={t`All categories`}
            className="invisible flex h-0 gap-2 before:content-[attr(data-label)]"
          >
            <ColourwayChip colours={colours} />
          </span>
        </span>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={EVERY_CATEGORY}>
          <ColourwayChip colours={colours} />
          <Trans>All categories</Trans>
        </SelectItem>
        {groups.map((group) => (
          <SelectGroup key={group.label ?? "entries"}>
            {group.label ? <SelectLabel>{group.label}</SelectLabel> : null}
            {group.entries.map((entry) => (
              <SelectItem key={entry.value} value={entry.value}>
                {entry.colourway ? (
                  <ColourwayChip
                    colourway={entry.colourway}
                    colours={colours}
                  />
                ) : null}
                {entry.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
