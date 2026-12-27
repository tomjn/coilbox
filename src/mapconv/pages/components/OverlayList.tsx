import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Plus } from "lucide-react";
import type { PointOverlay } from "../../mapDoc";
import { addOverlay, newOverlayColour } from "../../overlayEdits";
import { overlayTakenIn } from "../../overlayFiles";
import { freeKeys } from "../../overlayRecords";
import type { MapToolPanelProps } from "./mapTools";
import { OverlayKeyField } from "./OverlayKeyField";
import { usePointTool } from "./pointToolContext";
import { ListRow } from "./ToolButtons";

/** The map's overlays, and the way to make one. */
export function OverlayList({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const {
    overlay,
    selectOverlay,
    adding,
    setAdding,
    carryOver,
    files,
    records,
    noteFile,
  } = usePointTool();
  const overlays = doc.overlays ?? [];
  const add = (overlay: PointOverlay) => {
    change(addOverlay(doc, overlay));
    carryOver(undefined, overlay.key);
    selectOverlay(overlays.length);
  };
  return (
    <div className="space-y-1.5">
      {overlays.length > 0 && (
        <ul aria-label={t`Overlays`} className="max-h-40 overflow-auto">
          {overlays.map((one, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a file changed by hand can hold a key twice
            <li key={i}>
              <ListRow on={i === overlay} onClick={() => selectOverlay(i)}>
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-full border border-border"
                  style={{ backgroundColor: one.color }}
                />
                <span className="min-w-0 truncate">{one.name || one.key}</span>
                <span className="ml-auto text-muted-foreground tabular-nums">
                  {one.points.length}
                </span>
              </ListRow>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <OverlayKeyField
          others={overlays.map((one) => one.key)}
          free={freeKeys(files ?? [], records)}
          onTake={(key, replaced) => {
            if (replaced?.own) noteFile(replaced);
            add({
              key,
              color: newOverlayColour(overlays),
              kinds: [],
              points: [],
            });
          }}
          onUse={(key, file) => {
            if (!file.overlay) return;
            const color = newOverlayColour(overlays);
            const taken = overlayTakenIn(key, file.overlay, color);
            noteFile(file, taken.fileId);
            add(taken);
          }}
        />
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          onClick={() => setAdding(true)}
        >
          <Plus /> <Trans>Add overlay</Trans>
        </Button>
      )}
    </div>
  );
}
