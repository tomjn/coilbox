import { useLingui } from "@lingui/react/macro";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { LandformMaterials as Materials } from "../../landformPaint";
import type { Landform, MapDoc } from "../../mapDoc";
import { materialName } from "../../materialText";
import type { MaterialsState } from "../../useMaterials";
import { FullOfMaterials } from "./MaterialList";
import { allMaterials, useMaterialThumbs } from "./materialThumbs";

/** What the panels of the Ramp and Path tools need to say what one is made of. */
export interface LandformMaterialsState {
  pictures: MaterialsState["pictures"];
  /** Whether none can be chosen now, as while a picture is copied. */
  off: boolean;
  /** Why the last choice was not made. */
  error: string | null;
  /** The ids that can be chosen for a part of the selected one, or null for all. */
  only: (part: keyof Materials) => readonly string[] | null;
  /** Takes the id of a material, or null for none. */
  set: (part: keyof Materials, id: string | null) => void;
}

export const NO_MATERIALS: LandformMaterialsState = {
  ...{ pictures: new Map(), off: false, error: null },
  only: () => null,
  set: () => {},
};

/** Not the id of a material, which is a word or a UUID. */
const NONE = "-";

/** What the selected ramp or path is made of (issue #7361): its flat middle, and its sides. */
export function LandformMaterials({
  doc,
  landform,
  state,
}: {
  doc: MapDoc;
  landform: Landform;
  state: LandformMaterialsState;
}) {
  const { t } = useLingui();
  const { pictures, off, error, only, set } = state;
  const { thumb, error: unread } = useMaterialThumbs(pictures);
  const all = allMaterials(doc);
  const parts = [
    { part: "material", label: t`Material` },
    { part: "sideMaterial", label: t`Side material` },
  ] as const;
  const why = error ?? unread;
  return (
    <div className="space-y-2">
      {parts.map(({ part, label }) => {
        const chosen = all.find(({ id }) => id === landform[part])?.id;
        const ids = only(part);
        const offered = all.filter(
          ({ id }) => id === chosen || (ids?.includes(id) ?? true),
        );
        return (
          <Field key={part} label={label}>
            <OptionSelect
              size="sm"
              value={chosen ?? NONE}
              onValueChange={(id) => set(part, id === NONE ? null : id)}
              disabled={off}
              options={[
                { value: NONE, label: t`None` },
                ...offered.map((material) => ({
                  value: material.id,
                  label: materialName(material),
                  icon: thumb(material),
                })),
              ]}
            />
          </Field>
        );
      })}
      {parts.some(({ part }) => only(part)) && <FullOfMaterials />}
      {why && (
        <p role="alert" className="break-words text-xs text-destructive">
          {why}
        </p>
      )}
    </div>
  );
}
