import { Button } from "@picoframe/frame";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/** One layer the 3D view can show. */
export interface LayerSwitch {
  id: string;
  label: string;
  /** How many things the layer marks, shown beside its name. */
  count?: number;
  /** Why the layer has nothing to show. Set, the chip is off and says so. */
  unavailable?: string;
}

/**
 * A row of chips that turn the 3D view's layers on and off. The chips only
 * report a choice. The page draws each layer on the scene, as it does the start
 * markers, so nothing here knows about the view.
 *
 * A layer with nothing to show is off whatever was chosen, and its tooltip says
 * why. The chip stays focusable and reads as unavailable, so the reason is
 * reachable without a mouse, which a disabled button would not allow.
 */
export function LayerSwitches({
  layers,
  on,
  onToggle,
}: {
  layers: LayerSwitch[];
  /** The ids of the layers chosen on. */
  on: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
}) {
  return (
    <TooltipProvider>
      <div className="flex flex-wrap items-center gap-1.5">
        {layers.map((layer) => {
          const shown = !layer.unavailable && on.has(layer.id);
          const name =
            layer.count === undefined
              ? layer.label
              : `${layer.label} ${layer.count}`;
          const chip = (
            <Button
              size="sm"
              variant={shown ? "default" : "outline"}
              className={
                layer.unavailable
                  ? "bg-card opacity-60"
                  : shown
                    ? ""
                    : "bg-card"
              }
              aria-pressed={shown}
              aria-disabled={layer.unavailable ? true : undefined}
              onClick={() => {
                if (!layer.unavailable) onToggle(layer.id, !shown);
              }}
            >
              {name}
            </Button>
          );
          if (!layer.unavailable) return <span key={layer.id}>{chip}</span>;
          return (
            <Tooltip key={layer.id}>
              <TooltipTrigger asChild>{chip}</TooltipTrigger>
              <TooltipContent side="bottom">{layer.unavailable}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
