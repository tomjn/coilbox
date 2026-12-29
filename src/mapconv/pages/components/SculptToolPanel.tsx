import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Loader2 } from "lucide-react";
import { CheckField } from "@/components/Field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SHAPES } from "../../brushShapes";
import { strokesOf } from "../../strokeHeights";
import {
  BrushShapeFields,
  BrushSizeFields,
  StrengthField,
} from "./BrushShapeFields";
import { MaterialList } from "./MaterialList";
import type { MapToolPanelProps } from "./mapTools";
import { useSculptTool } from "./sculptToolContext";
import { TOGGLE } from "./ToolButtons";
import { ToolField } from "./ToolField";

const WAYS = ["raise", "lower", "smooth", "level", "weather"] as const;

/** Weather the whole map at once (issue #7425), with a strength of its own. Keep and Cancel
 *  are in the action bar. */
function WeatherWholeMap() {
  const { t } = useLingui();
  const { weather, weatherOff, whyNot } = useSculptTool();
  const { asked, preview, strength, setStrength } = weather;
  const isWaiting = asked && !preview;
  return (
    <fieldset
      aria-label={t`Whole map`}
      className="space-y-2 rounded-md border border-border p-2"
    >
      <StrengthField strength={strength} setStrength={setStrength} />
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2"
        disabled={weatherOff || whyNot !== null || asked || weather.isHeld}
        onClick={weather.show}
      >
        {isWaiting && <Loader2 className="motion-safe:animate-spin" />}
        <Trans>Weather the whole map</Trans>
      </Button>
      {weather.busy && !isWaiting && (
        <p
          role="status"
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Loader2 size={12} className="motion-safe:animate-spin" />
          <Trans>Working out how the ground wears</Trans>
        </p>
      )}
      {weather.isHeld && (
        <p role="status" className="text-xs text-muted-foreground">
          <Trans>
            All the land is metal or terrain tiles, which do not wear.
          </Trans>
        </p>
      )}
      {weather.error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {weather.error}
        </p>
      )}
    </fieldset>
  );
}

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
    weather: t({ message: "Weather", context: "the ground" }),
  };
  return (
    <div className="space-y-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        // The names do not fit on one row in every language.
        className="w-full flex-wrap"
        aria-label={t`What the brush does`}
        value={tool.way}
        onValueChange={(value) => {
          const way = WAYS.find((one) => one === value);
          if (way) tool.setWay(way);
        }}
      >
        {WAYS.map((way) => (
          <ToggleGroupItem
            key={way}
            value={way}
            className={cn(TOGGLE, "min-w-fit px-2")}
          >
            {names[way]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <BrushShapeFields
        shapes={SHAPES}
        value={tool.shape}
        onChange={tool.setShape}
      />
      <BrushSizeFields {...tool} />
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
      {tool.way === "weather" && <WeatherWholeMap />}
      <CheckField
        label={t`Paint as well`}
        checked={tool.paint.on}
        onChange={tool.paint.setOn}
      />
      {tool.paint.on && (
        <MaterialList
          doc={doc}
          tool={tool.paint}
          chosen={tool.paint.material}
        />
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
