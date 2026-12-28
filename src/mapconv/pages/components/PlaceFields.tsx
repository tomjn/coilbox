import { useLingui } from "@lingui/react/macro";
import type { MapPoint } from "../../mapDoc";
import { ToolField } from "./ToolField";

/** A number as the tool panels show it, to two decimal places. */
export const round = (n: number) => String(Math.round(n * 100) / 100);

/** The X and Z fields of a placed thing. `onMove` is given the new place, and
 *  only when a field's number is not the one it has. */
export function PlaceFields({
  at,
  onMove,
  disabled,
}: {
  at: MapPoint;
  onMove: (to: MapPoint) => void;
  /** For a map whose size is not known. */
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const commit = (axis: "x" | "z") => (n: number) => {
    if (n !== at[axis]) onMove({ x: at.x, z: at.z, [axis]: n });
  };
  return (
    <>
      <ToolField
        label={t`X`}
        value={round(at.x)}
        onCommit={commit("x")}
        disabled={disabled}
      />
      <ToolField
        label={t`Z`}
        value={round(at.z)}
        onCommit={commit("z")}
        disabled={disabled}
      />
    </>
  );
}
