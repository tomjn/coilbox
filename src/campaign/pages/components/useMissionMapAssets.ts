import type { StageState } from "@/placement/mapLoad";
import { useHeightGrid } from "@/placement/useHeightGrid";
import {
  useUnitsyncHeightField,
  useUnitsyncHeightmap,
  useUnitsyncMapSkybox,
  useUnitsyncMinimap,
} from "../../../content/config";
import {
  useMapDetailTexture,
  useMapSplats,
} from "../../../mapconv/pages/components/mapDetailTexture";
import { usePreferredTarget } from "../../../play/config";

/**
 * Resolve every {@link MapPreview3D} input for a mission's map by name, reusing the
 * content browser's unitsync hooks against the launcher's preferred target — the
 * same target `useMissionRun` scans for its install check, so a map that passes the
 * gate is exactly the one these assets resolve. Mirrors the `MapDetailPage` wiring
 * (minimap → diffuse + appearance, heightmap → displacement + world bounds, skybox
 * → sky), but keyed by the mission's `snapshot.mapName` rather than a page route.
 */
export function useMissionMapAssets(
  mapName: string,
  /**
   * Also read the map's raw heights, for a caller that has to say whether a
   * building will stand rather than only draw the relief (issue #1490). Tens of
   * megabytes on a large map, so a backdrop does not ask for it.
   */
  exactHeights = false,
) {
  const { target } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;

  const minimap = useUnitsyncMinimap(enginePath, dataDir, mapName);
  const heightmap = useUnitsyncHeightmap(enginePath, dataDir, mapName);
  const heightField = useUnitsyncHeightField(
    enginePath,
    dataDir,
    exactHeights ? mapName : undefined,
  );
  const skybox = useUnitsyncMapSkybox(enginePath, dataDir, mapName);
  const detailSrc = useMapDetailTexture({ enginePath, dataDir, mapName });
  const splats = useMapSplats({ enginePath, dataDir, mapName });
  const heights = useHeightGrid(
    heightField.url ?? undefined,
    heightField.data?.width,
    heightField.data?.height,
  );

  const heightUrl = heightmap.url ?? undefined;
  const textureUrl = minimap.url ?? undefined;
  // Whether the raw heights were asked for and have settled one way or the
  // other, so an absent grid can be told from a read still in flight.
  const wordsSettled =
    !exactHeights ||
    (!heightField.loading && !!heightField.data && heights.read);
  // The heightmap alone is enough for a wireframe relief; a textured render also
  // needs the minimap diffuse.
  const width = heightmap.data?.width;
  const height = heightmap.data?.height;

  // Each read as a stage of the scene filling in, for the indicator over it.
  // Asked for at all means loading until it answers, so the first render says
  // so rather than waiting for an effect to.
  const asked = !!enginePath && !!dataDir && !!mapName;
  const stage = (url: unknown, error: unknown): StageState =>
    !asked ? "idle" : url ? "done" : error ? "failed" : "loading";
  const load = {
    minimap: stage(minimap.url, minimap.error),
    heightPicture: stage(heightmap.url, heightmap.error),
    exactHeights: (!asked || !exactHeights
      ? "idle"
      : !wordsSettled
        ? "loading"
        : heights.grid
          ? "done"
          : "failed") as StageState,
    skybox: (!asked
      ? "idle"
      : skybox.loading
        ? "loading"
        : "done") as StageState,
  };

  return {
    /** How far each read has got, for the indicator over the scene. */
    load,
    enginePath,
    dataDir,
    /**
     * The height picture, for a surface that draws terrain rather than
     * measuring it.
     *
     * Withheld from a caller that asked for the map's own words until that read
     * has settled, and then only offered if it came back with nothing. Handing
     * over both would build the whole scene from the picture and tear it down
     * again when the words landed, and that rebuild costs a second reflection
     * capture and a re-read of every model on the map.
     */
    heightSrc:
      exactHeights && (!wordsSettled || !!heights.grid) ? undefined : heightUrl,
    /** What the height picture's black and white stand for, which is not the
     *  map's own pair: it is rescaled into the window its samples occupy
     *  (issue #1730). */
    heightRange: heightmap.range,
    /** The map's own 16 bit heights, when they were asked for. Null on a map
     *  whose heights would not read, and until the read has finished. */
    heightWords: heights.grid,
    /** Whether the raw heights were asked for and have settled one way or the
     *  other, so an absent grid can be told from a read still in flight. */
    heightFieldRead: wordsSettled,
    textureSrc: textureUrl,
    appearance: minimap.appearance,
    /** The map's own team start positions, in elmos from its north-west corner,
     *  which is the space the scenario's own positions are in. */
    startPositions: minimap.startPositions,
    skyboxSrc: skybox.dataUrl,
    /** The detail texture the engine draws over the map, for `MapPreview3D`. */
    detailSrc,
    /** The map's colour splats, for `MapPreview3D`. */
    splats,
    minHeight: heightmap.data?.minHeight ?? 0,
    maxHeight: heightmap.data?.maxHeight ?? 0,
    // World extent = (samples − 1) × 8 elmos, matching MapDetailPage.
    worldWidth: width ? (width - 1) * 8 : 0,
    worldHeight: height ? (height - 1) * 8 : 0,
    loading: minimap.loading || heightmap.loading,
    error: minimap.error || heightmap.error,
    /** Enough data to build a textured render. */
    ready: !!heightUrl && !!textureUrl,
    /** Enough data to build a wireframe relief (heightmap only). */
    heightReady: !!heightUrl,
  };
}
