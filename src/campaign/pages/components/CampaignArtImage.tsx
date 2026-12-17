import { cn } from "@picoframe/frame";
import type { CSSProperties } from "react";
import {
  NOT_INSTALLED_PICTURE_CLASS,
  NotInstalledStripes,
} from "../../../hub/assets/NotInstalledStripes";
import type { CampaignArt } from "../../art";

/**
 * A campaign's picture, cropped to fill its nearest positioned ancestor. A map
 * picture is a square texture, so it is first stretched back to the map's own
 * shape, which `object-fit` cannot do, and then cropped the same way.
 */
export function CampaignArtImage({
  art,
  onLoad,
  onError,
  className,
  largeStripes,
}: {
  art: CampaignArt;
  onLoad?: () => void;
  onError?: () => void;
  className?: string;
  /** Wider stripes over a map that is not installed, for a whole page. */
  largeStripes?: boolean;
}) {
  const shape =
    art.from === "map" && art.width && art.height
      ? art.width / art.height
      : undefined;
  const img = (
    <img
      src={art.url}
      alt=""
      draggable={false}
      onLoad={onLoad}
      onError={onError}
      style={
        shape
          ? ({
              width: `max(100cqw, ${100 * shape}cqh)`,
              aspectRatio: shape,
            } as CSSProperties)
          : undefined
      }
      className={cn(
        "absolute max-w-none",
        shape
          ? "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 object-fill"
          : "inset-0 size-full object-cover",
        art.notInstalled && NOT_INSTALLED_PICTURE_CLASS,
        className,
      )}
    />
  );
  const picture = shape ? (
    <span className="absolute inset-0 overflow-hidden [container-type:size]">
      {img}
    </span>
  ) : (
    img
  );
  if (!art.notInstalled) return picture;
  return (
    <>
      {picture}
      <NotInstalledStripes large={largeStripes} />
    </>
  );
}
