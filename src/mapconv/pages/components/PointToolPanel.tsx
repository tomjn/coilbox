import { useLingui } from "@lingui/react/macro";
import { Trash2 } from "lucide-react";
import { deleteOverlay } from "../../overlayEdits";
import type { MapToolPanelProps } from "./mapTools";
import { OverlayFields } from "./OverlayFields";
import { OverlayFileOffers } from "./OverlayFileOffers";
import { OverlayList } from "./OverlayList";
import { PlacedList } from "./PlacedList";
import { round } from "./PlaceFields";
import { PointFields } from "./PointFields";
import { PointKinds } from "./PointKinds";
import { usePointTool } from "./pointToolContext";
import { ToolButton } from "./ToolButtons";
import { ToolPart } from "./ToolPart";

/** The Points tool's panel: the overlays, the selected one, its points and the
 *  selected point. */
export function PointToolPanel({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const { overlay: index, selectOverlay, point, pickPoint } = usePointTool();
  const overlay = index === null ? undefined : doc.overlays?.[index];
  const valueName = overlay?.valueName || t`Value`;
  return (
    <div className="space-y-2">
      <OverlayList doc={doc} change={change} />
      <OverlayFileOffers doc={doc} change={change} />
      {index !== null && overlay && (
        <>
          <ToolPart
            name={overlay.name || overlay.key}
            end={
              <ToolButton
                icon={Trash2}
                label={t`Delete overlay`}
                plain
                onClick={() => {
                  change(deleteOverlay(doc, index));
                  selectOverlay(Math.max(0, index - 1));
                }}
              />
            }
          >
            {/* Keyed, so that a half typed text does not go to the next one. */}
            <OverlayFields
              key={index}
              doc={doc}
              change={change}
              index={index}
              overlay={overlay}
            />
          </ToolPart>
          <PointKinds
            doc={doc}
            change={change}
            index={index}
            overlay={overlay}
          />
          <PlacedList
            label={t`Points`}
            items={overlay.points}
            selected={point}
            onPick={pickPoint}
          >
            {(one, i) => {
              const at = t`${i + 1}. X ${round(one.x)}, Z ${round(one.z)}`;
              return one.value === undefined
                ? at
                : `${at}, ${valueName} ${round(one.value)}`;
            }}
          </PlacedList>
          <PointFields
            doc={doc}
            change={change}
            index={index}
            overlay={overlay}
          />
        </>
      )}
    </div>
  );
}
