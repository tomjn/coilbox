import { Trans, useLingui } from "@lingui/react/macro";
import { CheckField } from "@/components/Field";
import type { MapAppearance } from "../../bindings";
import type { TileLook } from "../../mapDoc";
import { floorPaint, hasSea } from "../../seaFloor";

/** Whether the sea floor is painted in the colour of the look's sea. It is there while the
 *  map has a look with one. */
export function SeaFloorSwitch({
  tileLook,
  look,
  onChange,
  heightsMissing,
  disabled,
}: {
  tileLook: TileLook | undefined;
  /** How the map looks now. Not all water can have its floor painted. */
  look: MapAppearance;
  onChange: (on: boolean) => void;
  /** The map lacks a heightmap or one of its heights, so nothing is painted. */
  heightsMissing: boolean;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  if (!hasSea(tileLook)) return null;
  return (
    <div className="space-y-1">
      <CheckField
        label={t`Paint the sea floor`}
        checked={!!tileLook?.seaFloor}
        onChange={onChange}
        disabled={disabled || !floorPaint(look)}
      />
      {heightsMissing && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Needs a heightmap, a Min height and a Max height, under Terrain.
          </Trans>
        </p>
      )}
    </div>
  );
}
