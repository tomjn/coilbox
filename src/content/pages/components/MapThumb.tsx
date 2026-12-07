import { useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Loader2, Map as MapIcon } from "lucide-react";
import {
  NOT_INSTALLED_PICTURE_CLASS,
  NotInstalledStripes,
} from "@/hub/assets/NotInstalledStripes";

/**
 * A minimap thumbnail. unitsync minimaps are always square (the map sampled into
 * a square texture), so we set the image's aspect ratio to the map's real
 * proportions and let `object-fill` stretch the square source back to true shape
 * — undistorted — letterboxed inside a uniform square box.
 */
export function MapThumb({
  url,
  width,
  height,
  alt,
  loading,
  notInstalled,
  onError,
}: {
  url?: string;
  width?: number;
  height?: number;
  alt: string;
  loading?: boolean;
  /** The picture came from the hub, not an installed archive, so it is
   *  striped. See `HubMapThumb`. */
  notInstalled?: boolean;
  onError?: () => void;
}) {
  const { t } = useLingui();
  // Fill the constraining dimension so the minimap is as large as it can be —
  // touching two edges (never floating with a border all round); the other axis
  // letterboxes only when the map is non-square.
  const wide = (width ?? 1) >= (height ?? 1);
  return (
    <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-muted">
      {loading ? (
        <div
          role="status"
          aria-label={t`Loading minimap`}
          className="flex size-full items-center justify-center"
        >
          <Loader2
            className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-hidden
          />
        </div>
      ) : url ? (
        <img
          src={url}
          alt={alt}
          loading="lazy"
          onError={onError}
          style={
            width && height
              ? { aspectRatio: `${width} / ${height}` }
              : undefined
          }
          className={cn(
            "object-fill",
            width && height
              ? wide
                ? "h-auto w-full"
                : "h-full w-auto"
              : "size-full",
            notInstalled && NOT_INSTALLED_PICTURE_CLASS,
          )}
        />
      ) : (
        <MapIcon className="size-7 text-muted-foreground/40" />
      )}
      {notInstalled && url && !loading && <NotInstalledStripes />}
    </div>
  );
}

/** Friendly Spring map size (metal-infomap dims are 32× the map-size units). */
export function mapSizeLabel(width?: number, height?: number): string | null {
  if (!width || !height) return null;
  return `${Math.round(width / 32)} × ${Math.round(height / 32)}`;
}
