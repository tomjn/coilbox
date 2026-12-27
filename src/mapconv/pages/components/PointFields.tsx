import { useLingui } from "@lingui/react/macro";
import type { MapPoint, PointOverlay } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import {
  deletePoint,
  movePoint,
  type PointEdit,
  setPointValue,
  turnPoint,
} from "../../overlayEdits";
import { useMirror } from "../../useMirror";
import type { MapToolPanelProps } from "./mapTools";
import { PlaceFields, round } from "./PlaceFields";
import { usePointTool } from "./pointToolContext";
import { DeleteButton, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** The selected point: where it is, its value and which way it faces. */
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
      <div className="flex justify-end">
        <DeleteButton
          onClick={() => edit(deletePoint(doc, index, point, rule))}
        />
      </div>
    </ToolPart>
  );
}
