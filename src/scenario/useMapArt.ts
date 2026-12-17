/**
 * A picture of a scenario's map, wherever one can be found, and the maps' true
 * shapes (issue #6240).
 */

import type { CampaignArt } from "../campaign/art";
import { useMapThumbs } from "../content/useMapThumbs";
import type { MissingMapPicture } from "../hub/assets/placeholder";
import {
  useMapPictureLookup,
  useMapPictureRung,
} from "../hub/assets/useMapPicture";
import { mapSampleExtent } from "../hub/maps/facts";
import { useManyMapFacts, useMapFactsBatch } from "../hub/maps/useMapFacts";

/** Infomap samples in one of the squares a map's size is given in. */
const SAMPLES_PER_SQUARE = 32;

export interface MapArt {
  /**
   * Undefined while it is being read, and when nothing has a picture. `mapName`
   * is set only on an installed map's thumbnail, so it says whether there is a
   * full size picture to read as well.
   */
  art: CampaignArt | undefined;
  /** The map to draw when nothing has a picture of it. */
  missingMap: MissingMapPicture | undefined;
  /** `art` did not load, so try the next source. */
  onError: () => void;
}

/**
 * The installed map's thumbnail, else the hub's picture of it, else a drawing.
 * The hub is asked only once the installed maps have been read, so an installed
 * map costs no request. Nothing is drawn until it has answered for the picture
 * and for the map's size, so a drawing is never shown before a picture.
 *
 * An empty name is a scenario with no map chosen, which is drawn and not asked
 * about. With undefined no map is wanted and nothing is returned.
 */
export function useMapArt(mapName: string | undefined): MapArt {
  const { thumbs, read } = useMapThumbs();
  const thumb = mapName ? thumbs.get(mapName) : undefined;
  const missing = !thumb && read && mapName ? mapName : undefined;
  const lookup = useMapPictureLookup(
    thumb || missing ? mapName : undefined,
    thumb?.url,
  );
  const { picture, onError } = useMapPictureRung(lookup.ladder);
  const { facts, answered } = useMapFactsBatch(missing ? [missing] : []);
  const extent = missing ? mapSampleExtent(facts.get(missing)) : null;

  if (mapName === undefined) {
    return { art: undefined, missingMap: undefined, onError };
  }
  const waiting = !read || !lookup.answered || !answered;
  if (mapName && !thumb && waiting) {
    return { art: undefined, missingMap: undefined, onError };
  }
  if (picture.from === "placeholder") {
    const size = extent && {
      width: extent.width / SAMPLES_PER_SQUARE,
      height: extent.height / SAMPLES_PER_SQUARE,
    };
    return { art: undefined, missingMap: { name: mapName, size }, onError };
  }
  const shape = thumb ?? extent ?? picture;
  return {
    art: {
      from: "map",
      url: picture.url,
      video: false,
      mapName: thumb && mapName,
      width: shape.width ?? undefined,
      height: shape.height ?? undefined,
    },
    missingMap: undefined,
    onError,
  };
}

/**
 * Each map's width over its height, in the order given. A map whose size is not
 * known yet is a square.
 */
export function useMapShapes(mapNames: readonly string[]): number[] {
  const { thumbs, read } = useMapThumbs();
  const facts = useManyMapFacts(
    read ? mapNames.filter((name) => !thumbs.has(name)) : [],
  );
  return mapNames.map((name) => {
    const size = thumbs.get(name) ?? mapSampleExtent(facts.get(name));
    return size?.width && size.height ? size.width / size.height : 1;
  });
}
