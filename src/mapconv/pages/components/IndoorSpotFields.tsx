import { useLingui } from "@lingui/react/macro";
import { RotateCw } from "lucide-react";
import { useId } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { type IndoorSpot, nextSide } from "../../indoorSpots";
import type { IndoorLook, SpotLook } from "../../mapDoc";
import { ToolButton } from "./ToolButtons";

/** For the look that coilbox picks, as a menu has to have a value. */
const AUTOMATIC = "automatic";

/**
 * What stands round the selected metal spot or vent in a room (issue #7518): its look, the turn of
 * its open side and the trunk to the wall. A spot outdoors has its mark on the ground in place of
 * this.
 */
export function IndoorSpotFields({
  spot,
  automatic,
  onChange,
}: {
  spot: IndoorSpot;
  /** What a metal spot looks like by its amount. Absent for a vent, which has one look. */
  automatic?: SpotLook;
  onChange: (indoor: IndoorLook) => void;
}) {
  const { t } = useLingui();
  const trunkId = useId();
  const { of, open, trunk, trunkFits } = spot;
  const own = of.indoor ?? {};
  const looks: Record<SpotLook, string> = {
    poor: t({ message: "Poor", context: "metal spot" }),
    normal: t({ message: "Normal", context: "metal spot" }),
    rich: t({ message: "Rich", context: "metal spot" }),
  };
  const choose = (value: string) => {
    const { look: _, ...rest } = own;
    const look = (["poor", "normal", "rich"] as const).find(
      (one) => one === value,
    );
    onChange(look ? { ...rest, look } : rest);
  };
  const label = t({ message: "Look", context: "metal spot" });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {automatic && (
        <div className="flex min-w-36 grow items-center gap-2">
          <span aria-hidden className="shrink-0 text-xs">
            {label}
          </span>
          <OptionSelect
            size="sm"
            className="h-7 min-w-0 text-xs"
            ariaLabel={label}
            value={own.look ?? AUTOMATIC}
            onValueChange={choose}
            options={[
              {
                value: AUTOMATIC,
                label: t`Automatic: ${looks[automatic]}`,
              },
              ...(["poor", "normal", "rich"] as const).map((value) => ({
                value,
                label: looks[value],
              })),
            ]}
          />
        </div>
      )}
      <ToolButton
        icon={RotateCw}
        label={t`Turn the open side`}
        plain
        onClick={() => onChange({ ...own, open: nextSide(open) })}
      />
      <div className="flex items-center gap-2">
        <Switch
          id={trunkId}
          checked={trunk}
          // One that fits no more can still be switched off.
          disabled={trunkFits === 0 && !trunk}
          onCheckedChange={(on) => {
            const { trunk: _, ...rest } = own;
            onChange(on ? { ...rest, trunk: true } : rest);
          }}
        />
        <Label
          htmlFor={trunkId}
          className="text-xs font-normal"
          title={
            trunkFits === 0
              ? t`There is no room for a cable between the spot and the wall behind it.`
              : undefined
          }
        >
          {t`Cable to the wall`}
        </Label>
      </div>
    </div>
  );
}
