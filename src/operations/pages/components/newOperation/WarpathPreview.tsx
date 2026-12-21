import { Trans } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Loader2 } from "lucide-react";
import type { Ref } from "react";
import type { GalaxyCapture } from "../../../../conquest/galaxy3d/GalaxyView";
import { useRunHandmadeMap } from "../../../../runlite/handmadeMap";
import { RunMapView } from "../../../../runlite/RunMapView";
import type { WarpathSetup } from "../../../../runlite/setup/useWarpathSetup";

/**
 * The run the options make, drawn on the run map and with nothing on it to
 * pick. A run is made with the seed and options it will be begun with, so the
 * run that opens is the one shown. While the next run is made, the last stays up
 * under a note.
 */
export function WarpathPreview({
  setup,
  captureRef,
}: {
  setup: WarpathSetup;
  captureRef: Ref<GalaxyCapture>;
}) {
  const { preview: run, previewStale, previewFailed, env, game } = setup;
  const handmadeMap = useRunHandmadeMap(run?.settings.map);
  const { target, scan } = env;
  return (
    <div className={cn("absolute inset-0", run && "bg-[#05070f]")}>
      {run && (
        <RunMapView
          run={run}
          captureRef={captureRef}
          inert
          handmadeMap={handmadeMap}
          modelGame={{
            enginePath: target?.enginePath,
            dataDir: target?.dataDir,
            gameArchive: game?.primaryArchive.name,
            pending: Boolean(target) && !scan.data && !scan.error,
          }}
          className="absolute inset-0"
        />
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-start gap-2 p-4">
        {previewFailed && (
          <span className="rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
            <Trans>
              These choices could not be built into a warpath. Try another seed.
            </Trans>
          </span>
        )}
        {(previewStale || (!run && setup.canGenerate && !previewFailed)) && (
          <span
            className="flex items-center gap-1.5 rounded bg-background/80 px-2 py-1 text-xs"
            role="status"
          >
            <Loader2
              className="size-3.5 motion-safe:animate-spin"
              aria-hidden
            />
            <Trans>Building the map…</Trans>
          </span>
        )}
      </div>
    </div>
  );
}
