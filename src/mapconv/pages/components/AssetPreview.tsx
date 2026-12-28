import { Trans, useLingui } from "@lingui/react/macro";
import { ImageOff, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { getImageInfo } from "../../imageCache";
import { useImageVersion } from "../../imageFiles";

/**
 * Thumbnail + true pixel dimensions for a chosen image asset. Decodes via the
 * `mc_image_info` command (which downscales server-side, so a huge texture
 * doesn't get embedded whole). Reports the dimensions up via `onInfo` so a
 * parent can validate sizing without a second decode.
 */
export function AssetPreview({
  path,
  onInfo,
}: {
  path: string;
  onInfo?: (info: { width: number; height: number }) => void;
}) {
  const [info, setInfo] = useState<{
    thumb: string;
    width: number;
    height: number;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const { t } = useLingui();
  const version = useImageVersion(path);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to read again, and onInfo is a reporting callback, not an input
  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setFailed(false);
    if (!path) return;
    getImageInfo(path)
      .then((r) => {
        if (cancelled) return;
        setInfo(r);
        onInfo?.({ width: r.width, height: r.height });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  if (failed) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ImageOff size={13} /> <Trans>No preview available.</Trans>
      </p>
    );
  }
  if (!info) {
    return (
      <div className="flex items-center gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded border border-border bg-muted/30">
          <Loader2
            size={16}
            className="animate-spin text-muted-foreground/50"
          />
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          <Trans>generating preview…</Trans>
        </span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <img
        src={info.thumb}
        alt={t`Selected asset preview`}
        className="h-16 w-16 shrink-0 rounded border border-border bg-muted/30 object-contain"
      />
      <span className="font-mono text-xs text-muted-foreground">
        {info.width} × {info.height}px
      </span>
    </div>
  );
}

/**
 * The same thumbnail at icon size, for a shut section's summary. It shares
 * `AssetPreview`'s decode, and shows nothing until that is ready or if it
 * fails.
 */
export function AssetThumb({ path }: { path: string }) {
  const [thumb, setThumb] = useState<string | null>(null);
  const version = useImageVersion(path);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to read again
  useEffect(() => {
    let cancelled = false;
    setThumb(null);
    getImageInfo(path)
      .then((r) => {
        if (!cancelled) setThumb(r.thumb);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  if (!thumb) return null;
  return (
    <img
      src={thumb}
      alt=""
      title={path}
      className="size-6 shrink-0 rounded border border-border bg-muted/30 object-contain"
    />
  );
}
