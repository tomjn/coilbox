/**
 * The colourways a part or a shape comes in, with the one it has marked. A row
 * of buttons for a few, and a menu for more than fit a side panel.
 */

import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";

import { ButtonGroup } from "@/components/ui/button-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useColourwayColours } from "../../colourwayColours";
import { colourwayLabel, type LoadedPack } from "../../pack";
import { ColourwayChip } from "./ColourwayChip";

/** As many as the first library has, which is what a side panel has room for. */
const MOST_BUTTONS = 3;

export function ColourwaySwitch({
  pack,
  colourways,
  current,
  onPick,
  fill = false,
}: {
  pack: LoadedPack;
  colourways: string[];
  current?: string;
  /** Not called for the one that is marked already. */
  onPick: (colourway: string, index: number) => void;
  /** Take the width of the panel. */
  fill?: boolean;
}) {
  const { t } = useLingui();
  const colours = useColourwayColours(pack);
  if (colourways.length > MOST_BUTTONS) {
    return (
      <Select
        value={current}
        onValueChange={(next) => onPick(next, colourways.indexOf(next))}
      >
        <SelectTrigger
          size="sm"
          className="mt-1 w-full"
          aria-label={t`Colourway`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {colourways.map((colourway) => (
            <SelectItem key={colourway} value={colourway}>
              <ColourwayChip colourway={colourway} colours={colours} />
              {colourwayLabel(pack, colourway)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <ButtonGroup
      className={fill ? "mt-1 flex w-full" : undefined}
      aria-label={t`Colourway`}
    >
      {colourways.map((colourway, index) => (
        <Button
          key={colourway}
          size="sm"
          variant={colourway === current ? "default" : "outline"}
          className={cn("h-7 px-2.5 text-xs", fill && "flex-1")}
          aria-pressed={colourway === current}
          onClick={() => {
            if (colourway !== current) onPick(colourway, index);
          }}
        >
          <ColourwayChip colourway={colourway} colours={colours} />
          {colourwayLabel(pack, colourway)}
        </Button>
      ))}
    </ButtonGroup>
  );
}
