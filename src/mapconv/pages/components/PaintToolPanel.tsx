import { useLingui } from "@lingui/react/macro";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PAINT_SHAPES } from "../../brushShapes";
import { BrushShapeFields, BrushSizeFields } from "./BrushShapeFields";
import { MaterialList } from "./MaterialList";
import type { MapToolPanelProps } from "./mapTools";
import { type PaintWay, usePaintTool } from "./paintToolContext";
import { ruleName } from "./ruleText";
import { TOGGLE } from "./ToolButtons";
import { isOnGround, KEPT_RULES } from "./usePaintToolState";

const WAYS: readonly PaintWay[] = [
  ...(["paint", "erase", "keepOff", "letIn"] as const),
  ...(["protect", "unprotect"] as const),
];
/** The Paint tool's panel (issue #7360): what the brush does, its shape, its size and its
 *  strength, and the material that it lays down or the rule that it keeps off. Protected ground
 *  is all or nothing, so that has no strength. */
export function PaintToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = usePaintTool();
  const ways: Record<PaintWay, string> = {
    paint: t({ message: "Paint", context: "the ground" }),
    erase: t({ message: "Erase", context: "the paint on the ground" }),
    keepOff: t`Keep a rule off`,
    letIn: t`Let it back in`,
    protect: t`Protect the ground`,
    unprotect: t`Stop protecting it`,
  };
  const onGround = isOnGround(tool.way);
  const onRule = tool.way === "keepOff" || tool.way === "letIn";
  return (
    <div className="space-y-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        className="grid w-full grid-cols-2"
        aria-label={t`What the brush does`}
        value={tool.way}
        onValueChange={(value) => {
          if (value) tool.setWay(value as PaintWay);
        }}
      >
        {WAYS.map((way) => (
          <ToggleGroupItem
            key={way}
            value={way}
            className={TOGGLE}
            disabled={
              (way === "keepOff" || way === "letIn") && tool.rules.length === 0
            }
          >
            {ways[way]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {onRule && (
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1}
          className="grid w-full grid-cols-2"
          aria-label={t`Rule`}
          value={tool.rule}
          onValueChange={(value) => {
            const rule = KEPT_RULES.find((name) => name === value);
            if (rule) tool.setRule(rule);
          }}
        >
          {KEPT_RULES.map((name) => (
            <ToggleGroupItem
              key={name}
              value={name}
              className={TOGGLE}
              disabled={!tool.rules.includes(name)}
            >
              {ruleName(name)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <BrushShapeFields
        shapes={PAINT_SHAPES}
        value={tool.shape}
        onChange={tool.setShape}
      />
      <BrushSizeFields {...tool} hasStrength={!onGround} />
      {tool.whyNot && (
        <p className="text-xs text-muted-foreground">{tool.whyNot}</p>
      )}
      {tool.error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {tool.error}
        </p>
      )}
      {!onRule && !onGround && (
        <MaterialList
          doc={doc}
          tool={tool}
          chosen={tool.way === "paint" ? tool.material : null}
        />
      )}
    </div>
  );
}
