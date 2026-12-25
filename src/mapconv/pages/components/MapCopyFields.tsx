import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { ExtensionWay } from "../../bindings";
import { type ExtendNotes, MOST_TEAMS } from "../../extendPlaced";
import { EXTENSION_WAYS, extendedSymmetry } from "../../extendSides";
import { compileGigabytes } from "../../groundSize";
import { type Side, UNIT } from "../../resizeSides";
import type { Symmetry } from "../../symmetry";
import { keepLabel, symmetryLabel } from "../../symmetryText";
import { type CopyChoice, gapOf, type MapExtend } from "../../useMapExtend";
import { Notice } from "./MapSizeNotice";

/** What the page has worked out about the copy that is chosen. */
export interface CopyNotes extends ExtendNotes {
  /** How many teams would have a start position. */
  teams: number;
}

/** What the new ground is: level, or a copy of the map. */
export function NewGroundField({
  extend,
  disabled,
}: {
  extend: MapExtend;
  disabled: boolean;
}) {
  const { t } = useLingui();
  return (
    <Field label={t`New ground`}>
      <OptionSelect
        value={extend.on ? "copy" : "level"}
        onValueChange={(value) => extend.setOn(value === "copy")}
        options={[
          { value: "level", label: t`Level ground` },
          { value: "copy", label: t`Copy of the map` },
        ]}
        disabled={disabled}
      />
    </Field>
  );
}

/** The copy in one of the two directions: where it goes, how it lies and how far from the
 *  map. */
function CopyFields<S extends Side>({
  legend,
  sides,
  value,
  onChange,
  disabled,
}: {
  legend: string;
  sides: readonly S[];
  value: CopyChoice<S>;
  onChange: (next: CopyChoice<S>) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const ways: Record<ExtensionWay, string> = {
    mirrored: t`Mirrored`,
    turned: t`Half turn`,
    repeated: t`Repeated as it is`,
  };
  const reads = gapOf(value.gap) !== null;
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="grid grid-cols-2 items-start gap-3">
        <Field label={t`Side`}>
          <OptionSelect
            value={value.side ?? "none"}
            onValueChange={(next) =>
              onChange({
                ...value,
                side: sides.find((side) => side === next) ?? null,
              })
            }
            options={[
              { value: "none", label: t`No copy` },
              ...sides.map((side) => ({ value: side, label: keepLabel(side) })),
            ]}
            disabled={disabled}
          />
        </Field>
        {value.side && (
          <Field label={t`How the copy lies`}>
            <OptionSelect
              value={value.way}
              onValueChange={(next) =>
                onChange({ ...value, way: next as ExtensionWay })
              }
              options={EXTENSION_WAYS.map((way) => ({
                value: way,
                label: ways[way],
              }))}
              disabled={disabled}
            />
          </Field>
        )}
      </div>
      {value.side && (
        <Field label={t`Gap`} hint={t`map size units`}>
          <Input
            type="number"
            min={0}
            step={2}
            placeholder="0"
            value={value.gap}
            onChange={(e) => onChange({ ...value, gap: e.target.value })}
            disabled={disabled}
            aria-invalid={!reads}
          />
        </Field>
      )}
      {value.side && !reads && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The gap must be 0 or an even number of units.</Trans>
        </p>
      )}
    </fieldset>
  );
}

/** Which copies of the map go beside it (issue #6675). */
export function MapCopyFields({
  extend,
  symmetry,
  disabled,
}: {
  extend: MapExtend;
  /** The symmetry that the map has now. */
  symmetry: Symmetry;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const { across, down, extension } = extend;
  const next = extension && extendedSymmetry(extension);
  const was = symmetryLabel(symmetry);
  const is = next && symmetryLabel(next);
  return (
    <>
      <CopyFields
        legend={t`West or east`}
        sides={["west", "east"]}
        value={across}
        onChange={extend.setAcross}
        disabled={disabled}
      />
      <CopyFields
        legend={t`North or south`}
        sides={["north", "south"]}
        value={down}
        onChange={extend.setDown}
        disabled={disabled}
      />
      {is && next !== symmetry && (
        <p className="text-sm">
          {next === "none" ? (
            <Trans>
              The new map is not symmetric. Apply changes Symmetry from {was} to
              None.
            </Trans>
          ) : (
            <Trans>Apply sets Symmetry to {is}.</Trans>
          )}
        </p>
      )}
    </>
  );
}

/**
 * The square map size units from which the memory is given. At 60 by 60 units Compile and
 * coilbox held 7.1 GiB between them, which is nearly all that a computer with 8 GiB has.
 */
const NEAR_LIMIT = 3600;

/** What Compile takes for the ground picture of a map this many map size units a side. Four
 *  parts take four times what the map does now. Compile holds more beside the picture: 4.7 GB
 *  in all at 60 by 60 units, where the picture is 3.8. */
export function CopyMemory({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  const { i18n } = useLingui();
  if (width * height < NEAR_LIMIT) return null;
  const gigabytes = i18n.number(compileGigabytes(width * UNIT, height * UNIT), {
    maximumSignificantDigits: 2,
  });
  return (
    <p className="text-xs text-muted-foreground">
      <Trans>
        Compiling the new map takes at least {gigabytes} GB of memory.
      </Trans>
    </p>
  );
}

/** What may not be as the author expects on the copy. Only too many teams stop Apply. */
export function CopyNotices({ notes }: { notes: CopyNotes }) {
  const { over, unread, wrongLight, teams } = notes;
  const reaching = [
    over.tiles > 0 &&
      plural(over.tiles, {
        one: "# terrain tile reaches over the edge and also lies on another part of the new map.",
        other:
          "# terrain tiles reach over the edge and also lie on other parts of the new map.",
      }),
    over.patches > 0 &&
      plural(over.patches, {
        one: "# patch reaches over the edge and also lies on another part of the new map.",
        other:
          "# patches reach over the edge and also lie on other parts of the new map.",
      }),
  ].filter((text) => text !== false);
  return (
    <>
      {teams > MOST_TEAMS && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>
            The map would have {teams} start positions. The engine reads no more
            than {MOST_TEAMS}.
          </Trans>
        </p>
      )}
      {reaching.length > 0 && (
        <Notice>
          {reaching.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </Notice>
      )}
      {unread > 0 && (
        <Notice>
          <p>
            {plural(unread, {
              one: "# terrain tile cannot be read, so it is not mirrored or turned.",
              other:
                "# terrain tiles cannot be read, so they are not mirrored or turned.",
            })}
          </p>
        </Notice>
      )}
      {wrongLight && (
        <Notice>
          <p>
            <Trans>
              Light and shadow painted into the ground fall the wrong way on a
              mirrored or turned copy.
            </Trans>
          </p>
        </Notice>
      )}
    </>
  );
}
