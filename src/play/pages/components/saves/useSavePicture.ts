import { useMemo } from "react";
import { bundledBackdropSvg } from "@/home/bundledArt";
import { useMapMinimapState } from "@/home/useContentCardArt";
import { useThemeColor } from "@/home/useThemeColor";

/** The picture a save is drawn with. */
export interface SavePicture {
  url: string;
  /** The map's own picture. Otherwise the bundled drawing, which fills the page. */
  map: boolean;
}

/**
 * The picture for a save's map: the map's own, else the Save games drawing when
 * the map is not installed or has none. Undefined while the map's picture is
 * being read, so a page keeps what it shows rather than flashing the drawing.
 *
 * The map is read against the scan target the setup screen uses, so a save in
 * another content folder whose map is only installed there gets the drawing.
 */
export function useSavePicture(
  mapName: string | undefined,
): SavePicture | undefined {
  const minimap = useMapMinimapState(mapName);
  const themeColor = useThemeColor();
  const drawing = useMemo(() => {
    const svg = bundledBackdropSvg("play.savegames", themeColor, "dark");
    return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : undefined;
  }, [themeColor]);
  if (minimap) return { url: minimap, map: true };
  if (minimap === undefined || !drawing) return undefined;
  return { url: drawing, map: false };
}
