import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { isMapWorld } from "../../generateChoices";
import { locationNounKey, MAP_STYLE_OPTIONS } from "../../mapStyle";
import { isLandSkin, type MapSkin } from "../../model";
import { isPlanetId } from "../../planets";
import { sizeOptions } from "../../unlocks";
import {
  layoutOptionsFor,
  type MapShapeValue,
  offeredMapShape,
  RADIUS_OPTIONS,
  WORLD_OPTIONS,
} from "./mapShapeOptions";
import { PLANET_OPTIONS } from "./planetOptions";

/**
 * A generated map's style, planet, world, shape and size, or radius for real
 * stars.
 * It holds no state. `onChange` is given only the field that was changed, so
 * a choice the style does not offer now is still there if the style goes back.
 */
export function MapShapeFields({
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
  /** Drawn in place of the style select while the styles are not known. */
  styleStatus?: ReactNode;
  /** Said under the radius field. */
  realStarsHint?: ReactNode;
  /** For a caller that does not keep the flat map or globe choice. */
  hideWorld?: boolean;
}) {
  const { t } = useLingui();
  const { style, planet, world, layout, nodeCount, radiusLy } = offeredMapShape(
    value,
    ceiling,
  );
  const realStars = layout === "realstars";
  return (
    <>
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          <Trans>Map style</Trans>
        </span>
        {styleStatus ?? (
          <OptionSelect
            value={style}
            onValueChange={(style) => onChange({ style: style as MapSkin })}
            options={MAP_STYLE_OPTIONS}
          />
        )}
      </div>
      {isLandSkin(style) && (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <Trans>Planet</Trans>
          </span>
          <OptionSelect
            value={planet ?? "random"}
            onValueChange={(planet) =>
              onChange({
                planet: isPlanetId(planet) ? planet : undefined,
              })
            }
            options={PLANET_OPTIONS}
          />
        </div>
      )}
      {isLandSkin(style) && !hideWorld && (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <Trans>World</Trans>
          </span>
          <OptionSelect
            value={world}
            onValueChange={(world) => {
              if (isMapWorld(world)) onChange({ world });
            }}
            options={WORLD_OPTIONS}
          />
        </div>
      )}
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          <Trans>Shape</Trans>
        </span>
        <OptionSelect
          value={layout}
          onValueChange={(layout) => onChange({ layout })}
          options={layoutOptionsFor(style, planet)}
        />
      </div>
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          {realStars ? t`Radius from Sol` : t`Map size`}
        </span>
        {realStars ? (
          <OptionSelect
            value={String(radiusLy)}
            onValueChange={(radius) => onChange({ radiusLy: Number(radius) })}
            options={RADIUS_OPTIONS}
          />
        ) : (
          <OptionSelect
            value={String(nodeCount)}
            onValueChange={(size) => onChange({ nodeCount: Number(size) })}
            options={sizeOptions(ceiling, locationNounKey(style))}
          />
        )}
        {realStars && realStarsHint && (
          <span className="text-xs text-muted-foreground">{realStarsHint}</span>
        )}
      </div>
    </>
  );
}
