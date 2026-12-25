import { useLingui } from "@lingui/react/macro";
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
  disabled,
}: {
  tileLook: TileLook | undefined;
  /** How the map looks now. Not all water can have its floor painted. */
  look: MapAppearance;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  if (!hasSea(tileLook)) return null;
  return (
    <CheckField
      label={t`Paint the sea floor`}
      checked={!!tileLook?.seaFloor}
      onChange={onChange}
      disabled={disabled || !floorPaint(look)}
    />
  );
}
