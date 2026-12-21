import { useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { useEffect, useRef, useState } from "react";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Textarea } from "@/components/ui/textarea";
import { MAP_RUN_KINDS, type MapRunKind } from "../../runlite/mapRun";
import type { ResolvedManifest } from "../handmade/manifest";
import { MAX_DIFFICULTY, MIN_DIFFICULTY, NEUTRAL } from "../model";
import {
  findLocation,
  isPaintedProvince,
  locationPoint,
  moveLocation,
  type Point,
  renameLocation,
  STAR_CLASSES,
  setBlurb,
  setStarClass,
  starClassOf,
} from "./locations";
import {
  isWarpathEnd,
  ownerOf,
  setCapital,
  setDifficulty,
  setOwner,
  setWarpathKind,
} from "./playRules";
import type { MapEditing } from "./useMapEditing";

/** The select's value for a star with no `star`, whose look comes from its id.
 * An empty value is not allowed for a select item. */
const FROM_ID = "from-id";

/** The select's value for a location with no Warpath kind, which each run
 * chooses from its seed. */
const FROM_RUN = "from-run";

const DIFFICULTIES = Array.from(
  { length: MAX_DIFFICULTY - MIN_DIFFICULTY + 1 },
  (_, i) => MIN_DIFFICULTY + i,
);

/**
 * A number. The map takes each value as it is typed and saves it when the field
 * loses focus. A field not a number gives way to the value the map has, and so
 * does a blank one, unless `onClear` says what a blank field means.
 */
export function CoordinateField({
  label,
  value,
  placeholder,
  onType,
  onClear,
  onBlur,
}: {
  label: string;
  /** Undefined shows a blank field, for a value the map leaves out. */
  value: number | undefined;
  placeholder?: string;
  onType: (value: number) => void;
  onClear?: () => void;
  onBlur: () => void;
}) {
  const shown = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const focused = useRef(false);
  // An undo, a drag or an arrow key puts another value in the map. What the
  // author is typing is left alone until they leave the field.
  useEffect(() => {
    if (!focused.current) setDraft(shown);
  }, [shown]);
  return (
    <Field label={label}>
      <Input
        type="number"
        step="any"
        value={draft}
        placeholder={placeholder}
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const text = e.target.value.trim();
          if (text === "") onClear?.();
          else if (Number.isFinite(Number(text))) onType(Number(text));
        }}
        onBlur={() => {
          focused.current = false;
          onBlur();
          setDraft(shown);
        }}
      />
    </Field>
  );
}

/** What each star class choice is called. */
function useStarClassLabels(): Record<string, string> {
  const { t } = useLingui();
  const labels: Record<(typeof STAR_CLASSES)[number]["name"], string> = {
    "red dwarf": t`Red dwarf`,
    "orange dwarf": t`Orange dwarf`,
    "yellow star": t`Yellow star`,
    "white star": t`White star`,
    "white dwarf": t`White dwarf`,
    "blue giant": t`Blue giant`,
    "red giant": t`Red giant`,
    "brown dwarf": t`Brown dwarf`,
  };
  return Object.fromEntries(
    STAR_CLASSES.map((c) => [c.spectral, labels[c.name]]),
  );
}

/** What each Warpath kind is called. */
function useKindLabels(): Record<MapRunKind, string> {
  const { t } = useLingui();
  return {
    battle: t`Battle`,
    elite: t`Elite`,
    shop: t`Shop`,
    event: t`Event`,
    reward: t`Reward`,
  };
}

/**
 * The selected location's fields, in the editor's side panel in place of the
 * map's settings. A province painted into the regions image has only a name
 * and a blurb, because the paint fixes the rest.
 */
export function LocationPanel({
  manifest,
  id,
  point,
  editing,
  onDelete,
}: {
  manifest: ResolvedManifest;
  id: string;
  /** Where the marker is now, which may be ahead of the manifest while it is
   * dragged or moved with the keys. */
  point: Point | undefined;
  editing: MapEditing;
  onDelete: (id: string) => void;
}) {
  const { t } = useLingui();
  const classLabels = useStarClassLabels();
  const kindLabels = useKindLabels();
  const found = findLocation(manifest, id);
  if (!found) return null;
  const { item } = found;
  const painted = isPaintedProvince(manifest, id);
  const star =
    manifest.kind === "space" && found.kind === "point" ? found.item : null;
  const classOptions = [
    { value: FROM_ID, label: t`Automatic` },
    ...STAR_CLASSES.map((c) => ({
      value: c.spectral,
      label: classLabels[c.spectral],
    })),
  ];

  return (
    <section className="flex flex-col gap-4" aria-labelledby="location-panel">
      <h2 id="location-panel" className="text-sm font-semibold">
        {t`Location`}
      </h2>
      <Field label={t`Name`}>
        <Input
          value={item.name}
          onChange={(e) =>
            editing.type((m) => renameLocation(m, id, e.target.value))
          }
          onBlur={editing.commitTyping}
        />
      </Field>
      <Field label={t`Blurb`}>
        <Textarea
          value={item.blurb ?? ""}
          onChange={(e) => editing.type((m) => setBlurb(m, id, e.target.value))}
          onBlur={editing.commitTyping}
        />
      </Field>
      {!painted && point && (
        <div className="grid grid-cols-2 gap-2">
          <CoordinateField
            label={t`X`}
            value={point[0]}
            onType={(x) =>
              editing.type((m) =>
                moveLocation(m, id, [x, locationPoint(m, id)?.[1] ?? 0]),
              )
            }
            onBlur={editing.commitTyping}
          />
          <CoordinateField
            label={t`Y`}
            value={point[1]}
            onType={(y) =>
              editing.type((m) =>
                moveLocation(m, id, [locationPoint(m, id)?.[0] ?? 0, y]),
              )
            }
            onBlur={editing.commitTyping}
          />
        </div>
      )}
      {star && (
        <Field label={t`Star class`}>
          <OptionSelect
            ariaLabel={t`Star class`}
            value={starClassOf(star.star) ?? FROM_ID}
            options={classOptions}
            onValueChange={(value) =>
              editing.change((m) =>
                setStarClass(m, id, value === FROM_ID ? undefined : value),
              )
            }
          />
        </Field>
      )}
      <Field label={t`Owner`}>
        <OptionSelect
          ariaLabel={t`Owner`}
          value={ownerOf(item)}
          disabled={item.capital === true}
          options={[
            { value: NEUTRAL, label: t`Neutral` },
            ...manifest.factions.map((f) => ({ value: f.id, label: f.name })),
          ]}
          onValueChange={(value) =>
            editing.change((m) => setOwner(m, id, value))
          }
        />
      </Field>
      <CheckField
        label={t`Capital`}
        checked={item.capital === true}
        disabled={item.capital === true || ownerOf(item) === NEUTRAL}
        onChange={(on) => on && editing.change((m) => setCapital(m, id))}
      />
      <Field label={t`Difficulty`}>
        <OptionSelect
          ariaLabel={t`Difficulty`}
          value={String(item.difficulty ?? MIN_DIFFICULTY)}
          options={DIFFICULTIES.map((n) => ({
            value: String(n),
            label: String(n),
          }))}
          onValueChange={(value) =>
            editing.change((m) => setDifficulty(m, id, Number(value)))
          }
        />
      </Field>
      <Field label={t`Warpath kind`}>
        <OptionSelect
          ariaLabel={t`Warpath kind`}
          value={item.warpath?.kind ?? FROM_RUN}
          disabled={isWarpathEnd(manifest, id)}
          options={[
            { value: FROM_RUN, label: t`Chosen by the run` },
            ...MAP_RUN_KINDS.map((kind) => ({
              value: kind,
              label: kindLabels[kind],
            })),
          ]}
          onValueChange={(value) =>
            editing.change((m) =>
              setWarpathKind(
                m,
                id,
                value === FROM_RUN ? undefined : (value as MapRunKind),
              ),
            )
          }
        />
      </Field>
      {!painted && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => onDelete(id)}
        >
          {t`Delete`}
        </Button>
      )}
    </section>
  );
}
