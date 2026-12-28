/**
 * The scale, up direction and placing of a model picked off disk (#7283), and
 * how big they make it.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { useState } from "react";

import { CheckField, Field } from "@/components/Field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatNumber } from "@/lib/format";

import { type ImportTransform, SCALE_SHORTCUTS } from "../../importTransform";
import { footprintSteps } from "../../unitDef";

export function ImportOptions({
  value,
  onChange,
  size,
}: {
  value: ImportTransform;
  onChange: (value: ImportTransform) => void;
  /** Width, height and length in elmos, or null while it is not known. */
  size: [number, number, number] | null;
}) {
  const { t } = useLingui();
  // What is in the field, which is not a scale until it reads as one.
  const [typed, setTyped] = useState(String(value.scale));
  const shortcuts = [
    { label: t`Metres`, scale: SCALE_SHORTCUTS.metres },
    { label: t`Centimetres`, scale: SCALE_SHORTCUTS.centimetres },
    { label: t`Millimetres`, scale: SCALE_SHORTCUTS.millimetres },
    { label: t`Inches`, scale: SCALE_SHORTCUTS.inches },
  ];

  const [width, height, length] = (size ?? [0, 0, 0]).map((side) =>
    formatNumber(side, { maximumFractionDigits: 2 }),
  );
  const across = size ? footprintSteps(size[0]) : 0;
  const along = size ? footprintSteps(size[2]) : 0;

  return (
    <section className="flex flex-col gap-3 border-t border-border/60 pt-4">
      <div className="flex flex-col gap-1.5">
        <Field label={t`Scale`}>
          <Input
            type="number"
            min={0}
            step="any"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              const scale = Number(event.target.value);
              if (Number.isFinite(scale) && scale > 0) {
                onChange({ ...value, scale });
              }
            }}
            onBlur={() => setTyped(String(value.scale))}
          />
        </Field>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label={t`Scale`}
          value={String(value.scale)}
          onValueChange={(next) => {
            if (!next) return;
            setTyped(next);
            onChange({ ...value, scale: Number(next) });
          }}
        >
          {shortcuts.map((shortcut) => (
            <ToggleGroupItem
              key={shortcut.scale}
              value={String(shortcut.scale)}
            >
              {shortcut.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          <Trans>Up in the file</Trans>
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label={t`Up in the file`}
          value={value.up}
          onValueChange={(up) => {
            if (up === "y" || up === "z") onChange({ ...value, up });
          }}
        >
          <ToggleGroupItem value="y">Y</ToggleGroupItem>
          <ToggleGroupItem value="z">Z</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <CheckField
        label={t`Sit on the ground and centre`}
        checked={value.ground}
        onChange={(ground) => onChange({ ...value, ground })}
      />

      {size ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted-foreground">
            <Trans>Width, height, length</Trans>
          </dt>
          <dd>
            <Trans>
              {width} × {height} × {length} elmos
            </Trans>
          </dd>
          <dt className="text-muted-foreground">
            <Trans>Footprint</Trans>
          </dt>
          <dd>
            <Trans>
              {across} × {along} squares
            </Trans>
          </dd>
        </dl>
      ) : null}
    </section>
  );
}
