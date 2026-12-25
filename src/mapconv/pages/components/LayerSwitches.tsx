import { Button } from "@picoframe/frame";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatCompact, formatNumber } from "@/lib/format";
import { useClientSize } from "@/lib/useClientSize";

/** One layer the 3D view can show. */
export interface LayerSwitch {
  id: string;
  label: string;
  icon: LucideIcon;
  /** How many things the layer marks, shown beside its name. */
  count?: number;
  /** Why the layer has nothing to show. Set, the chip is off and says so. */
  unavailable?: string;
  /** Something to say about the layer while it is on offer, shown in its
   *  tooltip. */
  note?: ReactNode;
  /** A list of choices that belongs to the layer, opened beside its chip. */
  menu?: LayerMenu;
}

interface LayerMenu {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}

/** What stands after the last layer. */
export interface RowEnd {
  /** Changes when the text does, so that the row is measured again. */
  key: string;
  /** Its text is wrapped in {@link EndText}. */
  draw: (textHidden: boolean) => ReactNode;
}

/** How much of the row is written out. The picker's text goes before the names
 *  of the layers. */
type Form = "full" | "middle" | "compact";

/** The text of what ends the row, which is still read out when it is hidden. */
export function EndText({
  hidden,
  children,
}: {
  hidden: boolean;
  children: ReactNode;
}) {
  // The space before the text is inside it, so it goes when the text does.
  return (
    <span
      data-row-end-text
      className={hidden ? "sr-only" : "flex min-w-0 ps-1.5"}
    >
      {children}
    </span>
  );
}

/**
 * The longest form that fits. The widths are of the row with everything written
 * out, so the answer is the same whatever form is on screen.
 */
export function rowForm(
  room: number,
  widths: { row: number; endText: number } | null,
): Form {
  // No room is a row that has not been measured.
  if (room === 0 || !widths) return "full";
  // Under, not equal, because the browser rounds the room to a whole pixel.
  if (Math.ceil(widths.row) < room) return "full";
  if (widths.endText > 0 && Math.ceil(widths.row - widths.endText) < room)
    return "middle";
  return "compact";
}

/**
 * A row of chips that turn the 3D view's layers on and off. The chips only
 * report a choice. The page draws each layer on the scene, as it does the start
 * markers, so nothing here knows about the view.
 *
 * The row keeps to one line. With no room for the names it shows the icons
 * alone, and the names move to the tooltips.
 *
 * A layer with nothing to show is off whatever was chosen, and its tooltip says
 * why. The chip stays focusable and reads as unavailable, so the reason is
 * reachable without a mouse, which a disabled button would not allow.
 */
export function LayerSwitches({
  layers,
  on,
  onToggle,
  end,
}: {
  layers: LayerSwitch[];
  /** The ids of the layers chosen on. */
  on: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  end?: RowEnd;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const room = useClientSize(outer, true).width;
  const isShown = (layer: LayerSwitch) =>
    !layer.unavailable && on.has(layer.id);
  // A chip that is on has no border, so it is narrower.
  const key = JSON.stringify([
    layers.map((l) => [l.label, l.count, !!l.menu, isShown(l)]),
    end?.key,
  ]);
  const [measured, setMeasured] = useState<{
    key: string;
    row: number;
    endText: number;
  } | null>(null);
  const widths = measured?.key === key ? measured : null;
  // With the widths unknown the row is written out in full, measured, and drawn
  // again in the form that fits, all before the browser paints.
  useLayoutEffect(() => {
    if (widths || !row.current) return;
    const text = row.current.querySelector("[data-row-end-text]");
    setMeasured({
      key,
      row: row.current.getBoundingClientRect().width,
      endText: text?.getBoundingClientRect().width ?? 0,
    });
  }, [widths, key]);
  const form = rowForm(room, widths);

  return (
    <TooltipProvider>
      <div ref={outer} className="min-w-0 flex-1">
        {/* The padding is for the focus ring, which scrolling would cut. */}
        <div className="relative -m-1 overflow-x-auto p-1">
          <div ref={row} className="flex w-max items-center gap-1.5">
            {layers.map((layer) => (
              <Layer
                key={layer.id}
                layer={layer}
                shown={isShown(layer)}
                compact={form === "compact"}
                onToggle={onToggle}
              />
            ))}
            {end?.draw(form !== "full")}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

function Layer({
  layer,
  shown,
  compact,
  onToggle,
}: {
  layer: LayerSwitch;
  shown: boolean;
  compact: boolean;
  onToggle: (id: string, on: boolean) => void;
}) {
  const { count, menu } = layer;
  const chip = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="sm"
          variant={shown ? "default" : "outline"}
          className={
            layer.unavailable ? "bg-card opacity-60" : shown ? "" : "bg-card"
          }
          aria-pressed={shown}
          aria-disabled={layer.unavailable ? true : undefined}
          onClick={() => {
            if (!layer.unavailable) onToggle(layer.id, !shown);
          }}
        >
          <layer.icon />
          <span className={compact ? "sr-only" : undefined}>
            {count === undefined ? layer.label : `${layer.label} ${count}`}
          </span>
          {compact && count !== undefined && (
            <span aria-hidden="true">{formatCompact(count)}</span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-sm">
        {(compact || !(layer.unavailable ?? layer.note)) && (
          <p className="font-medium">
            {count === undefined
              ? layer.label
              : `${layer.label} ${formatNumber(count)}`}
          </p>
        )}
        {layer.unavailable ?? layer.note}
      </TooltipContent>
    </Tooltip>
  );
  if (!menu) return chip;
  return (
    <ButtonGroup>
      {chip}
      <Select value={menu.value} onValueChange={menu.onChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <SelectTrigger
              size="sm"
              className="bg-card px-1.5"
              aria-label={menu.label}
            >
              <span className="sr-only">
                <SelectValue />
              </span>
            </SelectTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-sm">
            <p className="font-medium">{menu.label}</p>
            {menu.value}
          </TooltipContent>
        </Tooltip>
        <SelectContent position="popper" align="start">
          {menu.options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ButtonGroup>
  );
}
