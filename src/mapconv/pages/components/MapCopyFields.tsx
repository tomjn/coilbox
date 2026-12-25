import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { ExtensionWay } from "../../bindings";
import { type ExtendNotes, MOST_TEAMS } from "../../extendPlaced";
import { EXTENSION_WAYS, extendedSymmetry } from "../../extendSides";
import { SIDES, type Side, UNIT } from "../../resizeSides";
import type { Symmetry } from "../../symmetry";
import { keepLabel, symmetryLabel } from "../../symmetryText";
import type { MapExtend } from "../../useMapExtend";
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

/** Where the copy goes, how it lies and how far from the map (issue #6675). */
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
  const { extension } = extend;
  const ways: Record<ExtensionWay, string> = {
    mirrored: t`Mirrored`,
    turned: t`Half turn`,
    repeated: t`Repeated as it is`,
  };
  const next = extension && extendedSymmetry(extension);
  const was = symmetryLabel(symmetry);
  const is = next && symmetryLabel(next);
  return (
    <>
      <div className="grid grid-cols-2 items-start gap-3">
        <Field label={t`Side`}>
          <OptionSelect
            value={extend.side}
            onValueChange={(value) => extend.setSide(value as Side)}
            options={SIDES.map((side) => ({
              value: side,
              label: keepLabel(side),
            }))}
            disabled={disabled}
          />
        </Field>
        <Field label={t`How the copy lies`}>
          <OptionSelect
            value={extend.way}
            onValueChange={(value) => extend.setWay(value as ExtensionWay)}
            options={EXTENSION_WAYS.map((way) => ({
              value: way,
              label: ways[way],
            }))}
            disabled={disabled}
          />
        </Field>
      </div>
      <Field label={t`Gap`} hint={t`map size units, 0 for none`}>
        <Input
          type="number"
          min={0}
          step={2}
          placeholder="0"
          value={extend.gapText}
          onChange={(e) => extend.setGap(e.target.value)}
          disabled={disabled}
          aria-invalid={!extension}
        />
      </Field>
      <p className="text-xs text-muted-foreground">
        <Trans>
          One unit is {UNIT} elmos. The ground in a gap slopes from one edge to
          the other, and has no tiles. If the edges do not meet well, choose a
          gap of 2 or more.
        </Trans>
      </p>
      {!extension && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The gap must be 0 or an even number of units.</Trans>
        </p>
      )}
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

/** What may not be as the author expects on the copy. Only too many teams stop Apply. */
export function CopyNotices({ notes }: { notes: CopyNotes }) {
  const { over, unread, wrongLight, teams } = notes;
  const reaching = [
    over.tiles > 0 &&
      plural(over.tiles, {
        one: "# terrain tile reaches over the edge and also lies on the other part of the new map.",
        other:
          "# terrain tiles reach over the edge and also lie on the other part of the new map.",
      }),
    over.patches > 0 &&
      plural(over.patches, {
        one: "# patch reaches over the edge and also lies on the other part of the new map.",
        other:
          "# patches reach over the edge and also lie on the other part of the new map.",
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
              one: "# terrain tile cannot be read, so it is not copied.",
              other: "# terrain tiles cannot be read, so they are not copied.",
            })}
          </p>
        </Notice>
      )}
      {wrongLight && (
        <Notice>
          <p>
            <Trans>
              Light and shadow painted into the ground fall the wrong way on the
              copy.
            </Trans>
          </p>
        </Notice>
      )}
    </>
  );
}
