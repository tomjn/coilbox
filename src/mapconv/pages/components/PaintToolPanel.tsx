import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PAINT_SHAPES } from "../../brushShapes";
import { MOST_PAINTED } from "../../groundPaint";
import { RULES } from "../../mapDoc";
import { materialName } from "../../materialText";
import { BrushShapeFields, BrushSizeFields } from "./BrushShapeFields";
import type { MapToolPanelProps } from "./mapTools";
import { allMaterials, useMaterialThumbs } from "./materialThumbs";
import { type PaintWay, usePaintTool } from "./paintToolContext";
import { ruleName } from "./ruleText";
import { ListRow, TOGGLE } from "./ToolButtons";

/** The Paint tool's panel (issue #7360): what the brush does, its shape, its size and its
 *  strength, and the material that it lays down or the rule that it keeps off. */
export function PaintToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = usePaintTool();
  const { thumb, error } = useMaterialThumbs(tool.pictures);
  const materials = allMaterials(doc).filter(
    ({ id }) => tool.only?.includes(id) ?? true,
  );
  const ways: Record<PaintWay, string> = {
    paint: t({ message: "Paint", context: "the ground" }),
    erase: t({ message: "Erase", context: "the paint on the ground" }),
    keepOff: t`Keep a rule off`,
    letIn: t`Let it back in`,
  };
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
        {(["paint", "erase", "keepOff", "letIn"] as const).map((way) => (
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
          className="w-full"
          aria-label={t`Rule`}
          value={tool.rule}
          onValueChange={(value) => {
            const rule = RULES.find((name) => name === value);
            if (rule) tool.setRule(rule);
          }}
        >
          {RULES.map((name) => (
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
      <BrushSizeFields {...tool} />
      {tool.whyNot && (
        <p className="text-xs text-muted-foreground">{tool.whyNot}</p>
      )}
      {(tool.error ?? error) && (
        <p role="alert" className="break-words text-xs text-destructive">
          {tool.error ?? error}
        </p>
      )}
      {!onRule && tool.only && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            The ground is painted with {MOST_PAINTED} materials, which is the
            most it can have.
          </Trans>
        </p>
      )}
      {!onRule && (
        <ul
          aria-label={t`Materials`}
          className={cn("space-y-0.5", tool.way === "erase" && "opacity-60")}
        >
          {materials.map((material) => (
            <li key={material.id}>
              <ListRow
                on={tool.way === "paint" && material.id === tool.material}
                className="h-8 gap-2 px-1"
                onClick={() => tool.setMaterial(material.id)}
              >
                {thumb(material)}
                <span className="truncate">{materialName(material)}</span>
              </ListRow>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
