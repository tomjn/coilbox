import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { MOST_PAINTED } from "../../groundPaint";
import type { MapDoc } from "../../mapDoc";
import { materialName } from "../../materialText";
import { allMaterials, useMaterialThumbs } from "./materialThumbs";
import type { PaintToolState } from "./paintToolContext";
import { ListRow } from "./ToolButtons";

/** Says that the ground can have no other material than those that are offered. */
export const FullOfMaterials = () => (
  <p className="text-xs text-muted-foreground">
    <Trans>
      The ground is painted with {MOST_PAINTED} materials, which is the most it
      can have.
    </Trans>
  </p>
);

/** The materials that a brush can lay down (issue #7360). */
export function MaterialList({
  doc,
  tool,
  chosen,
}: {
  doc: MapDoc;
  tool: Pick<PaintToolState, "only" | "pictures" | "setMaterial">;
  /** The id of the one that the brush has, or null while it lays none down. */
  chosen: string | null;
}) {
  const { t } = useLingui();
  const { thumb, error } = useMaterialThumbs(tool.pictures);
  const materials = allMaterials(doc).filter(
    ({ id }) => tool.only?.includes(id) ?? true,
  );
  return (
    <>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      {tool.only && <FullOfMaterials />}
      <ul
        aria-label={t`Materials`}
        className={cn("space-y-0.5", chosen === null && "opacity-60")}
      >
        {materials.map((material) => (
          <li key={material.id}>
            <ListRow
              on={material.id === chosen}
              className="h-8 gap-2 px-1"
              onClick={() => tool.setMaterial(material.id)}
            >
              {thumb(material)}
              <span className="truncate">{materialName(material)}</span>
            </ListRow>
          </li>
        ))}
      </ul>
    </>
  );
}
