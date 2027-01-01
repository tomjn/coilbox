import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Loader2, Trash2 } from "lucide-react";
import { startTransition, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { describeError } from "@/i18n/uiError";
import { formatBytes } from "@/lib/format";
import { notify } from "@/notify/notify";
import { contentDeleteArchive, contentRescan } from "../../bindings";
import {
  invalidateScans,
  primeScan,
  useScanTargetSelection,
} from "../../config";
import { setContentState } from "../../contentState";

const msg = (e: unknown): string => describeError(e);

/**
 * Confirm-then-delete for one downloaded game or map archive (issue #978).
 *
 * Only render it for a path {@link isDeletableArchive} accepts. The same rule is
 * enforced in Rust, so an engine's base archives are refused there too, but the
 * button should not be offered for something that can only fail.
 */
export function DeleteArchiveButton({
  path,
  name,
  onDeleted,
}: {
  /** The archive's on-disk path. */
  path: string;
  /** What to call it in the confirmation, usually the archive file name. */
  name: string;
  /** Leave the detail page, which now describes content that is gone. */
  onDeleted: () => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { selected } = useScanTargetSelection();

  async function del() {
    setPending(true);
    setError(null);
    try {
      const { bytes } = await contentDeleteArchive({ path });
      const freed = formatBytes(bytes);
      void notify({
        title: freed
          ? t`Deleted ${name}, freeing ${freed}.`
          : t`Deleted ${name}.`,
        level: "success",
      });
      setOpen(false);
      // The scan caches still list it, and the root's counts are now stale. The
      // forced unitsync rescan is what takes it out of the grids. It is not
      // awaited because a rescan can run for minutes, and the page the user
      // lands on joins the same in-flight scan. One transition, so a page about
      // the deleted archive is left before it finds its content gone.
      startTransition(() => {
        onDeleted();
        invalidateScans(path);
      });
      if (selected)
        primeScan(selected.enginePath, selected.rootPath, true).catch(() => {});
      await contentRescan({ withCounts: true })
        .then((r) => setContentState(r.state))
        .catch(() => {});
    } catch (e) {
      setError(msg(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="gap-1.5">
          <Trash2 className="size-4" /> <Trans>Delete</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">
            <Trans>Delete this archive?</Trans>
          </h3>
          <p className="break-words text-xs text-muted-foreground">
            <Trans>
              {name} is deleted from disk and you would have to download it
              again. Replays and saves that need it stop working.
            </Trans>
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={del}
            disabled={pending}
            className="gap-1.5"
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-4" />
            )}
            <Trans>Delete</Trans>
          </Button>
        </div>
        {error && (
          <p className="break-words text-xs text-destructive">{error}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
