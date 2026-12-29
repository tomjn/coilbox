import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { strokesOf } from "../../strokeHeights";
import type { MapToolPanelProps } from "./mapTools";
import { useSculptTool } from "./sculptToolContext";
import { ToolField } from "./ToolField";

/** The chosen one looks like that of a list. */
const WAY = cn(
  "h-7 flex-1 text-xs data-[state=on]:border-primary",
  "data-[state=on]:bg-accent data-[state=on]:text-foreground",
);

/** The Sculpt tool's panel (issue #7354): what the brush does, its size and its strength. */
export function SculptToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = useSculptTool();
  const none = strokesOf(doc) === undefined;
  return (
    <div className="space-y-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        className="w-full"
        aria-label={t`What the brush does`}
        value={tool.way}
        onValueChange={(way) => {
          if (way === "raise" || way === "lower") tool.setWay(way);
        }}
      >
        <ToggleGroupItem value="raise" className={WAY}>
          <Trans context="the ground">Raise</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value="lower" className={WAY}>
          <Trans context="the ground">Lower</Trans>
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="flex items-center gap-2">
        <Slider
          thumbLabel={t`Radius`}
          className="min-w-0 flex-1 py-1"
          min={8}
          max={1000}
          step={8}
          value={[tool.radius]}
          onValueChange={([radius]) => tool.setRadius(radius)}
        />
        <div className="flex w-36">
          <ToolField
            label={t`Radius`}
            unit={t`elmos`}
            value={String(Math.round(tool.radius * 100) / 100)}
            onCommit={tool.setRadius}
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Slider
          thumbLabel={t`Strength`}
          className="min-w-0 flex-1 py-1"
          min={1}
          max={100}
          step={1}
          value={[tool.strength]}
          onValueChange={([strength]) => tool.setStrength(strength)}
        />
        <div className="flex w-36">
          <ToolField
            label={t`Strength`}
            value={String(tool.strength)}
            onCommit={tool.setStrength}
          />
        </div>
      </div>
      {tool.whyNot && (
        <p className="text-xs text-muted-foreground">{tool.whyNot}</p>
      )}
      {tool.error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {tool.error}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className={cn("h-7 px-2", none && "opacity-60")}
        // One that is disabled would lose the focus as it is pressed.
        aria-disabled={none || undefined}
        onClick={() => {
          if (!none) tool.clear();
        }}
      >
        <Trans>Clear sculpting</Trans>
      </Button>
    </div>
  );
}
