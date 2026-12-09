import { useLingui } from "@lingui/react/macro";
import { OptionSelect } from "@/components/OptionSelect";
import { QUARTER_TURN } from "@/lib/scenarioEditing/heading";
import type { Facing } from "../../model";
import { rememberActorHeading } from "./actorFacing";

/**
 * The picker for which way several selected actors face (issue #5750). One
 * actor has the heading field instead, which takes any angle (issue #5845).
 *
 * `null` is actors facing different ways, or one turned to an angle that is not
 * a facing, which shows as mixed until one facing is picked for all of them. A
 * facing picked here is also the one the next actor placed gets.
 */
export function FacingSelect({
  value,
  onChange,
  className,
  ariaLabel,
}: {
  value: Facing | null;
  onChange: (facing: Facing) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const { t } = useLingui();
  // The engine's four facings, in the order it numbers them.
  const facings = [
    { value: "0", label: t`Faces south` },
    { value: "1", label: t`Faces east` },
    { value: "2", label: t`Faces north` },
    { value: "3", label: t`Faces west` },
  ];
  return (
    <OptionSelect
      size="sm"
      value={value === null ? "" : String(value)}
      placeholder={t`Mixed facings`}
      onValueChange={(next) => {
        const facing = (Number(next) % 4) as Facing;
        rememberActorHeading(facing * QUARTER_TURN);
        onChange(facing);
      }}
      options={facings}
      className={className}
      ariaLabel={ariaLabel}
    />
  );
}
