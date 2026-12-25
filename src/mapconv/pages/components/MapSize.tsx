import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { Field } from "@/components/Field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  compileGigabytes,
  TOO_MANY_PIXELS,
  tooLargeToCompile,
} from "../../groundSize";

/** A side longer than this, in map size units, is warned about. */
const WARN_UNITS = 64;
/**
 * The most ground, in square map size units, that Metal Factions can load. Its
 * `map_terrain_type_override.lua` makes a table of 272 bytes for each square of
 * 8 elmos, 4096 to a unit, and the engine frees none of them until it is done.
 * The engine stops Lua at 1536 MiB, which leaves room for 1,417 units once the
 * 30 MB the game already holds is taken off. In v2.58 a map of 36 by 38 loads
 * and one of 38 by 38 does not.
 */
const METAL_FACTIONS_AREA = 1417;
/** Ground picture pixels in one map size unit. */
const UNIT_PIXELS = 512;

/** Whether a map side can be this many map size units. */
export function validSide(units: number): boolean {
  return Number.isInteger(units) && units >= 2 && units % 2 === 0;
}

/** Whether a map this many map size units a side is too large to compile. */
export function tooManyUnits(width: number, height: number): boolean {
  return tooLargeToCompile(width * UNIT_PIXELS, height * UNIT_PIXELS);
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

/** Whether {@link SizeWarning} gives the memory that the ground picture of a map this many
 *  map size units a side takes. */
export const warnsOfMemory = (width: number, height: number): boolean =>
  width > WARN_UNITS || height > WARN_UNITS;

/** Says what a large map costs, or that it cannot be compiled at all. */
export function SizeWarning({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  const { i18n } = useLingui();
  if (tooManyUnits(width, height)) {
    const most = i18n.number(TOO_MANY_PIXELS / UNIT_PIXELS ** 2);
    return (
      <Alert variant="destructive" className="p-2.5">
        <AlertCircle size={14} />
        <AlertDescription className="text-xs">
          <p>
            <Trans>
              This map is too large to compile. Its width times its height must
              be less than {most}.
            </Trans>
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  const large = warnsOfMemory(width, height);
  const metalFactions = width * height > METAL_FACTIONS_AREA;
  if (!large && !metalFactions) return null;
  const across = width * UNIT_PIXELS;
  const down = height * UNIT_PIXELS;
  const gigabytes = i18n.number(compileGigabytes(across, down), {
    maximumFractionDigits: 1,
  });
  const acrossText = i18n.number(across);
  const downText = i18n.number(down);
  return (
    <Alert className="p-2.5">
      <AlertTriangle size={14} />
      <AlertDescription className="text-xs">
        {large && (
          <p>
            <Trans>
              This map may run out of memory while it is compiled or played. Its
              ground picture is {acrossText} by {downText} pixels, which takes{" "}
              {gigabytes} GB of memory uncompressed.
            </Trans>
          </p>
        )}
        {metalFactions && (
          <p>
            <Trans>
              This map is too large for Metal Factions, which runs out of memory
              while loading it.
            </Trans>
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}
