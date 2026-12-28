import { useLingui } from "@lingui/react/macro";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { MapPoint, PointKind, PointOverlay } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import {
  choosePointKind,
  deletePoint,
  movePoint,
  type PointEdit,
  setPointValue,
  turnPoint,
} from "../../overlayEdits";
import { kindOf } from "../../pointKinds";
import { useMirror } from "../../useMirror";
import type { MapToolPanelProps } from "./mapTools";
import { PlaceFields, round } from "./PlaceFields";
import { usePointTool } from "./pointToolContext";
import { DeleteButton, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

const AUTOMATIC = "automatic";
const NONE = "none";
/** Apart from the two above, whatever a kind's id is. */
const optionOf = (id: string) => `kind:${id}`;

/** The selected point: where it is, its value, which way it faces and its kind. */
export function PointFields({
  doc,
  change,
  index,
  overlay,
}: MapToolPanelProps & { index: number; overlay: PointOverlay }) {
  const { t } = useLingui();
  const { point, selectPoint } = usePointTool();
  const { symmetry, worldWidth, worldHeight, mirror } = useMirror();
  const rule: MirrorRule = { symmetry, worldWidth, worldHeight, on: mirror };
  const one = point === null ? undefined : overlay.points[point];
  if (point === null || !one) return null;

  const edit = (next: PointEdit) => {
    change(next.doc);
    selectPoint(next.selected);
  };
  const setValue = (value: number | undefined) =>
    change(setPointValue(doc, index, point, value));
  const nameOf = (kind: PointKind, i: number) => {
    const name = kind.feature || t`Kind ${i + 1}`;
    return kind.from === undefined ? name : t`${name}, from ${kind.from}`;
  };
  const has = kindOf(overlay, one);
  const auto = !one.chosen || (one.kind !== undefined && !has);
  const picked =
    auto && has ? nameOf(has, overlay.kinds.indexOf(has)) : undefined;
  return (
    <ToolPart
      name={t`Point ${point + 1}`}
      end={
        <PutDownButton
          label={t`Clear selection`}
          onClick={() => selectPoint(null)}
        />
      }
    >
      <div className="flex flex-wrap gap-1">
        <PlaceFields
          at={one}
          // Held on a map of no size, the point would go to the corner.
          disabled={worldWidth <= 0 || worldHeight <= 0}
          onMove={(to: MapPoint) =>
            edit(movePoint(doc, index, point, to, rule))
          }
        />
        <ToolField
          label={overlay.valueName || t`Value`}
          value={one.value === undefined ? "" : String(one.value)}
          onCommit={setValue}
          onEmpty={() => setValue(undefined)}
        />
        <ToolField
          label={t`Angle`}
          unit="°"
          value={round(one.rot)}
          onCommit={(rot) => edit(turnPoint(doc, index, point, rot, rule))}
        />
      </div>
      {overlay.kinds.length > 0 && (
        <Field label={t`Kind`}>
          <OptionSelect
            ariaLabel={t`Kind`}
            size="sm"
            value={auto ? AUTOMATIC : has ? optionOf(has.id) : NONE}
            onValueChange={(value) => {
              const id =
                value === AUTOMATIC
                  ? undefined
                  : (overlay.kinds.find((k) => optionOf(k.id) === value)?.id ??
                    null);
              change(choosePointKind(doc, index, point, id));
            }}
            options={[
              {
                value: AUTOMATIC,
                label: picked ? t`Automatic (${picked})` : t`Automatic`,
              },
              { value: NONE, label: t`None` },
              ...overlay.kinds.map((kind, i) => ({
                value: optionOf(kind.id),
                label: nameOf(kind, i),
              })),
            ]}
          />
        </Field>
      )}
      <div className="flex justify-end">
        <DeleteButton
          onClick={() => edit(deletePoint(doc, index, point, rule))}
        />
      </div>
    </ToolPart>
  );
}
