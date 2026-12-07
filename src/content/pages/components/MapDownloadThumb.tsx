import { useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Download, Loader2 } from "lucide-react";
import { useWriteRootPath } from "@/downloads/config";
import { useQueuedDownload } from "@/downloads/useQueuedDownload";
import { invalidateMapPreview, primeScan } from "../../config";
import { HubMapThumb } from "./HubMapThumb";

/**
 * The thumbnail of a map that is not installed, as a button that downloads it
 * (issue #2373). It shows the hub's striped picture of the map behind the
 * download icon, where the hub has one.
 *
 * It is a button, so it cannot sit inside a link or another button. A list row
 * that links somewhere puts this beside its link rather than in it.
 *
 * Once the download lands, the preview cache for the map is cleared and the
 * content is scanned again, so a thumbnail read from that scan picks the map up.
 * `onDownloaded` is for a caller whose thumbnail needs more than that.
 */
export function MapDownloadThumb({
  mapName,
  enginePath,
  dataDir,
  className,
  onDownloaded,
}: {
  mapName: string;
  enginePath?: string;
  dataDir?: string;
  /** The box's size. */
  className?: string;
  onDownloaded?: () => void;
}) {
  const { t } = useLingui();
  const writePath = useWriteRootPath("maps");
  const mapDl = useQueuedDownload({
    kind: "mapAnySource",
    label: t`Map: ${mapName}`,
    args: { mapName, writePath },
  });
  const downloading = mapDl.busy;
  const downloadError = mapDl.error;

  async function download() {
    const settled = await mapDl.start();
    if (settled?.status !== "done") return;
    if (enginePath && dataDir) {
      invalidateMapPreview(enginePath, dataDir, mapName);
      await primeScan(enginePath, dataDir, true).catch(() => {});
    }
    onDownloaded?.();
  }

  return (
    <button
      type="button"
      onClick={download}
      disabled={downloading}
      aria-label={
        downloading
          ? t`Downloading ${mapName}`
          : downloadError
            ? t`Retry downloading ${mapName}`
            : t`Download ${mapName}`
      }
      title={
        downloading
          ? t`Downloading…`
          : downloadError
            ? t`Download failed: ${downloadError}`
            : t`Map not installed. Click to download.`
      }
      className={cn(
        "group relative aspect-square shrink-0 overflow-hidden rounded-md border border-border bg-muted text-muted-foreground transition-colors hover:text-foreground disabled:cursor-wait disabled:hover:text-muted-foreground",
        className,
      )}
    >
      <HubMapThumb mapName={mapName} alt="" />
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-md bg-background/70 p-1 transition-colors group-hover:bg-background/90">
          {downloading ? (
            <Loader2
              className="size-5 animate-spin motion-reduce:animate-none"
              aria-hidden
            />
          ) : (
            <Download className="size-5" aria-hidden />
          )}
        </span>
      </span>
    </button>
  );
}
