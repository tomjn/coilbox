import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { strokesOf } from "../../strokeHeights";
import { BrushShapeFields } from "./BrushShapeFields";
import type { MapToolPanelProps } from "./mapTools";
import { useSculptTool } from "./sculptToolContext";
import { ToolField } from "./ToolField";

/** The chosen one looks like that of a list. */
const WAY = cn(
  "h-7 flex-1 text-xs data-[state=on]:border-primary",
  "data-[state=on]:bg-accent data-[state=on]:text-foreground",
);

const WAYS = ["raise", "lower", "smooth", "level"] as const;

/** The Sculpt tool's panel (issue #7354): what the brush does, its shape, its size and
 *  its strength. */
export function SculptToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = useSculptTool();
  const none = strokesOf(doc) === undefined;
  const names = {
    raise: t({ message: "Raise", context: "the ground" }),
    lower: t({ message: "Lower", context: "the ground" }),
    smooth: t({ message: "Smooth", context: "the ground" }),
    level: t({ message: "Level", context: "the ground" }),
  };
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
        onValueChange={(value) => {
          const way = WAYS.find((one) => one === value);
          if (way) tool.setWay(way);
        }}
      >
        {WAYS.map((way) => (
          <ToggleGroupItem key={way} value={way} className={WAY}>
            {names[way]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <BrushShapeFields value={tool.shape} onChange={tool.setShape} />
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
      {tool.way === "level" && (
        <div className="flex">
          <ToolField
            label={t`Height`}
            unit={t`elmos`}
            value={tool.levelHeight === null ? "" : String(tool.levelHeight)}
            onCommit={tool.setLevelHeight}
            onEmpty={() => tool.setLevelHeight(null)}
          />
        </div>
      )}
      {tool.reached && (
        <p role="status" className="text-xs text-muted-foreground">
          {tool.reached === "max" ? (
            <Trans>
              The stroke stopped at Max height, which is set under Terrain.
            </Trans>
          ) : tool.flat ? (
            <Trans>
              The stroke stopped at Min height, which is set under Terrain. With
              no heightmap, Lower only works on ground that was raised.
            </Trans>
          ) : (
            <Trans>
              The stroke stopped at Min height, which is set under Terrain.
            </Trans>
          )}
        </p>
      )}
      {tool.covered && (
        <p role="status" className="text-xs text-muted-foreground">
          {tool.covered === "ramp" ? (
            <Trans>
              Part of the stroke is under a ramp, which keeps its own heights.
            </Trans>
          ) : (
            <Trans>
              Part of the stroke is under a path, which lies over it.
            </Trans>
          )}
        </p>
      )}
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
