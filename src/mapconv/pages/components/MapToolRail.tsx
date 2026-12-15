import { Button } from "@picoframe/frame";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { HistoryControls } from "@/placement/SurfaceBars";
import type { MapTool } from "./mapTools";

/**
 * The Compile page's tools as a rail down the left of the map, with undo and
 * redo above them. Built as the scenario editor's mode rail is: opaque buttons,
 * and the name and what each does in its tooltip.
 */
export function MapToolRail({
  tools,
  toolId,
  onToolChange,
  history,
}: {
  tools: MapTool[];
  toolId: string;
  onToolChange: (id: string) => void;
  history: {
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
  };
}) {
  return (
    <TooltipProvider>
      <div className="flex flex-col gap-2">
        <HistoryControls {...history} vertical />
        <ButtonGroup orientation="vertical">
          {tools.map((tool) => {
            const on = tool.id === toolId;
            return (
              <Tooltip key={tool.id}>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant={on ? "default" : "outline"}
                    className={on ? undefined : "bg-card"}
                    onClick={() => onToolChange(tool.id)}
                    // The tooltip is out of a screen reader's reach.
                    aria-label={tool.label}
                    aria-pressed={on}
                  >
                    <tool.icon className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-56">
                  <p className="font-medium">{tool.label}</p>
                  <p className="opacity-80">{tool.what}</p>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </ButtonGroup>
      </div>
    </TooltipProvider>
  );
}
