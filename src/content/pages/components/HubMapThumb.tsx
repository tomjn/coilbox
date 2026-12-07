import {
  useMapPictureLadder,
  useMapPictureRung,
} from "@/hub/assets/useMapPicture";
import { mapSampleExtent } from "@/hub/maps/facts";
import { useMapFacts } from "@/hub/maps/useMapFacts";
import { MapThumb } from "./MapThumb";

/**
 * A {@link MapThumb} that falls back to the hub's picture of a map that is not
 * installed here. The hub's picture is striped so it does not pass for an
 * installed map, and is shaped from the hub's record of the map's size.
 *
 * The hub is only asked once the local render has finished with nothing, so an
 * installed map costs no request.
 */
export function HubMapThumb({
  mapName,
  url,
  width,
  height,
  alt,
  loading,
}: {
  mapName: string | undefined;
  url?: string;
  width?: number;
  height?: number;
  alt: string;
  loading?: boolean;
}) {
  const missing = !loading && !url;
  const asked = missing ? mapName : undefined;
  const ladder = useMapPictureLadder(asked, null);
  const { picture, onError } = useMapPictureRung(ladder);
  const extent = mapSampleExtent(useMapFacts(asked));
  const hub = asked && picture.from !== "placeholder" ? picture : null;

  if (!hub) {
    return (
      <MapThumb
        url={url}
        width={width}
        height={height}
        alt={alt}
        loading={loading}
      />
    );
  }
  return (
    <MapThumb
      url={hub.url}
      width={extent?.width ?? hub.width ?? undefined}
      height={extent?.height ?? hub.height ?? undefined}
      alt={alt}
      notInstalled
      onError={onError}
    />
  );
}
