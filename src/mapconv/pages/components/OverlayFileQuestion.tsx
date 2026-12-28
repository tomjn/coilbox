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
import { useOverLimitText } from "./useOverLimitText";

/** Asks what is to become of a file whose key an overlay is being given. */
export function OverlayFileQuestion({
  file,
  points,
  fixed,
  onCancel,
  onUse,
  onReplace,
}: {
  file: OverlayFile;
  /** How many points the overlay has. */
  points: number;
  /** Whether the file cannot be replaced from here. */
  fixed: boolean;
  onCancel: () => void;
  onUse: () => void;
  onReplace: () => void;
}) {
  const { t } = useLingui();
  const name = `${file.key}.lua`;
  const tooMany = useOverLimitText()(file);
  const usable = !!file.overlay && !tooMany;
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
            {file.stamp ? (
              <span className="block">
                <Trans>
                  Its points are not in this project. If you replace the file,
                  they are lost when the overlays are next written.
                </Trans>
              </span>
            ) : (
              <span className="block">
                <Trans>
                  If you replace the file, its points and any other Lua in it
                  are lost when the overlays are next written.
                </Trans>
              </span>
            )}
            {points === 0 && (
              <span className="block">
                <Trans>The file stays until this overlay has a point.</Trans>
              </span>
            )}
            {points > 0 && usable && (
              <span className="block">
                <Trans>
                  If you use its points, they take the place of the points of
                  this overlay.
                </Trans>
              </span>
            )}
            {(file.error || tooMany) && (
              <span className="block text-destructive">
                {file.error || tooMany}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button disabled={!usable} onClick={onUse}>
            <Trans>Use its points</Trans>
          </Button>
          <Button variant="destructive" disabled={fixed} onClick={onReplace}>
            <Trans>Replace the file</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
