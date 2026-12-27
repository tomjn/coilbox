import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useId } from "react";
import type { OverlayFile } from "../../bindings";
import { addOverlay, keyProblem, newOverlayColour } from "../../overlayEdits";
import { overlayTakenIn, unusedFiles } from "../../overlayFiles";
import { keysToRemove } from "../../overlayRecords";
import type { MapToolPanelProps } from "./mapTools";
import { usePointTool } from "./pointToolContext";
import { useKeyProblemText } from "./useKeyProblemText";

function Offer({ file, onUse }: { file: OverlayFile; onUse: () => void }) {
  const { t } = useLingui();
  const problemText = useKeyProblemText();
  const id = useId();
  // No overlay has its key, so "used" cannot come up.
  const problem = keyProblem(file.key, []);
  const name = `${file.key}.lua`;
  const why = file.error ?? (problem && problemText(problem));
  return (
    <li className="space-y-1">
      <div className="flex items-center gap-2">
        <span id={id} className="min-w-0 truncate text-xs" title={name}>
          {name}
        </span>
        {!why && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto h-7 shrink-0 px-2"
            aria-describedby={id}
            onClick={onUse}
          >
            {t`Use its points`}
          </Button>
        )}
      </div>
      {why && <p className="break-words text-xs text-destructive">{why}</p>}
    </li>
  );
}

/** The overlay files in the map's folder that the project does not use. */
export function OverlayFileOffers({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const { files, records, selectOverlay, carryOver, noteFile } = usePointTool();
  const overlays = doc.overlays ?? [];
  const found = files ?? [];
  const removed = keysToRemove(doc, found, records);
  const unused = unusedFiles(found, overlays, removed);
  if (unused.length === 0) return null;
  return (
    <ul
      aria-label={t`Overlay files in this map`}
      className="max-h-40 space-y-1.5 overflow-auto"
    >
      {unused.map((file) => (
        <Offer
          key={file.key}
          file={file}
          onUse={() => {
            if (!file.overlay) return;
            const color = newOverlayColour(overlays);
            const taken = overlayTakenIn(file.key, file.overlay, color);
            noteFile(file, taken.fileId);
            change(addOverlay(doc, taken));
            carryOver(undefined, file.key);
            selectOverlay(overlays.length);
          }}
        />
      ))}
    </ul>
  );
}
