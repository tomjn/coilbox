import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { AlertTriangle } from "lucide-react";
import { Field } from "@/components/Field";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** A side longer than this, in map size units, is warned about. */
const WARN_UNITS = 64;
/** Ground picture pixels in one map size unit. */
const UNIT_PIXELS = 512;

/** Whether a map side can be this many map size units. */
export function validSide(units: number): boolean {
  return Number.isInteger(units) && units >= 2 && units % 2 === 0;
}

export function SideField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  return (
    <Field label={label} hint={t`an even number of map size units`}>
      <Input
        type="number"
        min={2}
        step={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-invalid={!validSide(Number(value))}
      />
    </Field>
  );
}

/** Says what a very large map costs. It does not stop the author. */
export function SizeWarning({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  const { i18n } = useLingui();
  if (width <= WARN_UNITS && height <= WARN_UNITS) return null;
  const across = width * UNIT_PIXELS;
  const down = height * UNIT_PIXELS;
  // Uncompressed, three bytes a pixel.
  const gigabytes = i18n.number((across * down * 3) / 1e9, {
    maximumFractionDigits: 1,
  });
  const acrossText = i18n.number(across);
  const downText = i18n.number(down);
  return (
    <Alert className="p-2.5">
      <AlertTriangle size={14} />
      <AlertDescription className="text-xs">
        <p>
          <Trans>
            This map may run out of memory while it is compiled or played. Its
            ground picture is {acrossText} by {downText} pixels, which takes{" "}
            {gigabytes} GB of memory uncompressed.
          </Trans>
        </p>
      </AlertDescription>
    </Alert>
  );
}
