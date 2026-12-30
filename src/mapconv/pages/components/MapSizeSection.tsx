import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Loader2, Square } from "lucide-react";
import { Field } from "@/components/Field";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { NewGround } from "../../bindings";
import { MOST_TEAMS } from "../../extendPlaced";
import type { Lost } from "../../resizePlaced";
import { SIDES, type Side, unitsOf } from "../../resizeSides";
import type { Symmetry } from "../../symmetry";
import { keepLabel, symmetryLabel } from "../../symmetryText";
import type { GroundFields, MapResize } from "../../useMapResize";
import { FieldHelp } from "./Help";
import {
  type CopyNotes,
  CopyNotices,
  MapCopyFields,
  NewGroundField,
} from "./MapCopyFields";
import { ColourField } from "./MapinfoOptions";
import { SizeWarning, tooManyUnits, validSide } from "./MapSize";
import { Notice } from "./MapSizeNotice";

/** How many files a notice names before it counts the rest. */
const MOST_NAMES = 5;

/** The height and colour of new ground. An empty field shows what is suggested. */
function GroundFieldsRow({
  value,
  suggested,
  toHex,
  onChange,
  disabled,
}: {
  value: GroundFields;
  suggested: NewGround | undefined;
  toHex: MapResize["toHex"];
  onChange: (next: GroundFields) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  return (
    <div className="grid grid-cols-2 items-start gap-3">
      <Field label={t`Ground height`} unit={t`elmos`}>
        <Input
          type="number"
          step="any"
          value={value.height}
          placeholder={suggested ? String(suggested.height) : ""}
          onChange={(e) => onChange({ ...value, height: e.target.value })}
          disabled={disabled}
        />
      </Field>
      <ColourField
        label={t`Ground colour`}
        // As the value, because the fallback of an empty field is drawn faint.
        value={value.colour || (suggested ? toHex(suggested.colour) : "")}
        canReset={value.colour !== ""}
        fallback="#000000"
        onChange={(colour) => onChange({ ...value, colour })}
        disabled={disabled}
      />
    </div>
  );
}

function Names({ names }: { names: string[] }) {
  const more = names.length - MOST_NAMES;
  return (
    <ul className="mt-1 list-disc pl-4">
      {names.slice(0, MOST_NAMES).map((name) => (
        <li key={name} className="break-all font-mono">
          {name}
        </li>
      ))}
      {more > 0 && (
        <li>
          <Trans>and {more} more</Trans>
        </li>
      )}
    </ul>
  );
}

/** What goes with the ground that is cut off. It stops nothing, because undo brings it
 *  back. */
function LostNotice({ lost }: { lost: Lost }) {
  const counts: [number, string][] = [
    [
      lost.tiles,
      plural(lost.tiles, { one: "# terrain tile", other: "# terrain tiles" }),
    ],
    [
      lost.patches,
      plural(lost.patches, { one: "# patch", other: "# patches" }),
    ],
    [lost.ramps, plural(lost.ramps, { one: "# ramp", other: "# ramps" })],
    [lost.paths, plural(lost.paths, { one: "# path", other: "# paths" })],
    [lost.rooms, plural(lost.rooms, { one: "# room", other: "# rooms" })],
    [lost.doors, plural(lost.doors, { one: "# door", other: "# doors" })],
    [
      lost.metalSpots,
      plural(lost.metalSpots, { one: "# metal spot", other: "# metal spots" }),
    ],
    [
      lost.features,
      plural(lost.features, { one: "# feature", other: "# features" }),
    ],
    [
      lost.groundMarks,
      plural(lost.groundMarks, { one: "# mark", other: "# marks" }),
    ],
    [
      lost.overlayPoints,
      plural(lost.overlayPoints, {
        one: "# overlay point",
        other: "# overlay points",
      }),
    ],
    [
      lost.startPositions,
      plural(lost.startPositions, {
        one: "# start position",
        other: "# start positions",
      }),
    ],
    [
      lost.startBoxes,
      plural(lost.startBoxes, { one: "# start box", other: "# start boxes" }),
    ],
    [
      lost.startPoints,
      plural(lost.startPoints, {
        one: "# start point of a start box",
        other: "# start points of start boxes",
      }),
    ],
  ];
  const gone = counts.filter(([count]) => count > 0);
  if (gone.length === 0 && lost.boxesCut === 0) return null;
  return (
    <Notice>
      {gone.length > 0 && (
        <>
          <p>
            <Trans>These go with the ground that is cut off:</Trans>
          </p>
          <ul className="mt-1 list-disc pl-4">
            {gone.map(([, text]) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </>
      )}
      {lost.startPositions + lost.teams > 0 && (
        <p className="mt-1">
          <Trans>
            A team with no start left is taken out, and the teams after it move
            up.
          </Trans>
        </p>
      )}
      {lost.boxesCut > 0 && (
        <p className="mt-1">
          {plural(lost.boxesCut, {
            one: "# start box is cut to the new edge.",
            other: "# start boxes are cut to the new edge.",
          })}
        </p>
      )}
    </Notice>
  );
}

/** What the new size does not move, for the author to put right. It stops nothing. */
function LeftNotices({
  left,
  minimap,
}: {
  left: MapResize["left"];
  minimap: boolean;
}) {
  return (
    <>
      {minimap && (
        <Notice>
          <p>
            <Trans>
              The minimap field is emptied. Compile then draws a minimap from
              the ground, or you can make one from the 3D view.
            </Trans>
          </p>
        </Notice>
      )}
      {left && left.places.length > 0 && (
        <Notice>
          <p>
            <Trans>
              Coilbox did not write these files, so what they place stays where
              it is. Take their metal spots, start boxes and features into the
              project with the tools first, and delete the files.
            </Trans>
          </p>
          <Names names={left.places} />
        </Notice>
      )}
      {left && left.pictures.length > 0 && (
        <Notice>
          <p>
            <Trans>
              Only mapinfo.lua names these pictures, so they are stretched over
              the new size.
            </Trans>
          </p>
          <Names names={left.pictures} />
        </Notice>
      )}
      {left && left.scripts.length > 0 && (
        <Notice>
          <p>
            <Trans>
              These scripts are not changed. Look for places on the map in them.
            </Trans>
          </p>
          <Names names={left.scripts} />
        </Notice>
      )}
      {left?.detail && (
        <Notice>
          <p>
            <Trans>
              Select Write ground detail after the next compile, or the ground
              detail is stretched over the new size.
            </Trans>
          </p>
        </Notice>
      )}
    </>
  );
}

/** The Map size section (issue #6656): how much ground to add or cut off at each
 *  side, and what ground is added. */
export function MapSizeSection({
  resize,
  symmetry,
  minimap,
  lost,
  copyNotes,
  edgesApart,
  disabled,
  whyNot,
  onApply,
}: {
  resize: MapResize;
  symmetry: Symmetry;
  /** Whether the form names a minimap. */
  minimap: boolean;
  /** What is cut off with the size that is typed. */
  lost: Lost;
  /** What to know about the copy that is chosen, or null for none. */
  copyNotes: CopyNotes | null;
  /** How many places along the edges of the copy step from one height to another. */
  edgesApart: number;
  disabled: boolean;
  /** What is missing for the size to be changed. */
  whyNot?: string;
  onApply: () => void;
}) {
  const { t } = useLingui();
  const { units, next, growing, changes, busy, progress, extend } = resize;
  const tooManyTeams = !!copyNotes && copyNotes.teams > MOST_TEAMS;
  const off = disabled || busy || !!whyNot;
  const uneven =
    changes && !!next && !(validSide(next.width) && validSide(next.height));
  const tooLarge = !!next && tooManyUnits(next.width, next.height);
  const kind = symmetryLabel(symmetry);
  const done = progress?.index;
  const total = progress?.total;
  const file = progress?.file;

  return (
    <div className="space-y-4">
      {whyNot && <p className="text-sm">{whyNot}</p>}
      <NewGroundField extend={extend} disabled={off} />
      {extend.on && (
        <MapCopyFields extend={extend} symmetry={symmetry} disabled={off} />
      )}
      {!extend.on && symmetry !== "none" && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Switch
              id="mapconv-size-linked"
              checked={resize.linked}
              onCheckedChange={resize.setLinked}
              disabled={off}
            />
            <Label
              htmlFor="mapconv-size-linked"
              className="text-sm font-normal"
            >
              <Trans>Keep the symmetry</Trans>
            </Label>
          </div>
          {!resize.linked && (
            <p className="text-xs text-muted-foreground">
              <Trans>
                Apply changes Symmetry from {kind} to None. What you have placed
                stays.
              </Trans>
            </p>
          )}
        </div>
      )}
      {!extend.on && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">
            <span className="flex items-center gap-1.5">
              <Trans>Map size units to add</Trans>
              <FieldHelp label={t`Map size units to add`}>
                <p>
                  <Trans>
                    One unit is 512 elmos. Type a minus to cut ground off, such
                    as -2.
                  </Trans>
                </p>
              </FieldHelp>
            </span>
          </legend>
          <div className="grid grid-cols-2 gap-3">
            {SIDES.map((side) => (
              <Field key={side} label={keepLabel(side)} unit={t`units`}>
                <Input
                  type="number"
                  step={1}
                  placeholder="0"
                  value={resize.fields[side]}
                  onChange={(e) => resize.type(side, e.target.value)}
                  disabled={off}
                  aria-invalid={unitsOf(resize.fields[side]) === null}
                />
              </Field>
            ))}
          </div>
        </fieldset>
      )}
      {!extend.on && !resize.added && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>Type whole numbers.</Trans>
        </p>
      )}
      {resize.nothingLeft && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>Nothing of the map would be left.</Trans>
        </p>
      )}
      {units && next && (
        <p className="text-sm">
          {changes
            ? t`New size: ${next.width} by ${next.height} units. It is ${units.width} by ${units.height} now.`
            : t`The map is ${units.width} by ${units.height} units.`}
        </p>
      )}
      {uneven && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>
            The width and the height must each be an even number of units.
          </Trans>
        </p>
      )}
      {changes && next && !uneven && (
        <SizeWarning width={next.width} height={next.height} />
      )}
      {changes && next && <LostNotice lost={lost} />}
      {edgesApart > 0 && (
        <Notice>
          <p>
            {plural(edgesApart, {
              one: "The edges differ in # place.",
              other: "The edges differ in # places.",
            })}
          </p>
        </Notice>
      )}
      {copyNotes && <CopyNotices notes={copyNotes} />}
      {growing.length > 0 && (
        <>
          {!resize.apart && (
            <GroundFieldsRow
              value={resize.same}
              suggested={resize.suggestedSame}
              toHex={resize.toHex}
              onChange={resize.setSame}
              disabled={off}
            />
          )}
          {growing.length > 1 && (
            <div className="flex items-center gap-2">
              <Switch
                id="mapconv-size-apart"
                checked={resize.apart}
                onCheckedChange={resize.setApart}
                disabled={off}
              />
              <Label
                htmlFor="mapconv-size-apart"
                className="text-sm font-normal"
              >
                <Trans>Other ground at each side</Trans>
              </Label>
            </div>
          )}
          {resize.apart &&
            growing.map((side: Side) => (
              <fieldset key={side} className="space-y-1.5">
                <legend className="mb-1.5 text-sm font-medium">
                  {keepLabel(side)}
                </legend>
                <GroundFieldsRow
                  value={resize.own[side]}
                  suggested={resize.suggested?.[side]}
                  toHex={resize.toHex}
                  onChange={(value) => resize.setOwnSide(side, value)}
                  disabled={off}
                />
              </fieldset>
            ))}
          {resize.suggesting && (
            <p
              role="status"
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <Loader2 size={12} className="motion-safe:animate-spin" />
              <Trans>Reading the ground along the sides</Trans>
            </p>
          )}
          {resize.suggestError && (
            <p role="alert" className="break-words text-sm text-destructive">
              {resize.suggestError}
            </p>
          )}
          <Field label={t`Width of the slope`} unit={t`elmos`}>
            <Input
              type="number"
              min={0}
              step="any"
              value={resize.ease}
              onChange={(e) => resize.setEase(e.target.value)}
              disabled={off}
              aria-invalid={!resize.easeReads}
            />
          </Field>
        </>
      )}
      {changes && <LeftNotices left={resize.left} minimap={minimap} />}
      {resize.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {resize.error}
        </p>
      )}
      {busy ? (
        <div className="flex items-center gap-2 text-sm">
          <Loader2 size={14} className="shrink-0 motion-safe:animate-spin" />
          <span role="status" className="mr-auto min-w-0 break-all">
            {progress ? (
              <Trans>
                Writing file {done} of {total}, {file}
              </Trans>
            ) : (
              <Trans>Writing the files</Trans>
            )}
          </span>
          <Button size="sm" variant="outline" onClick={resize.cancel}>
            <Square /> <Trans>Cancel</Trans>
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          disabled={off || !resize.ready || uneven || tooLarge || tooManyTeams}
          onClick={onApply}
        >
          <Trans>Apply</Trans>
        </Button>
      )}
    </div>
  );
}
