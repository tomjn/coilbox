import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { OverlayFile } from "../../bindings";

/** Asks what is to become of a file whose key an overlay is being given. */
export function OverlayFileQuestion({
  file,
  points,
  busy,
  onCancel,
  onUse,
  onReplace,
}: {
  file: OverlayFile;
  /** How many points the overlay has. */
  points: number;
  /** Whether a write is running, which could remove the new file. */
  busy: boolean;
  onCancel: () => void;
  onUse: () => void;
  onReplace: () => void;
}) {
  const { t } = useLingui();
  const name = `${file.key}.lua`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`This map already has ${name}`}</DialogTitle>
          <DialogDescription className="space-y-1 break-words">
            {file.own ? (
              <span className="block">
                <Trans>
                  Its points are not in this project. If you replace the file,
                  they are lost when the overlays are next written.
                </Trans>
              </span>
            ) : (
              <span className="block">
                <Trans>
                  If you replace the file, any other fields and any Lua in it
                  will be lost.
                </Trans>
              </span>
            )}
            {!file.own && points === 0 && (
              <span className="block">
                <Trans>
                  It is left as it is until this overlay has a point and you
                  press Replace the file.
                </Trans>
              </span>
            )}
            {points > 0 && file.overlay && (
              <span className="block">
                <Trans>
                  If you use its points, they take the place of the points of
                  this overlay.
                </Trans>
              </span>
            )}
            {file.error && (
              <span className="block text-destructive">{file.error}</span>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button disabled={!file.overlay} onClick={onUse}>
            <Trans>Use its points</Trans>
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onReplace}>
            <Trans>Replace the file</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
