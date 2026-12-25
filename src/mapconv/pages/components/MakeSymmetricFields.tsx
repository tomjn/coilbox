import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Loader2 } from "lucide-react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { MirrorKeep } from "../../bindings";
import { keepLabel } from "../../symmetryText";
import type { MakeSymmetric } from "../../useMakeSymmetric";
import { BarTip } from "./BarTip";

/** What Make symmetric asks in the Symmetry section (issue #6103). */
export function MakeSymmetricFields({
  make,
  disabled,
  whyNot,
}: {
  make: MakeSymmetric;
  disabled: boolean;
  /** Why this map cannot be made symmetric, for the button's tooltip. */
  whyNot?: string;
}) {
  const { t } = useLingui();
  if (make.sides.length === 0) return null;
  const button = (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled || !!whyNot || !make.ready || make.busy !== null}
      onClick={() => void make.show()}
    >
      {make.busy === "preview" && <Loader2 className="animate-spin" />}
      <Trans>Make symmetric</Trans>
    </Button>
  );
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <Field label={t`Side to keep`}>
        <OptionSelect
          ariaLabel={t`Side to keep`}
          value={make.keep}
          onValueChange={(v) => make.setKeep(v as MirrorKeep)}
          disabled={disabled}
          options={make.sides.map((side) => ({
            value: side,
            label: keepLabel(side),
          }))}
        />
      </Field>
      <Field label={t`Blend width (elmos)`}>
        <Input
          type="number"
          min={0}
          value={make.blend}
          disabled={disabled}
          onChange={(e) => make.setBlend(e.target.value)}
        />
      </Field>
      {whyNot ? <BarTip tip={whyNot}>{button}</BarTip> : button}
      {make.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {make.error}
        </p>
      )}
    </div>
  );
}
