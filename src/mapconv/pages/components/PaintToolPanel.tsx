import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PAINT_SHAPES } from "../../brushShapes";
import { MOST_PAINTED } from "../../groundPaint";
import { materialName } from "../../materialText";
import { BrushShapeFields, BrushSizeFields } from "./BrushShapeFields";
import type { MapToolPanelProps } from "./mapTools";
import { allMaterials, useMaterialThumbs } from "./materialThumbs";
import { usePaintTool } from "./paintToolContext";
import { ListRow, TOGGLE } from "./ToolButtons";

/** The Paint tool's panel (issue #7360): whether the brush paints or erases, its shape, its
 *  size and its strength, and the material that it lays down. */
export function PaintToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = usePaintTool();
  const { thumb, error } = useMaterialThumbs(tool.pictures);
  const materials = allMaterials(doc).filter(
    ({ id }) => tool.only?.includes(id) ?? true,
  );
  const ways = {
    paint: t({ message: "Paint", context: "the ground" }),
    erase: t({ message: "Erase", context: "the paint on the ground" }),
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
        value={tool.erases ? "erase" : "paint"}
        onValueChange={(value) => {
          if (value) tool.setErases(value === "erase");
        }}
      >
        {(["paint", "erase"] as const).map((way) => (
          <ToggleGroupItem key={way} value={way} className={TOGGLE}>
            {ways[way]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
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
      {tool.only && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            The ground is painted with {MOST_PAINTED} materials, which is the
            most it can have.
          </Trans>
        </p>
      )}
      <ul
        aria-label={t`Materials`}
        className={cn("space-y-0.5", tool.erases && "opacity-60")}
      >
        {materials.map((material) => (
          <li key={material.id}>
            <ListRow
              on={!tool.erases && material.id === tool.material}
              className="h-8 gap-2 px-1"
              onClick={() => tool.setMaterial(material.id)}
            >
              {thumb(material)}
              <span className="truncate">{materialName(material)}</span>
            </ListRow>
          </li>
        ))}
      </ul>
    </div>
  );
}
