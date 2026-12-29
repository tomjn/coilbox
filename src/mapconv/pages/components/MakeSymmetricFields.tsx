import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Loader2 } from "lucide-react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { MirrorKeep } from "../../bindings";
import { keepLabel } from "../../symmetryText";
import type { MakeSymmetric } from "../../useMakeSymmetric";

/** What Make symmetric asks in the Symmetry section (issue #6103). */
export function MakeSymmetricFields({
  make,
  whyNot,
  disabled,
}: {
  make: MakeSymmetric;
  /** What the map lacks for it. */
  whyNot?: string;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const { slices } = make;
  if (slices === null && make.sides.length === 0) return null;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      {slices === null ? (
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
      ) : (
        <Field label={t`Slice to keep`}>
          <OptionSelect
            ariaLabel={t`Slice to keep`}
            value={String(make.slice)}
            onValueChange={(v) => make.setSlice(Number(v))}
            disabled={disabled}
            // As the numbers on the slices in the 3D view.
            options={Array.from({ length: slices }, (_, slice) => ({
              value: String(slice),
              label: String(slice + 1),
            }))}
          />
        </Field>
      )}
      <Field label={t`Blend width`} unit={t`elmos`}>
        <Input
          type="number"
          min={0}
          value={make.blend}
          disabled={disabled}
          onChange={(e) => make.setBlend(e.target.value)}
        />
      </Field>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || !make.ready || make.busy !== null}
        onClick={() => void make.show()}
      >
        {make.busy === "preview" && <Loader2 className="animate-spin" />}
        <Trans>Make symmetric</Trans>
      </Button>
      {make.keepsTiles && (
        <p className="text-sm text-muted-foreground">
          <Trans>Terrain tiles stay as they are.</Trans>
        </p>
      )}
      {whyNot && <p className="text-sm text-muted-foreground">{whyNot}</p>}
      {make.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {make.error}
        </p>
      )}
    </div>
  );
}
