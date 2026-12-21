import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import type { ResolvedManifest } from "../handmade/manifest";
import { CoordinateField } from "./LocationPanel";
import type { Point } from "./locations";
import {
  type ModelField,
  modelLabel,
  moveModel,
  setModelField,
} from "./models";
import type { MapEditing } from "./useMapEditing";

/**
 * The selected placed model's fields, in the editor's side panel in place of the
 * map's settings.
 */
export function ModelPanel({
  manifest,
  index,
  point,
  editing,
  onDelete,
}: {
  manifest: ResolvedManifest;
  index: number;
  /** Where the marker is now, which may be ahead of the manifest while it is
   * dragged or moved with the keys. */
  point: Point | undefined;
  editing: MapEditing;
  onDelete: (index: number) => void;
}) {
  const { t } = useLingui();
  const placed = manifest.models[index];
  if (!placed) return null;
  const at = point ?? placed.pos;

  /** Set a number. A refused value, such as a scale of 0, changes nothing, and
   * the field shows the old value again when it loses focus. */
  const set = (field: ModelField, value: number | undefined) => {
    const next = setModelField(manifest, index, field, value);
    if (next !== manifest) editing.type(next);
  };
  const number = (field: ModelField, label: string, placeholder?: string) => (
    <CoordinateField
      label={label}
      value={placed[field]}
      placeholder={placeholder}
      onType={(value) => set(field, value)}
      onClear={() => set(field, undefined)}
      onBlur={editing.commitTyping}
    />
  );

  return (
    <section className="flex flex-col gap-4" aria-labelledby="model-panel">
      <h2 id="model-panel" className="text-sm font-semibold">
        {t`Model`}
      </h2>
      <p className="truncate text-sm text-muted-foreground">
        {modelLabel(placed.model)}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <CoordinateField
          label={t`X`}
          value={at[0]}
          onType={(x) =>
            editing.type((m) =>
              moveModel(m, index, [x, m.models[index]?.pos[1] ?? 0]),
            )
          }
          onBlur={editing.commitTyping}
        />
        <CoordinateField
          label={t`Y`}
          value={at[1]}
          onType={(y) =>
            editing.type((m) =>
              moveModel(m, index, [m.models[index]?.pos[0] ?? 0, y]),
            )
          }
          onBlur={editing.commitTyping}
        />
      </div>
      {number("height", t`Height`)}
      {number("rotation", t`Rotation`, "0")}
      {number("scale", t`Scale`, "1")}
      <Button
        type="button"
        variant="outline"
        className="self-start"
        onClick={() => onDelete(index)}
      >
        {t`Delete`}
      </Button>
    </section>
  );
}
