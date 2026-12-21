import { Trans } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { isLandSkin } from "../../model";
import { type MapShapeValue, offeredMapShape } from "./mapShapeOptions";
import {
  PlanetChoice,
  RadiusChoice,
  ShapeChoice,
  SizeChoice,
  StyleChoice,
  WorldChoice,
} from "./PictureFields";

/**
 * A generated map's style, planet, world, shape and size, or radius for real
 * stars, each chosen by picture (issue #6370). It offers what
 * {@link MapShapeFields} offers and passes back the same patches, so a choice
 * here makes the map the same choice from the list made. It holds no state.
 */
export function MapShapePictureFields({
  value,
  onChange,
  ceiling,
  styleStatus,
  realStarsHint,
  hideWorld,
}: {
  value: MapShapeValue;
  onChange: (patch: Partial<MapShapeValue>) => void;
  /** The unlocked level, which decides the sizes on offer. */
  ceiling: number;
  /** Drawn in place of the style choice while the styles are not known. */
  styleStatus?: ReactNode;
  /** Said under the radius. */
  realStarsHint?: ReactNode;
  /** For a caller that does not keep the flat map or globe choice. */
  hideWorld?: boolean;
}) {
  const { style, planet, world, layout, nodeCount, radiusLy } = offeredMapShape(
    value,
    ceiling,
  );
  const realStars = layout === "realstars";
  return (
    <>
      {styleStatus ? (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <Trans>Map style</Trans>
          </span>
          {styleStatus}
        </div>
      ) : (
        <StyleChoice value={style} onChange={(style) => onChange({ style })} />
      )}
      {isLandSkin(style) && (
        <PlanetChoice
          value={planet}
          onChange={(planet) => onChange({ planet })}
        />
      )}
      {isLandSkin(style) && !hideWorld && (
        <WorldChoice value={world} onChange={(world) => onChange({ world })} />
      )}
      <ShapeChoice
        style={style}
        planet={planet}
        value={layout}
        onChange={(layout) => onChange({ layout })}
      />
      {realStars ? (
        <div className="flex flex-col gap-1.5">
          <RadiusChoice
            value={radiusLy}
            onChange={(radiusLy) => onChange({ radiusLy })}
          />
          {realStarsHint && (
            <span className="text-xs text-muted-foreground">
              {realStarsHint}
            </span>
          )}
        </div>
      ) : (
        <SizeChoice
          style={style}
          ceiling={ceiling}
          value={nodeCount}
          onChange={(nodeCount) => onChange({ nodeCount })}
        />
      )}
    </>
  );
}
